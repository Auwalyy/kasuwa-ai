import { PAYMENT_PROVIDER_LABELS, type PaymentProblem } from '@kasuwa/shared-types';
import type { ClientSession, Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { withTransaction } from '../../database/connection.js';
import { money } from '../../utils/money.js';
import { ConversationModel } from '../conversations/conversation.model.js';
import { addInternal } from '../conversations/conversation.service.js';
import { CustomerModel } from '../customers/customer.model.js';
import { OrderModel, PaymentModel, type Order } from '../orders/order.model.js';
import { recordEvent } from '../orders/order.service.js';
import { PaymentAccountModel, PaymentAttemptModel, type PaymentAttempt } from './payment.model.js';
import { openAccount } from './payments.js';
import { PaymentError, type Charge } from './provider.js';

const MINUTE = 60_000;
/** Minutes between checks while a payment is open. The last one repeats. */
const CHECK_AFTER = [1, 1, 2, 3, 5, 10, 15, 30, 60];
/** Bank transfers can take long. Afterwards only a webhook or a person starts a check. */
const CHECK_FOR = 72 * 60 * MINUTE;
const SWEEP_LIMIT = 20;
const CUSTOMER_CHECK_PAUSE = 4_000;

export const firstCheck = () => new Date(Date.now() + (CHECK_AFTER[0] ?? 1) * MINUTE);

const PROBLEM_TEXT: Record<PaymentProblem, (order: number) => string> = {
  underpaid: (n) => `received too little for order #${n}`,
  already_paid: (n) => `received a second payment for order #${n}`,
  order_cancelled: (n) => `received a payment for order #${n}, which is cancelled`,
  reversed: (n) => `took back the payment of order #${n}`,
};

/** Tells the team where they talk to the customer. */
async function announce(
  session: ClientSession,
  attempt: PaymentAttempt,
  order: Order,
  problem: PaymentProblem | null,
): Promise<Types.ObjectId | null> {
  const { businessId } = attempt;
  if (!order.customer.id) return null;
  const actor = { name: PAYMENT_PROVIDER_LABELS[attempt.provider] };
  const text = problem
    ? PROBLEM_TEXT[problem](order.number)
    : `confirmed the payment of order #${order.number}`;
  const conversation = await ConversationModel.findOneAndUpdate(
    { businessId, customerId: order.customer.id },
    problem
      ? { status: 'open', priority: 'high', handoffReason: `${actor.name} ${text}` }
      : { updatedAt: new Date() },
    { session, sort: { lastMessageAt: -1 } },
  ).lean();
  if (!conversation) return null;
  await addInternal(session, conversation, 'event', actor, [text]);
  return conversation._id;
}

/** Records money that the provider received. It settles the order only if everything fits. */
async function settle(session: ClientSession, attempt: PaymentAttempt, charge: Charge) {
  const { businessId, orderId, provider, reference } = attempt;
  const now = new Date();
  const claimed = await PaymentAttemptModel.updateOne(
    { businessId, _id: attempt._id, status: { $ne: 'paid' } },
    {
      status: 'paid',
      receivedAmount: charge.amount,
      receivedCurrency: charge.currency,
      nextCheckAt: null,
    },
    { session },
  );
  // Recorded already. Webhooks are repeated, and checks can happen at the same moment.
  if (claimed.modifiedCount === 0) return null;

  const isTest = attempt.mode === 'test';
  // More than the price is fine: the customer may have to pay the provider's fee.
  const isEnough = charge.currency === attempt.currency && charge.amount >= attempt.amount;
  const settled =
    isEnough &&
    (await OrderModel.findOneAndUpdate(
      {
        businessId,
        _id: orderId,
        status: 'open',
        paymentStatus: 'unpaid',
        total: attempt.amount,
        currency: attempt.currency,
      },
      { paymentStatus: 'paid', paidAt: now, testPayment: isTest },
      { session, returnDocument: 'after' },
    ).lean());
  const order =
    settled || (await OrderModel.findOne({ businessId, _id: orderId }, null, { session }).lean());
  if (!order) throw new Error('A payment belongs to an order that does not exist');
  let problem: PaymentProblem | null = null;
  if (!settled) {
    problem =
      order.status === 'cancelled'
        ? 'order_cancelled'
        : order.paymentStatus === 'unpaid'
          ? 'underpaid'
          : 'already_paid';
  }

  if (problem) {
    await PaymentAttemptModel.updateOne(
      { businessId, _id: attempt._id },
      { problem, problemAt: now },
      { session },
    );
  } else {
    await PaymentModel.create(
      [
        {
          businessId,
          orderId,
          source: 'provider',
          provider,
          reference,
          amount: order.total,
          currency: order.currency,
          status: 'succeeded',
          test: isTest,
        },
      ],
      { session },
    );
    if (order.customer.id && !isTest) {
      await CustomerModel.updateOne(
        { businessId, _id: order.customer.id },
        { leadStatus: 'customer' },
        { session },
      );
    }
  }
  const detail = [
    money(charge.amount, charge.currency),
    `reference ${reference}`,
    ...(isTest ? ['test mode, no money was moved'] : []),
  ].join(', ');
  await recordEvent(
    session,
    businessId,
    orderId,
    problem ? 'payment_problem' : 'payment_confirmed',
    { name: PAYMENT_PROVIDER_LABELS[provider] },
    problem ? `${PROBLEM_TEXT[problem](order.number)}: ${detail}` : detail,
  );
  return announce(session, attempt, order, problem);
}

/** The provider returned money by itself, or someone refunded it there. */
async function reverse(session: ClientSession, attempt: PaymentAttempt) {
  const { businessId, orderId, _id, provider } = attempt;
  const claimed = await PaymentAttemptModel.updateOne(
    // Money that needed attention anyway has now been returned, so that problem is solved.
    { businessId, _id, status: 'paid', problem: null },
    { problem: 'reversed', problemAt: new Date() },
    { session },
  );
  if (claimed.modifiedCount === 0) {
    await PaymentAttemptModel.updateOne(
      { businessId, _id, problem: { $nin: ['reversed', null] }, resolvedAt: null },
      { resolvedAt: new Date() },
      { session },
    );
    return null;
  }
  const order = await OrderModel.findOne({ businessId, _id: orderId }, null, { session }).lean();
  // The team refunded the money there and recorded it here first.
  if (!order || order.paymentStatus === 'refunded') {
    await PaymentAttemptModel.updateOne(
      { businessId, _id },
      { resolvedAt: new Date() },
      { session },
    );
    return null;
  }
  const actor = { name: PAYMENT_PROVIDER_LABELS[provider] };
  const detail = PROBLEM_TEXT.reversed(order.number);
  await recordEvent(session, businessId, orderId, 'payment_problem', actor, detail);
  return announce(session, attempt, order, 'reversed');
}

/**
 * Asks the provider about a payment and records the answer. This is the only way in which an order
 * becomes paid by itself. Webhooks, customers and agents can only cause this question.
 */
export async function confirmAttempt(
  ctx: AppContext,
  attempt: PaymentAttempt,
  id: string | null = null,
): Promise<void> {
  const { businessId, _id, provider, reference } = attempt;
  const opened = await openAccount(ctx, businessId, provider);
  if (!opened) return;
  const { account, secretKey, api } = opened;
  // The other mode does not know this payment.
  if (account.mode !== attempt.mode) return;
  let charge: Charge | null;
  try {
    charge = await api.find(secretKey, reference, id);
  } catch (err) {
    if (err instanceof PaymentError && err.kind === 'access') await reportAccess(account);
    throw err;
  }
  await PaymentAttemptModel.updateOne({ businessId, _id }, { checkedAt: new Date() });
  if (!charge) return;
  if (charge.reference !== reference || (charge.mode ?? attempt.mode) !== attempt.mode) {
    ctx.logger.warn({ provider, reference }, 'The provider answered about another payment');
    return;
  }
  let conversationId: Types.ObjectId | null = null;
  if (charge.state === 'paid') {
    conversationId = await withTransaction((session) => settle(session, attempt, charge));
  } else if (charge.state === 'reversed') {
    conversationId = await withTransaction((session) => reverse(session, attempt));
  } else if (charge.state === 'failed') {
    await PaymentAttemptModel.updateOne({ businessId, _id, status: 'open' }, { status: 'failed' });
  }
  if (conversationId) ctx.realtime.conversationChanged(businessId, conversationId);
}

export const reportAccess = ({
  businessId,
  _id,
  provider,
}: { businessId: Types.ObjectId } & Pick<PaymentAttempt, '_id' | 'provider'>) =>
  PaymentAccountModel.updateOne(
    { businessId, _id },
    {
      error: `${PAYMENT_PROVIDER_LABELS[provider]} no longer accepts the key. Connect it again with a new one.`,
    },
  );

/** Asks about the unfinished payments of an order, unless that has just been done. */
export async function confirmOrder(
  ctx: AppContext,
  businessId: Types.ObjectId,
  orderId: Types.ObjectId | string,
): Promise<void> {
  const attempts = await PaymentAttemptModel.find({
    businessId,
    orderId,
    status: { $ne: 'paid' },
    url: { $ne: null },
    $or: [{ checkedAt: null }, { checkedAt: { $lt: new Date(Date.now() - CUSTOMER_CHECK_PAUSE) } }],
  })
    .sort({ _id: -1 })
    .limit(3)
    .lean();
  for (const attempt of attempts) await confirmAttempt(ctx, attempt);
}

/** Finds payments whose webhook never arrived. */
export async function sweepPayments(ctx: AppContext): Promise<void> {
  if (!ctx.payments) return;
  for (let i = 0; i < SWEEP_LIMIT; i++) {
    const now = new Date();
    // crossTenant: only finds work. Each payment is then handled within its own business.
    const due = await PaymentAttemptModel.findOne({ nextCheckAt: { $lte: now } }, null, {
      crossTenant: true,
      sort: { nextCheckAt: 1 },
    }).lean();
    if (!due) return;
    const { businessId, _id, nextCheckAt, checks, createdAt } = due;
    const minutes = CHECK_AFTER[Math.min(checks + 1, CHECK_AFTER.length - 1)] ?? 60;
    const isOver = now.getTime() - createdAt.getTime() > CHECK_FOR;
    // The next time is stored first, so that another process does not ask as well.
    const claimed = await PaymentAttemptModel.updateOne(
      { businessId, _id, nextCheckAt },
      {
        nextCheckAt: isOver ? null : new Date(now.getTime() + minutes * MINUTE),
        $inc: { checks: 1 },
      },
    );
    if (claimed.modifiedCount === 0) continue;
    try {
      await confirmAttempt(ctx, due);
    } catch (err) {
      ctx.logger.warn({ err, attemptId: _id.toString() }, 'A payment could not be checked');
    }
  }
}
