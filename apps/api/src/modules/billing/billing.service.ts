import {
  PLAN_LIMITS,
  type BillingDto,
  type BillingQuoteDto,
  type BillingUsageDto,
  type InvoiceDto,
  type PublicSiteDto,
} from '@kasuwa/shared-types';
import type { BillingChoice } from '@kasuwa/validators';
import { Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { withTransaction } from '../../database/connection.js';
import type { TenantContext } from '../../middleware/request-types.js';
import { AppError, notFound } from '../../utils/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { MessageModel } from '../conversations/conversation.model.js';
import { PaymentError } from '../payments/provider.js';
import { getSettings } from '../platform/settings.model.js';
import type { UserDocument } from '../users/user.model.js';
import { countUsage, getAccess, monthStart } from './access.js';
import { InvoiceModel, PlanModel, SubscriptionModel, type Invoice } from './billing.model.js';
import { listVisiblePlans, toPlanDto } from './plans.js';
import { planPeriod, settle } from './periods.js';

const MINUTE = 60_000;
/** Minutes between checks while an invoice is open. The last one repeats. */
const CHECK_AFTER = [1, 1, 2, 3, 5, 10, 15, 30, 60];
const CHECK_FOR = 72 * 60 * MINUTE;
const SWEEP_LIMIT = 20;
const REUSE = 30 * MINUTE;
/** Paystack takes no smaller payments. */
const MIN_AMOUNT = 100_00;

export const toInvoiceDto = (i: Invoice): InvoiceDto => ({
  id: i._id.toString(),
  number: i.number ?? null,
  planName: i.planName,
  months: i.months,
  amount: i.amount,
  credit: i.credit,
  currency: i.currency,
  status: i.status,
  source: i.source,
  test: i.mode === 'test',
  from: i.from?.toISOString() ?? null,
  until: i.until?.toISOString() ?? null,
  paidAt: i.paidAt?.toISOString() ?? null,
  createdAt: i.createdAt.toISOString(),
});

export async function getUsageCounts(businessId: Types.ObjectId): Promise<BillingUsageDto> {
  const [counts, conversations] = await Promise.all([
    Promise.all(PLAN_LIMITS.map(async (name) => [name, await countUsage(businessId, name)])),
    MessageModel.distinct('conversationId', {
      businessId,
      kind: 'inbound',
      createdAt: { $gte: monthStart() },
    }),
  ]);
  return { ...Object.fromEntries(counts), conversations: conversations.length } as BillingUsageDto;
}

export async function getPublicSite(): Promise<PublicSiteDto> {
  const [plans, settings] = await Promise.all([listVisiblePlans(), getSettings()]);
  const { charging, trialDays, registrationOpen, contactEmail } = settings;
  return { plans, charging, trialDays, registrationOpen, contactEmail: contactEmail ?? null };
}

export async function getBilling(
  ctx: AppContext,
  { businessId }: TenantContext,
): Promise<BillingDto> {
  const [access, usage, plans, invoices] = await Promise.all([
    getAccess(businessId),
    getUsageCounts(businessId),
    listVisiblePlans(),
    InvoiceModel.find({ businessId, status: { $in: ['paid', 'review', 'returned'] } })
      .sort({ _id: -1 })
      .limit(50)
      .lean(),
  ]);
  const { state, plan, limits, until, graceUntil, subscription, periods } = access;
  return {
    state,
    plan: plan && toPlanDto(plan),
    until: until?.toISOString() ?? null,
    graceUntil: graceUntil?.toISOString() ?? null,
    upcoming: periods
      .filter((p) => p.from > new Date())
      .map(({ planName, from, until: end }) => ({
        planName,
        from: from.toISOString(),
        until: end.toISOString(),
      })),
    cancelled: Boolean(subscription?.cancelledAt),
    limits,
    usage,
    plans,
    canPayOnline: ctx.billing !== null && state !== 'free',
    testMode: ctx.billing?.mode === 'test',
    invoices: invoices.map(toInvoiceDto),
  };
}

async function prepare(businessId: Types.ObjectId, { planId, months }: BillingChoice) {
  const [access, plan] = await Promise.all([
    getAccess(businessId),
    PlanModel.findOne({ _id: planId, visible: true }).lean(),
  ]);
  if (!plan) throw notFound('Plan');
  if (access.state === 'free') {
    throw new AppError(409, 'INVALID_STATE', 'KASUWA AI is free at the moment');
  }
  if (typeof plan.price !== 'number') {
    throw new AppError(409, 'INVALID_STATE', 'Contact us about this plan');
  }
  const period = planPeriod(access, plan, months);
  const fullPrice = plan.price * months;
  const amount = fullPrice - period.credit;
  if (amount < MIN_AMOUNT) {
    throw new AppError(
      409,
      'INVALID_STATE',
      'What is left of your current plan is worth more than this. Choose a longer time.',
    );
  }
  return { plan, period, fullPrice, amount };
}

export async function getQuote(
  { businessId }: TenantContext,
  choice: BillingChoice,
): Promise<BillingQuoteDto> {
  const { plan, period, amount } = await prepare(businessId, choice);
  return {
    amount,
    credit: period.credit,
    currency: plan.currency,
    isUpgrade: period.isUpgrade,
    from: period.from.toISOString(),
    until: period.until.toISOString(),
  };
}

/** Opens the payment page. The price always comes from the plan, never from the request. */
export async function startCheckout(
  ctx: AppContext,
  { businessId }: TenantContext,
  actor: UserDocument,
  choice: BillingChoice,
): Promise<{ url: string }> {
  const { billing } = ctx;
  if (!billing) {
    throw new AppError(503, 'CHANNEL_UNAVAILABLE', 'Online payment for plans is not set up yet');
  }
  const { plan, period, fullPrice, amount } = await prepare(businessId, choice);
  const { months } = choice;
  const offer = { planId: plan._id, months, fullPrice, basis: period.basis, mode: billing.mode };
  const recent = await InvoiceModel.findOne({
    businessId,
    ...offer,
    source: 'paystack',
    status: 'open',
    url: { $ne: null },
    createdAt: { $gt: new Date(Date.now() - REUSE) },
  })
    .sort({ _id: -1 })
    .lean();
  if (recent?.url) return { url: recent.url };

  const _id = new Types.ObjectId();
  const reference = `kasuwa-plan-${_id.toString()}`;
  // Stored before the provider hears of it, so that no payment can arrive unknown.
  await withTransaction(async (session) => {
    await InvoiceModel.create(
      [
        {
          _id,
          businessId,
          ...offer,
          planName: plan.name,
          amount,
          credit: period.credit,
          currency: plan.currency,
          source: 'paystack',
          reference,
          createdByName: actor.name,
          nextCheckAt: new Date(Date.now() + MINUTE),
        },
      ],
      { session },
    );
    await recordAudit(session, {
      businessId,
      actor,
      action: 'billing.checkout_started',
      targetType: 'invoice',
      targetId: _id,
      metadata: { plan: plan.name, months, amount },
    });
  });
  try {
    const url = await billing.api.createCheckout(billing.secretKey, {
      reference,
      amount,
      currency: plan.currency,
      email: actor.email,
      businessName: 'KASUWA AI',
      returnUrl: `${ctx.env.WEB_ORIGIN}/dashboard/${businessId.toString()}/billing?invoice=${_id.toString()}`,
    });
    await InvoiceModel.updateOne({ businessId, _id }, { url });
    return { url };
  } catch (err) {
    if (!(err instanceof PaymentError)) throw err;
    ctx.logger.warn({ err, reference }, 'A payment page for a plan could not be created');
    // Nobody received its address, so nobody can pay there.
    await InvoiceModel.updateOne({ businessId, _id }, { status: 'failed', nextCheckAt: null });
    throw new AppError(
      503,
      'CHANNEL_UNAVAILABLE',
      'The payment page could not be opened. Please try again later.',
    );
  }
}

/** Asks Paystack about an invoice. Webhooks and visitors can only cause this question. */
export async function confirmInvoice(ctx: AppContext, invoice: Invoice): Promise<void> {
  const { billing, logger } = ctx;
  const { businessId, _id, reference, mode, source } = invoice;
  if (!billing || source !== 'paystack' || mode !== billing.mode) return;
  const charge = await billing.api.find(billing.secretKey, reference);
  if (!charge) return;
  if (charge.reference !== reference || charge.mode !== mode) {
    logger.warn({ reference }, 'The provider answered about another payment');
    return;
  }
  if (charge.state === 'paid') await settle(invoice, charge);
  else if (charge.state === 'failed') {
    await InvoiceModel.updateOne({ businessId, _id, status: 'open' }, { status: 'failed' });
  } else if (charge.state === 'reversed') {
    await InvoiceModel.updateOne(
      { businessId, _id, status: { $ne: 'returned' } },
      { status: 'returned', nextCheckAt: null },
    );
    logger.warn({ reference }, 'A payment for a plan was reversed');
  }
}

/** The payer came back. What the address says is ignored, and we ask. */
export async function checkInvoice(
  ctx: AppContext,
  { businessId }: TenantContext,
  id: string,
): Promise<InvoiceDto> {
  const invoice = await InvoiceModel.findOne({ businessId, _id: id }).lean();
  if (!invoice) throw notFound('Invoice');
  try {
    await confirmInvoice(ctx, invoice);
  } catch (err) {
    if (!(err instanceof PaymentError)) throw err;
    throw new AppError(503, 'CHANNEL_UNAVAILABLE', 'Paystack could not be asked. Try again soon.');
  }
  return toInvoiceDto(await InvoiceModel.findOne({ businessId, _id: id }).orFail().lean());
}

/** Paid time is kept to its end. Afterwards there are no reminders and no days of grace. */
export const setCancelled = (
  { businessId }: TenantContext,
  actor: UserDocument,
  isCancelled: boolean,
): Promise<void> =>
  withTransaction(async (session) => {
    if ((await getAccess(businessId, session)).state === 'free') {
      throw new AppError(409, 'INVALID_STATE', 'KASUWA AI is free at the moment');
    }
    const before = await SubscriptionModel.findOneAndUpdate(
      { businessId },
      { cancelledAt: isCancelled ? new Date() : null },
      { session, upsert: true },
    ).lean();
    if (Boolean(before?.cancelledAt) === isCancelled) return;
    await recordAudit(session, {
      businessId,
      actor,
      action: isCancelled ? 'billing.cancelled' : 'billing.resumed',
      targetType: 'business',
      targetId: businessId,
    });
  });

/** Finds payments whose webhook never arrived. */
export async function sweepInvoices(ctx: AppContext): Promise<void> {
  if (!ctx.billing) return;
  for (let i = 0; i < SWEEP_LIMIT; i++) {
    const now = new Date();
    // crossTenant: only finds work. Each invoice is then handled within its own business.
    const due = await InvoiceModel.findOne({ nextCheckAt: { $lte: now } }, null, {
      crossTenant: true,
      sort: { nextCheckAt: 1 },
    }).lean();
    if (!due) return;
    const { businessId, _id, nextCheckAt, checks, createdAt } = due;
    const minutes = CHECK_AFTER[Math.min(checks + 1, CHECK_AFTER.length - 1)] ?? 60;
    const isOver = now.getTime() - createdAt.getTime() > CHECK_FOR;
    const claimed = await InvoiceModel.updateOne(
      { businessId, _id, nextCheckAt },
      {
        nextCheckAt: isOver ? null : new Date(now.getTime() + minutes * MINUTE),
        $inc: { checks: 1 },
      },
    );
    if (claimed.modifiedCount === 0) continue;
    try {
      await confirmInvoice(ctx, due);
    } catch (err) {
      ctx.logger.warn({ err, invoiceId: _id.toString() }, 'An invoice could not be checked');
    }
  }
}
