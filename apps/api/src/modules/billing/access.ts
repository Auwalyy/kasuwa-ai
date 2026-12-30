import type { BillingState, PlanLimit, PlanLimits } from '@kasuwa/shared-types';
import type { ClientSession, Types } from 'mongoose';
import { AppError } from '../../utils/errors.js';
import { AgentRunModel } from '../agents/agent.model.js';
import { AutomationRunModel } from '../automations/automation.model.js';
import { BusinessModel } from '../businesses/business.model.js';
import { KnowledgeSourceModel } from '../knowledge/knowledge.model.js';
import { MembershipModel } from '../memberships/membership.model.js';
import { getSettings } from '../platform/settings.model.js';
import {
  InvoiceModel,
  PlanModel,
  SubscriptionModel,
  type Invoice,
  type Plan,
  type Subscription,
} from './billing.model.js';
import { TRIAL_PLAN, toPlanDto } from './plans.js';

const DAY = 86_400_000;
const NOTHING: PlanLimits = { aiAnswers: 0, automationRuns: 0, members: 0, documents: 0 };

/** Paid time that is not over yet, or was the last. */
export type Period = Invoice & { from: Date; until: Date };

export interface Access {
  state: BillingState;
  /** During the grace period, the plan that ended. */
  plan: Plan | null;
  limits: PlanLimits | null;
  /** End of all paid time, or of the trial. */
  until: Date | null;
  graceUntil: Date | null;
  trialEndsAt: Date | null;
  /** Running and future ones, earliest first. */
  periods: Period[];
  subscription: Subscription | null;
}

/**
 * What a business may use now. It is worked out from the settings, the trial and the paid invoices
 * each time, so there is no stored state that could be wrong.
 */
export async function getAccess(
  businessId: Types.ObjectId,
  session: ClientSession | null = null,
  now = new Date(),
): Promise<Access> {
  const settings = await getSettings(session);
  const business = await BusinessModel.findById(businessId, 'createdAt', { session })
    .orFail()
    .lean();
  const subscription = await SubscriptionModel.findOne({ businessId }, null, { session }).lean();
  const paid = (await InvoiceModel.find({ businessId, status: 'paid' }, null, { session })
    .sort({ until: 1 })
    .lean()) as Period[];
  // Time bought in test mode is worth something only while the platform itself is in test mode.
  const isLive = paid.some((p) => p.mode === 'live');
  const real = paid.filter((p) => p.until > p.from && (p.mode === 'live' || !isLive));
  const periods = real.filter((p) => p.until > now);
  const last = real.at(-1);

  const since = Math.max(business.createdAt.getTime(), settings.chargingSince?.getTime() ?? 0);
  const trialEndsAt = subscription?.trialEndsAt ?? new Date(since + settings.trialDays * DAY);
  const planOf = async (id: Types.ObjectId | null | undefined) =>
    id ? await PlanModel.findById(id, null, { session }).lean() : null;
  const trialPlan = async () =>
    (await planOf(settings.trialPlanId)) ??
    (await PlanModel.findOne({ key: TRIAL_PLAN }, null, { session }).lean());

  const until = last && last.until > trialEndsAt ? last.until : trialEndsAt;
  const graceUntil = subscription?.cancelledAt
    ? until
    : new Date(until.getTime() + settings.graceDays * DAY);
  const common = { until, graceUntil, trialEndsAt, periods, subscription };
  const withPlan = (state: BillingState, plan: Plan | null): Access => ({
    ...common,
    state,
    plan,
    limits: plan && toPlanDto(plan).limits,
  });

  const current = periods.find((p) => p.from <= now);
  if (!settings.charging) {
    return { ...common, state: 'free', plan: null, limits: null, until: null, graceUntil: null };
  }
  if (current) return withPlan('active', await planOf(current.planId));
  if (now < trialEndsAt) return withPlan('trial', await trialPlan());
  const ended = last ? await planOf(last.planId) : await trialPlan();
  if (now < graceUntil) return withPlan('grace', ended);
  return { ...common, state: 'restricted', plan: ended, limits: NOTHING };
}

export const monthStart = (now = new Date()) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()));

export async function countUsage(
  businessId: Types.ObjectId,
  what: PlanLimit,
  session: ClientSession | null = null,
): Promise<number> {
  const createdAt = { $gte: monthStart() };
  switch (what) {
    case 'aiAnswers':
      return AgentRunModel.countDocuments({
        businessId,
        createdAt,
        status: { $in: ['running', 'completed', 'handed_off'] },
      }).session(session);
    case 'automationRuns':
      return AutomationRunModel.countDocuments({
        businessId,
        createdAt,
        status: { $ne: 'skipped' },
      }).session(session);
    case 'members':
      return MembershipModel.countDocuments({ businessId }).session(session);
    case 'documents':
      return KnowledgeSourceModel.countDocuments({ businessId }).session(session);
  }
}

const NAMES: Record<PlanLimit, string> = {
  aiAnswers: 'AI answers this month',
  automationRuns: 'automation runs this month',
  members: 'team members',
  documents: 'knowledge documents',
};

/** Why nothing more of this can be used, or null. `extra` is what is reserved but not counted. */
export async function limitProblem(
  businessId: Types.ObjectId,
  what: PlanLimit,
  { session = null, extra = 0 }: { session?: ClientSession | null; extra?: number } = {},
): Promise<string | null> {
  const { state, limits, plan } = await getAccess(businessId, session);
  const limit = limits?.[what] ?? null;
  if (limit === null) return null;
  if (state === 'restricted')
    return 'Your plan has ended. Choose a plan under Billing to continue.';
  if ((await countUsage(businessId, what, session)) + extra < limit) return null;
  return `Your ${plan?.name ?? 'current'} plan includes ${limit} ${NAMES[what]}. Choose a larger plan under Billing.`;
}

export async function requireRoom(...args: Parameters<typeof limitProblem>): Promise<void> {
  const problem = await limitProblem(...args);
  if (problem) throw new AppError(409, 'LIMIT_REACHED', problem);
}
