import {
  BILLING_STATES,
  type BillingState,
  type Page,
  type PlatformAuditDto,
  type PlatformBusinessDetailDto,
  type PlatformBusinessDto,
  type PlatformDiagnosticsDto,
  type PlatformHealthDto,
  type PlatformInvoiceDto,
  type PlatformOverviewDto,
  type PlatformPlanDto,
  type PlatformSettingsDto,
  type PlatformUserDto,
} from '@kasuwa/shared-types';
import type {
  GrantPeriodInput,
  PageQuery,
  PlanInput,
  PlatformSearch,
  PlatformSettingsInput,
} from '@kasuwa/validators';
import type { Types } from 'mongoose';
import { MODELS } from '../../ai/catalogue.js';
import type { AppContext } from '../../context.js';
import {
  databaseIsReady,
  isDuplicateKeyError,
  withTransaction,
} from '../../database/connection.js';
import { AppError, forbidden, notFound } from '../../utils/errors.js';
import { contains, toPage } from '../../utils/query.js';
import { AgentRunModel } from '../agents/agent.model.js';
import { getUsage } from '../agents/run.js';
import { AuditLogModel } from '../audit/audit.model.js';
import { recordAudit, type AuditAction } from '../audit/audit.service.js';
import { SessionModel } from '../auth/session.model.js';
import { AutomationRunModel } from '../automations/automation.model.js';
import { getAccess, monthStart } from '../billing/access.js';
import { InvoiceModel, PlanModel, SubscriptionModel, type Plan } from '../billing/billing.model.js';
import { getUsageCounts, toInvoiceDto } from '../billing/billing.service.js';
import { activate, lockSubscription, planPeriod } from '../billing/periods.js';
import { toPlanDto } from '../billing/plans.js';
import { BusinessModel, type Business } from '../businesses/business.model.js';
import { ConversationModel, MessageModel } from '../conversations/conversation.model.js';
import { CustomerModel } from '../customers/customer.model.js';
import { KnowledgeSourceModel } from '../knowledge/knowledge.model.js';
import { MembershipModel } from '../memberships/membership.model.js';
import { OrderModel } from '../orders/order.model.js';
import { PaymentAccountModel, PaymentAttemptModel } from '../payments/payment.model.js';
import { ProductModel } from '../products/product.model.js';
import { UserModel, type UserDocument } from '../users/user.model.js';
import { WhatsAppConnectionModel } from '../whatsapp/connection.model.js';
import { PlatformAuditModel, recordPlatformAudit, type PlatformAction } from './platform.model.js';
import { PlatformSettingsModel, getSettings } from './settings.model.js';

/**
 * Queries here look at all businesses, so they use `crossTenant`. Only routes for staff call them,
 * and what they return never contains what customers wrote or who they are.
 */
const ALL = { crossTenant: true } as const;
const DAY = 86_400_000;
const STARTED_AT = new Date();
const ago = (time: number) => new Date(Date.now() - time);

type BusinessRow = Business & { _id: Types.ObjectId };

export async function getOverview(): Promise<PlatformOverviewDto> {
  const recent = { createdAt: { $gt: ago(30 * DAY) } };
  const [businesses, newBusinesses, users, suspended, invoicesToReview] = await Promise.all([
    BusinessModel.countDocuments({}),
    BusinessModel.countDocuments(recent),
    UserModel.countDocuments({ emailVerifiedAt: { $ne: null } }),
    BusinessModel.countDocuments({ suspendedAt: { $ne: null } }),
    InvoiceModel.countDocuments({ status: 'review' }, ALL),
  ]);
  const [ordering, writing, income, cost] = await Promise.all([
    OrderModel.distinct('businessId', recent, ALL),
    ConversationModel.distinct('businessId', { lastInboundAt: recent.createdAt }, ALL),
    InvoiceModel.aggregate<{ total: number }>(
      [
        { $match: { status: 'paid', mode: 'live', paidAt: { $gte: monthStart() } } },
        { $group: { _id: null, total: { $sum: '$receivedAmount' } } },
      ],
      ALL,
    ),
    AgentRunModel.aggregate<{ total: number }>(
      [
        { $match: { createdAt: { $gte: monthStart() } } },
        { $group: { _id: null, total: { $sum: '$costMicros' } } },
      ],
      ALL,
    ),
  ]);
  const states = Object.fromEntries(BILLING_STATES.map((s) => [s, 0])) as Record<
    BillingState,
    number
  >;
  // One after another. If this gets slow with thousands of businesses, store the result hourly.
  for await (const { _id } of BusinessModel.find({ suspendedAt: null }, '_id').lean().cursor()) {
    states[(await getAccess(_id)).state] += 1;
  }
  return {
    businesses,
    newBusinesses,
    activeBusinesses: new Set([...ordering, ...writing].map(String)).size,
    suspendedBusinesses: suspended,
    users,
    states,
    income: income[0]?.total ?? 0,
    currency: 'NGN',
    aiCostMicros: cost[0]?.total ?? 0,
    invoicesToReview,
  };
}

async function toBusinesses(rows: BusinessRow[]): Promise<PlatformBusinessDto[]> {
  const memberships = await MembershipModel.find(
    { businessId: { $in: rows.map((b) => b._id) }, role: 'owner' },
    null,
    ALL,
  ).lean();
  const users = await UserModel.find({ _id: { $in: memberships.map((m) => m.userId) } }).lean();
  return rows.map((b) => {
    const owners = memberships.filter((m) => m.businessId.equals(b._id)).map((m) => m.userId);
    return {
      id: b._id.toString(),
      name: b.name,
      industry: b.industry,
      country: b.country,
      createdAt: b.createdAt.toISOString(),
      suspendedAt: b.suspendedAt?.toISOString() ?? null,
      owners: users
        .filter((u) => owners.some((id) => id.equals(u._id)))
        .map(({ name, email }) => ({ name, email })),
    };
  });
}

export async function listBusinesses({
  search,
  cursor,
  limit,
}: PlatformSearch): Promise<Page<PlatformBusinessDto>> {
  let filter = {};
  if (search) {
    const users = await UserModel.find({ email: contains(search) }, '_id')
      .limit(200)
      .lean();
    const owned = await MembershipModel.find(
      { userId: { $in: users.map((u) => u._id) }, role: 'owner' },
      'businessId',
      ALL,
    ).lean();
    filter = {
      $or: [{ name: contains(search) }, { _id: { $in: owned.map((m) => m.businessId) } }],
    };
  }
  const rows = await BusinessModel.find({ $and: [filter, cursor ? { _id: { $lt: cursor } } : {}] })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const items = await toBusinesses(rows.slice(0, limit));
  return { items, nextCursor: rows.length > limit ? (items.at(-1)?.id ?? null) : null };
}

const findBusiness = async (id: string): Promise<BusinessRow> => {
  const business = await BusinessModel.findById(id).lean();
  if (!business) throw notFound('Business');
  return business;
};

export async function getBusiness(ctx: AppContext, id: string): Promise<PlatformBusinessDetailDto> {
  const row = await findBusiness(id);
  const businessId = row._id;
  const [business] = await toBusinesses([row]);
  if (!business) throw notFound('Business');
  const [access, usage, invoices, ai, whatsapp, accounts, ...counts] = await Promise.all([
    getAccess(businessId),
    getUsageCounts(businessId),
    InvoiceModel.find({ businessId, status: { $in: ['paid', 'review', 'returned'] } })
      .sort({ _id: -1 })
      .limit(20)
      .lean(),
    getUsage(ctx, businessId),
    WhatsAppConnectionModel.findOne({ businessId }).lean(),
    PaymentAccountModel.find({ businessId }).lean(),
    CustomerModel.countDocuments({ businessId }),
    ProductModel.countDocuments({ businessId }),
    OrderModel.countDocuments({ businessId }),
    ConversationModel.countDocuments({ businessId }),
  ]);
  const [customers, products, orders, conversations] = counts;
  return {
    ...business,
    suspendedReason: row.suspendedReason ?? null,
    supportAccessUntil: row.supportAccessUntil?.toISOString() ?? null,
    billing: {
      state: access.state,
      planName: access.plan?.name ?? null,
      until: access.until?.toISOString() ?? null,
      limits: access.limits,
      usage,
      invoices: invoices.map(toInvoiceDto),
    },
    aiCostMicros: ai.costMicros,
    counts: { customers, products, orders, conversations },
    integrations: [
      {
        name: 'WhatsApp',
        ok: !whatsapp || (!whatsapp.error && whatsapp.webhookVerifiedAt !== null),
        status: !whatsapp
          ? 'Not connected'
          : (whatsapp.error ??
            (whatsapp.webhookVerifiedAt ? 'Connected' : 'Waiting for the webhook')),
      },
      ...accounts.map((a) => ({
        name: a.provider === 'paystack' ? 'Paystack' : 'Flutterwave',
        ok: !a.error,
        status: a.error ?? `Connected in ${a.mode} mode`,
      })),
    ],
  };
}

/** Changes a business and records it on both sides, so that its owner sees it too. */
function changeBusiness(
  staff: UserDocument,
  id: string,
  action: PlatformAction,
  businessAction: AuditAction | null,
  details: { reason: string; metadata?: Record<string, unknown> },
  change: (business: BusinessRow) => object,
) {
  return withTransaction(async (session) => {
    const business = await BusinessModel.findById(id, null, { session }).lean();
    if (!business) throw notFound('Business');
    await BusinessModel.updateOne({ _id: business._id }, change(business), { session });
    await recordPlatformAudit(session, staff, action, business, details);
    if (!businessAction) return;
    await recordAudit(session, {
      businessId: business._id,
      actor: staff,
      action: businessAction,
      targetType: 'business',
      targetId: business._id,
      metadata: { ...details.metadata, reason: details.reason },
    });
  });
}

export const setSuspended = (
  staff: UserDocument,
  id: string,
  isSuspended: boolean,
  reason: string,
) =>
  changeBusiness(
    staff,
    id,
    isSuspended ? 'business.suspended' : 'business.reactivated',
    isSuspended ? 'support.suspended' : 'support.reactivated',
    { reason },
    (business) => {
      if ((business.suspendedAt != null) === isSuspended) {
        throw new AppError(409, 'INVALID_STATE', 'The business is already in this state');
      }
      return {
        suspendedAt: isSuspended ? new Date() : null,
        suspendedReason: isSuspended ? reason : null,
      };
    },
  );

/** Works only while the business allows it, and the business sees who looked and why. */
export async function getDiagnostics(
  staff: UserDocument,
  id: string,
  reason: string,
): Promise<PlatformDiagnosticsDto> {
  await changeBusiness(
    staff,
    id,
    'business.diagnostics_viewed',
    'support.viewed',
    { reason },
    ({ supportAccessUntil }) => {
      if (!supportAccessUntil || supportAccessUntil <= new Date()) {
        throw forbidden('The business has not allowed support access. Its owner can in Settings.');
      }
      return {};
    },
  );
  const { _id: businessId } = await findBusiness(id);
  const since = { $gt: ago(14 * DAY) };
  const latest = { sort: { _id: -1 as const }, limit: 20 };
  const [runs, automations, messages, sources, payments, changes] = await Promise.all([
    AgentRunModel.find({ businessId, status: 'failed', createdAt: since }, null, latest).lean(),
    AutomationRunModel.find(
      { businessId, status: { $in: ['failed', 'skipped'] }, createdAt: since },
      null,
      latest,
    ).lean(),
    MessageModel.find(
      { businessId, status: 'failed', createdAt: since },
      'error createdAt channel',
      latest,
    ).lean(),
    KnowledgeSourceModel.find({ businessId, status: 'failed' }, 'error createdAt', latest).lean(),
    PaymentAttemptModel.find({ businessId, problem: { $ne: null } }, null, latest).lean(),
    AuditLogModel.find({ businessId }).sort({ _id: -1 }).limit(30).lean(),
  ]);
  const entry = (area: string, at: Date, detail: string | null | undefined) => ({
    area,
    at: at.toISOString(),
    detail: detail ?? 'No details were recorded',
  });
  return {
    failures: [
      ...runs.map((r) => entry('AI agent', r.createdAt, r.reason)),
      ...automations.map((r) => entry('Automation', r.createdAt, r.reason)),
      ...messages.map((m) => entry(`Message by ${m.channel}`, m.createdAt, m.error)),
      ...sources.map((s) => entry('Knowledge', s.createdAt, s.error)),
      ...payments.map((p) => entry('Payment', p.createdAt, p.problem)),
    ].sort((a, b) => b.at.localeCompare(a.at)),
    changes: changes.map((c) => ({
      at: c.createdAt.toISOString(),
      actorName: c.actorName,
      action: c.action,
    })),
  };
}

/** Time that was paid outside the app, or is a gift. It follows the same rules as a purchase. */
export async function grantPeriod(
  staff: UserDocument,
  id: string,
  { planId, months, amount, idempotencyKey, reason }: GrantPeriodInput,
): Promise<void> {
  const business = await findBusiness(id);
  const businessId = business._id;
  const reference = `kasuwa-manual-${idempotencyKey}`;
  try {
    await withTransaction(async (session) => {
      const plan = await PlanModel.findById(planId, null, { session }).lean();
      if (!plan) throw notFound('Plan');
      await lockSubscription(session, businessId);
      const { basis } = planPeriod(await getAccess(businessId, session), plan, months);
      const [invoice] = await InvoiceModel.create(
        [
          {
            businessId,
            planId: plan._id,
            planName: plan.name,
            months,
            amount,
            fullPrice: amount,
            basis,
            currency: plan.currency,
            source: 'manual',
            mode: 'live',
            reference,
            createdByName: staff.name,
          },
        ],
        { session },
      );
      if (!invoice) throw new Error('Invoice was not created');
      await activate(session, invoice.toObject(), { receivedAmount: amount });
      const metadata = { plan: plan.name, months, amount };
      await recordPlatformAudit(session, staff, 'billing.time_granted', business, {
        reason,
        metadata,
      });
      await recordAudit(session, {
        businessId,
        actor: staff,
        action: 'billing.changed_by_platform',
        targetType: 'invoice',
        targetId: invoice._id,
        metadata: { ...metadata, reason },
      });
    });
  } catch (err) {
    // The same request arrived twice.
    if (isDuplicateKeyError(err) && (await InvoiceModel.exists({ businessId, reference }))) return;
    throw err;
  }
}

export async function extendTrial(staff: UserDocument, id: string, days: number, reason: string) {
  const business = await findBusiness(id);
  const businessId = business._id;
  await withTransaction(async (session) => {
    await lockSubscription(session, businessId);
    const { trialEndsAt } = await getAccess(businessId, session);
    const start = Math.max(trialEndsAt?.getTime() ?? 0, Date.now());
    await SubscriptionModel.updateOne(
      { businessId },
      { trialEndsAt: new Date(start + days * DAY), notices: [] },
      { session },
    );
    const metadata = { days };
    await recordPlatformAudit(session, staff, 'billing.trial_extended', business, {
      reason,
      metadata,
    });
    await recordAudit(session, {
      businessId,
      actor: staff,
      action: 'billing.changed_by_platform',
      targetType: 'business',
      targetId: businessId,
      metadata: { ...metadata, reason },
    });
  });
}

export async function listInvoices({
  status,
  cursor,
  limit,
}: PageQuery & { status?: 'paid' | 'review' | undefined }): Promise<Page<PlatformInvoiceDto>> {
  const rows = await InvoiceModel.find(
    {
      status: status ?? { $in: ['paid', 'review', 'returned'] },
      ...(cursor && { _id: { $lt: cursor } }),
    },
    null,
    ALL,
  )
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const businesses = await BusinessModel.find(
    { _id: { $in: rows.map((i) => i.businessId) } },
    'name',
  ).lean();
  const names = new Map(businesses.map((b) => [b._id.toString(), b.name]));
  return toPage(rows, limit, (i) => ({
    ...toInvoiceDto(i),
    businessId: i.businessId.toString(),
    businessName: names.get(i.businessId.toString()) ?? `${i.businessName ?? 'Unknown'} (deleted)`,
    reference: i.reference,
    receivedAmount: i.receivedAmount ?? null,
  }));
}

/** Money that did not fit: either it buys the time after all, or it was returned at Paystack. */
export const resolveInvoice = (
  staff: UserDocument,
  id: string,
  isAccepted: boolean,
  reason: string,
): Promise<void> =>
  withTransaction(async (session) => {
    const invoice = await InvoiceModel.findOne({ _id: id, status: 'review' }, null, {
      ...ALL,
      session,
    }).lean();
    if (!invoice) throw notFound('Invoice');
    const { businessId, _id, reference } = invoice;
    if (isAccepted) {
      await activate(session, invoice, {
        receivedAmount: invoice.receivedAmount ?? 0,
        isDecided: true,
      });
    } else {
      await InvoiceModel.updateOne({ businessId, _id }, { status: 'returned' }, { session });
    }
    await recordPlatformAudit(
      session,
      staff,
      isAccepted ? 'invoice.accepted' : 'invoice.returned',
      { _id, name: reference },
      { reason },
    );
    await recordAudit(session, {
      businessId,
      actor: staff,
      action: 'billing.changed_by_platform',
      targetType: 'invoice',
      targetId: _id,
      metadata: { reason, accepted: isAccepted },
    });
  });

export async function listUsers({
  search,
  cursor,
  limit,
}: PlatformSearch): Promise<Page<PlatformUserDto>> {
  const rows = await UserModel.find({
    ...(search && { $or: [{ name: contains(search) }, { email: contains(search) }] }),
    ...(cursor && { _id: { $lt: cursor } }),
  })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const memberships = await MembershipModel.find(
    { userId: { $in: rows.map((u) => u._id) } },
    null,
    ALL,
  ).lean();
  const businesses = await BusinessModel.find(
    { _id: { $in: memberships.map((m) => m.businessId) } },
    'name',
  ).lean();
  const names = new Map(businesses.map((b) => [b._id.toString(), b.name]));
  return toPage(rows, limit, (u) => ({
    id: u._id.toString(),
    name: u.name,
    email: u.email,
    emailVerified: u.emailVerifiedAt != null,
    disabledAt: u.disabledAt?.toISOString() ?? null,
    platformRole: u.platformRole ?? null,
    businesses: memberships
      .filter((m) => m.userId.equals(u._id))
      .map(({ businessId, role }) => ({
        id: businessId.toString(),
        name: names.get(businessId.toString()) ?? '',
        role,
      })),
    createdAt: u.createdAt.toISOString(),
  }));
}

export const setUserDisabled = (
  staff: UserDocument,
  id: string,
  isDisabled: boolean,
  reason: string,
): Promise<void> =>
  withTransaction(async (session) => {
    const user = await UserModel.findById(id, null, { session });
    if (!user) throw notFound('User');
    // Otherwise one stolen account could lock everyone else out.
    if (user.platformRole) {
      throw forbidden('Staff accounts can only be changed on the server');
    }
    await UserModel.updateOne(
      { _id: user._id },
      { disabledAt: isDisabled ? new Date() : null },
      { session },
    );
    if (isDisabled) await SessionModel.deleteMany({ userId: user._id }, { session });
    await recordPlatformAudit(
      session,
      staff,
      isDisabled ? 'user.disabled' : 'user.enabled',
      { _id: user._id, name: user.email },
      { reason },
    );
  });

const toPlatformPlan = (p: Plan): PlatformPlanDto => ({
  ...toPlanDto(p),
  key: p.key,
  visible: p.visible,
  position: p.position,
  aiBudgetUsd: p.aiBudgetUsd ?? null,
});

export const listPlans = async (): Promise<PlatformPlanDto[]> =>
  (await PlanModel.find().sort({ position: 1, _id: 1 }).lean()).map(toPlatformPlan);

export const createPlan = (staff: UserDocument, input: PlanInput): Promise<PlatformPlanDto> =>
  withTransaction(async (session) => {
    const [plan] = await PlanModel.create([{ ...input, key: `plan-${Date.now().toString(36)}` }], {
      session,
    });
    if (!plan) throw new Error('Plan was not created');
    await recordPlatformAudit(session, staff, 'plan.created', plan, { metadata: { ...input } });
    return toPlatformPlan(plan.toObject());
  });

/** Invoices keep the price at which they were made. New limits count for everyone at once. */
export const updatePlan = (
  staff: UserDocument,
  id: string,
  input: PlanInput,
): Promise<PlatformPlanDto> =>
  withTransaction(async (session) => {
    const before = await PlanModel.findByIdAndUpdate(id, input, { session }).lean();
    if (!before) throw notFound('Plan');
    const { name, price, limits, visible, aiBudgetUsd } = before;
    await recordPlatformAudit(session, staff, 'plan.updated', before, {
      metadata: { before: { name, price, limits, visible, aiBudgetUsd }, after: { ...input } },
    });
    return toPlatformPlan(await PlanModel.findById(id, null, { session }).orFail().lean());
  });

export async function getPlatformSettings(): Promise<PlatformSettingsDto> {
  const s = await getSettings();
  return {
    charging: s.charging,
    trialDays: s.trialDays,
    graceDays: s.graceDays,
    trialPlanId: s.trialPlanId?.toString() ?? null,
    registrationOpen: s.registrationOpen,
    aiPaused: s.aiPaused,
    disabledModels: s.disabledModels,
    contactEmail: s.contactEmail ?? null,
  };
}

export async function updateSettings(
  staff: UserDocument,
  input: PlatformSettingsInput,
): Promise<PlatformSettingsDto> {
  const unknown = input.disabledModels?.find((id) => !(id in MODELS));
  if (unknown) throw new AppError(400, 'VALIDATION_ERROR', `Unknown model ${unknown}`);
  if (input.trialPlanId && !(await PlanModel.exists({ _id: input.trialPlanId }))) {
    throw notFound('Plan');
  }
  const before = await getPlatformSettings();
  await withTransaction(async (session) => {
    const { chargingSince } = await getSettings(session);
    await PlatformSettingsModel.updateOne(
      { _id: 'settings' },
      { ...input, ...(input.charging && !chargingSince && { chargingSince: new Date() }) },
      { session, upsert: true },
    );
    await recordPlatformAudit(
      session,
      staff,
      'settings.updated',
      { _id: null, name: 'Settings' },
      { metadata: { before, after: { ...input } } },
    );
  });
  return getPlatformSettings();
}

export async function getHealth(ctx: AppContext): Promise<PlatformHealthDto> {
  const { env, ai, billing } = ctx;
  const isProduction = env.NODE_ENV === 'production';
  const late = { $lt: ago(5 * 60_000) };
  const lastDay = { $gt: ago(DAY) };
  const { disabledModels, aiPaused } = await getSettings();
  const service = (name: string, ok: boolean, yes: string, no: string) => ({
    name,
    ok,
    status: ok ? yes : no,
  });
  const count = async (name: string, waiting: Promise<number>) => ({
    name,
    waiting: await waiting,
  });
  const failed = async (name: string, number: Promise<number>) => ({ name, count: await number });
  const failedInLastDay = { status: 'failed', createdAt: lastDay } as const;
  return {
    startedAt: STARTED_AT.toISOString(),
    environment: env.NODE_ENV,
    services: [
      service('Database', await databaseIsReady(), 'Working', 'Not reachable'),
      service(
        'Email',
        env.EMAIL_PROVIDER === 'smtp',
        'SMTP is set up',
        'Emails are only written to the log',
      ),
      service(
        'AI',
        Object.keys(ai).length > 0 && !aiPaused,
        'Available',
        'Paused or without a key',
      ),
      service(
        'Knowledge search',
        ctx.embedder !== null,
        'Available',
        'No provider with embeddings',
      ),
      service(
        'Credential encryption',
        ctx.whatsapp !== null,
        'Set up',
        'ENCRYPTION_KEY is missing',
      ),
      service(
        'Subscription payments',
        billing !== null && (billing.mode === 'live' || !isProduction),
        `Paystack in ${billing?.mode ?? ''} mode`,
        'BILLING_PAYSTACK_SECRET_KEY is missing',
      ),
    ],
    models: Object.entries(MODELS).map(([id, { label, provider }]) => ({
      id,
      label,
      provider,
      hasKey: ai[provider] !== undefined,
      enabled: !disabledModels.includes(id),
    })),
    backlog: await Promise.all([
      count(
        'Conversations waiting for an AI answer',
        ConversationModel.countDocuments({ ai: 'active', aiPendingAt: late }, ALL),
      ),
      count(
        'Automation runs',
        AutomationRunModel.countDocuments({ status: 'waiting', runAt: late }, ALL),
      ),
      count(
        'Knowledge documents in processing',
        KnowledgeSourceModel.countDocuments({ status: 'processing', updatedAt: late }, ALL),
      ),
      count('Payments to check', PaymentAttemptModel.countDocuments({ nextCheckAt: late }, ALL)),
    ]),
    failures: await Promise.all([
      failed('AI answers', AgentRunModel.countDocuments(failedInLastDay, ALL)),
      failed('Automation runs', AutomationRunModel.countDocuments(failedInLastDay, ALL)),
      failed('Messages to customers', MessageModel.countDocuments(failedInLastDay, ALL)),
    ]),
  };
}

export async function listAudit({ cursor, limit }: PageQuery): Promise<Page<PlatformAuditDto>> {
  const rows = await PlatformAuditModel.find(cursor ? { _id: { $lt: cursor } } : {})
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  return toPage(rows, limit, (a) => ({
    id: a._id.toString(),
    action: a.action,
    actorName: a.actorName,
    target: a.target,
    reason: a.reason ?? null,
    createdAt: a.createdAt.toISOString(),
  }));
}
