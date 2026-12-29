import {
  PAYMENT_PROVIDER_LABELS,
  type OrderPaymentsDto,
  type Page,
  type PayPageDto,
  type PaymentDto,
  type PaymentProblemDto,
  type PaymentProviderName,
} from '@kasuwa/shared-types';
import type { PageQuery } from '@kasuwa/validators';
import { Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { withTransaction } from '../../database/connection.js';
import type { Actor, BusinessContext, TenantContext } from '../../middleware/request-types.js';
import { generateToken } from '../../utils/crypto.js';
import { AppError, notFound } from '../../utils/errors.js';
import { money } from '../../utils/money.js';
import { toPage } from '../../utils/query.js';
import { recordAudit } from '../audit/audit.service.js';
import { BusinessModel } from '../businesses/business.model.js';
import { CustomerModel } from '../customers/customer.model.js';
import { balanceOf } from '../orders/balance.js';
import { OrderModel, PaymentModel } from '../orders/order.model.js';
import { recordEvent } from '../orders/order.service.js';
import type { UserDocument } from '../users/user.model.js';
import { confirmOrder, firstCheck, reportAccess } from './confirm.js';
import {
  PaymentAccountModel,
  PaymentAttemptModel,
  PaymentLinkModel,
  type PaymentAttempt,
  type PaymentLink,
} from './payment.model.js';
import { openAccount } from './payments.js';
import { PaymentError } from './provider.js';

/** A payment page that was opened recently is opened again, instead of making a second one. */
const REUSE = 30 * 60_000;

const urlOf = ({ env }: AppContext, { token }: Pick<PaymentLink, 'token'>) =>
  `${env.WEB_ORIGIN}/pay/${token}`;

const unavailable = () =>
  new AppError(
    503,
    'CHANNEL_UNAVAILABLE',
    'Online payment is not available at the moment. Please ask the business how to pay.',
  );

/** The accounts that can be used, the oldest first. */
const usableAccounts = (businessId: Types.ObjectId) =>
  PaymentAccountModel.find({ businessId, error: null }).sort({ _id: 1 }).lean();

/** Returns the payment link of an unpaid order. Each order has one, so repeating this is safe. */
export async function createLink(
  ctx: AppContext,
  { businessId }: BusinessContext,
  actor: Actor,
  orderId: string,
  {
    provider,
    allowTest = true,
  }: { provider?: PaymentProviderName | undefined; allowTest?: boolean },
): Promise<{ url: string; orderNumber: number; amount: number; currency: string }> {
  const accounts = ctx.payments ? await usableAccounts(businessId) : [];
  const allowed = accounts.filter((a) => allowTest || a.mode === 'live');
  const existing = await PaymentLinkModel.findOne({ businessId, orderId }).lean();
  const account = provider
    ? allowed.find((a) => a.provider === provider)
    : (allowed.find((a) => a.provider === existing?.provider) ?? allowed[0]);
  if (!account) {
    throw new AppError(409, 'CHANNEL_UNAVAILABLE', 'Online payment is not connected');
  }
  return withTransaction(async (session) => {
    const order = await OrderModel.findOneAndUpdate(
      { businessId, _id: orderId },
      { updatedAt: new Date() },
      { session },
    ).lean();
    if (!order) throw notFound('Order');
    const balance = balanceOf(order);
    if (balance === 0) {
      throw new AppError(409, 'INVALID_STATE', 'Only open, unpaid orders can be paid');
    }
    const before = await PaymentLinkModel.findOne({ businessId, orderId }, null, {
      session,
    }).lean();
    const link =
      (before &&
        (await PaymentLinkModel.findOneAndUpdate(
          { businessId, orderId },
          { provider: account.provider },
          { session, returnDocument: 'after' },
        ).lean())) ??
      (
        await PaymentLinkModel.create(
          [
            {
              businessId,
              orderId,
              token: generateToken(),
              provider: account.provider,
              createdByName: actor.name,
            },
          ],
          { session },
        )
      )[0];
    if (!link) throw new Error('Payment link was not created');
    if (!before) await recordEvent(session, businessId, order._id, 'payment_link', actor);
    const { number, currency } = order;
    return { url: urlOf(ctx, link), orderNumber: number, amount: balance, currency };
  });
}

async function orderNumbers(businessId: Types.ObjectId, ids: Types.ObjectId[]) {
  const orders = await OrderModel.find({ businessId, _id: { $in: ids } }, 'number').lean();
  const byId = new Map(orders.map((o) => [o._id.toString(), o.number]));
  return (id: Types.ObjectId) => byId.get(id.toString()) ?? 0;
}

async function toProblems(
  businessId: Types.ObjectId,
  attempts: PaymentAttempt[],
): Promise<PaymentProblemDto[]> {
  const numberOf = await orderNumbers(
    businessId,
    attempts.map((a) => a.orderId),
  );
  return attempts.flatMap((a) =>
    a.problem
      ? [
          {
            id: a._id.toString(),
            orderId: a.orderId.toString(),
            orderNumber: numberOf(a.orderId),
            provider: a.provider,
            problem: a.problem,
            reference: a.reference,
            // What has to be returned, or what arrived.
            amount:
              a.problem === 'overpaid' ? a.amount - a.creditedAmount : (a.receivedAmount ?? 0),
            currency: a.receivedCurrency ?? a.currency,
            test: a.mode === 'test',
            createdAt: (a.problemAt ?? a.createdAt).toISOString(),
          },
        ]
      : [],
  );
}

const PROBLEMS = { problem: { $type: 'string' }, resolvedAt: null } as const;

export async function getOrderPayments(
  ctx: AppContext,
  { businessId }: TenantContext,
  orderId: string,
): Promise<OrderPaymentsDto> {
  if (!(await OrderModel.exists({ businessId, _id: orderId }))) throw notFound('Order');
  const [accounts, link, problems] = await Promise.all([
    ctx.payments ? usableAccounts(businessId) : [],
    PaymentLinkModel.findOne({ businessId, orderId }).lean(),
    PaymentAttemptModel.find({ businessId, orderId, ...PROBLEMS }).lean(),
  ]);
  return {
    accounts: accounts.map(({ provider, mode }) => ({ provider, mode })),
    link: link && { url: urlOf(ctx, link), provider: link.provider },
    problems: await toProblems(businessId, problems),
  };
}

/** Asks the provider now, for a team member or an agent who is waiting. */
export async function checkOrder(
  ctx: AppContext,
  { businessId }: Pick<BusinessContext, 'businessId'>,
  orderId: Types.ObjectId | string,
): Promise<void> {
  try {
    await confirmOrder(ctx, businessId, orderId);
  } catch (err) {
    if (!(err instanceof PaymentError)) throw err;
    throw new AppError(503, 'CHANNEL_UNAVAILABLE', 'The payment provider could not be asked');
  }
}

export async function listPayments(
  { businessId }: TenantContext,
  { cursor, limit }: PageQuery,
): Promise<Page<PaymentDto>> {
  const rows = await PaymentModel.find({ businessId, ...(cursor && { _id: { $lt: cursor } }) })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const numberOf = await orderNumbers(
    businessId,
    rows.map((p) => p.orderId),
  );
  return toPage(rows, limit, (p) => ({
    id: p._id.toString(),
    orderId: p.orderId.toString(),
    orderNumber: numberOf(p.orderId),
    source: p.source,
    provider: p.provider ?? null,
    method: p.method ?? null,
    reference: p.reference ?? null,
    amount: p.amount,
    currency: p.currency,
    kind: p.kind,
    test: p.test,
    createdAt: p.createdAt.toISOString(),
  }));
}

export async function listProblems({ businessId }: TenantContext): Promise<PaymentProblemDto[]> {
  const attempts = await PaymentAttemptModel.find({ businessId, ...PROBLEMS })
    .sort({ _id: -1 })
    .limit(100)
    .lean();
  return toProblems(businessId, attempts);
}

/** A person confirms that they dealt with it, for example by returning the money. */
export const resolveProblem = (
  { businessId }: TenantContext,
  actor: UserDocument,
  id: string,
  how: string,
): Promise<void> =>
  withTransaction(async (session) => {
    const attempt = await PaymentAttemptModel.findOneAndUpdate(
      { businessId, _id: id, ...PROBLEMS },
      { resolvedAt: new Date() },
      { session },
    ).lean();
    if (!attempt) throw notFound('Payment');
    await recordEvent(session, businessId, attempt.orderId, 'payment_resolved', actor, how);
    await recordAudit(session, {
      businessId,
      actor,
      action: 'payment.problem_resolved',
      targetType: 'order',
      targetId: attempt.orderId,
      metadata: { reference: attempt.reference, problem: attempt.problem, how },
    });
  });

async function findPage(token: string) {
  // crossTenant: the customer knows no business. The secret token leads to exactly one order.
  const link = /^[\w-]{43}$/.test(token)
    ? await PaymentLinkModel.findOne({ token }, null, { crossTenant: true }).lean()
    : null;
  if (!link) throw notFound('Payment link');
  const { businessId, orderId } = link;
  const [business, order] = await Promise.all([
    BusinessModel.findOne({ _id: businessId, suspendedAt: null }).lean(),
    OrderModel.findOne({ businessId, _id: orderId }).lean(),
  ]);
  if (!business || !order) throw notFound('Payment link');
  return { link, business, order };
}

const emailOf = async (
  businessId: Types.ObjectId,
  customerId: Types.ObjectId | null | undefined,
) =>
  customerId
    ? ((await CustomerModel.findOne({ businessId, _id: customerId }).lean())?.email ?? null)
    : null;

export async function getPayPage(ctx: AppContext, token: string): Promise<PayPageDto> {
  const { link, business, order } = await findPage(token);
  const { businessId, provider } = link;
  const opened = await openAccount(ctx, businessId, provider);
  const isUsable = opened !== null && !opened.account.error;
  const balance = balanceOf(order);
  const isPaid = order.status === 'open' && order.paymentStatus === 'paid';
  return {
    businessName: business.name,
    orderNumber: order.number,
    amount: isPaid ? order.total : balance,
    alreadyPaid: isPaid || balance === 0 ? 0 : order.paidAmount,
    currency: order.currency,
    status: isPaid ? 'paid' : balance === 0 ? 'closed' : isUsable ? 'payable' : 'unavailable',
    provider,
    test: order.paymentStatus === 'paid' ? order.testPayment : opened?.account.mode === 'test',
    needsEmail: !(await emailOf(businessId, order.customer.id)),
  };
}

/** The customer came back from the provider. What the address says is ignored, and we ask. */
export async function checkPayPage(ctx: AppContext, token: string): Promise<PayPageDto> {
  const { link } = await findPage(token);
  await checkOrder(ctx, link, link.orderId);
  return getPayPage(ctx, token);
}

/** Opens the payment page of the provider. The amount always comes from the order. */
export async function startCheckout(
  ctx: AppContext,
  token: string,
  givenEmail: string | null,
): Promise<{ url: string }> {
  // An earlier attempt may have succeeded without anyone noticing yet.
  const { status } = await checkPayPage(ctx, token);
  if (status === 'unavailable') throw unavailable();
  if (status !== 'payable') {
    throw new AppError(409, 'INVALID_STATE', 'This order cannot be paid any more');
  }
  const { link, business, order } = await findPage(token);
  const { businessId, provider } = link;
  const opened = await openAccount(ctx, businessId, provider);
  if (!opened) throw unavailable();
  const { account, secretKey, api } = opened;
  const balance = balanceOf(order);
  if (balance === 0) throw new AppError(409, 'INVALID_STATE', 'This order cannot be paid any more');

  const recent = await PaymentAttemptModel.findOne({
    businessId,
    orderId: order._id,
    provider,
    mode: account.mode,
    status: 'open',
    // The delivery fee may have changed, or a part may have been paid.
    amount: balance,
    url: { $ne: null },
    createdAt: { $gt: new Date(Math.max(Date.now() - REUSE, account.updatedAt.getTime())) },
  })
    .sort({ _id: -1 })
    .lean();
  if (recent?.url) return { url: recent.url };

  const email = (await emailOf(businessId, order.customer.id)) ?? givenEmail;
  if (!email) {
    const message = 'Enter your email address for the receipt';
    throw new AppError(400, 'VALIDATION_ERROR', message, [{ path: 'email', message }]);
  }
  const _id = new Types.ObjectId();
  const reference = `kasuwa-${_id.toString()}`;
  // Stored before the provider hears of it, so that no payment can arrive unknown.
  await PaymentAttemptModel.create({
    _id,
    businessId,
    orderId: order._id,
    provider,
    mode: account.mode,
    reference,
    amount: balance,
    currency: order.currency,
    nextCheckAt: firstCheck(),
  });
  try {
    const url = await api.createCheckout(secretKey, {
      reference,
      amount: balance,
      currency: order.currency,
      email,
      businessName: business.name,
      orderNumber: order.number,
      returnUrl: `${urlOf(ctx, link)}?returned=1`,
    });
    await PaymentAttemptModel.updateOne({ businessId, _id }, { url });
    return { url };
  } catch (err) {
    if (!(err instanceof PaymentError)) throw err;
    ctx.logger.warn({ err, provider, reference }, 'A payment page could not be created');
    // Nobody received its address, so nobody can pay there.
    await PaymentAttemptModel.updateOne(
      { businessId, _id },
      { status: 'failed', nextCheckAt: null },
    );
    if (err.kind === 'access') await reportAccess(account);
    if (err.kind !== 'unreachable') throw unavailable();
    throw new AppError(
      503,
      'CHANNEL_UNAVAILABLE',
      `${PAYMENT_PROVIDER_LABELS[provider]} did not answer. Please try again.`,
    );
  }
}

/** For agents: the order of this customer, and its link. */
export async function linkForCustomer(
  ctx: AppContext,
  tenant: BusinessContext,
  actor: Actor,
  customerId: string,
  orderNumber: number,
  allowTest: boolean,
) {
  const { businessId } = tenant;
  const order = await OrderModel.findOne({
    businessId,
    number: orderNumber,
    'customer.id': customerId,
  }).lean();
  if (!order) throw notFound('Order');
  const link = await createLink(ctx, tenant, actor, order._id.toString(), { allowTest });
  return { orderNumber, total: money(link.amount, link.currency), url: link.url };
}
