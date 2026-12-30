import { PLAN_LIMITS, type PlanLimit } from '@kasuwa/shared-types';
import type { Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { withTransaction } from '../../database/connection.js';
import { billingEmail } from '../../services/email-templates.js';
import { BusinessModel } from '../businesses/business.model.js';
import { membersWith, notify } from '../notifications/notification.service.js';
import { getSettings } from '../platform/settings.model.js';
import { UserModel } from '../users/user.model.js';
import { countUsage, getAccess, monthStart, type Access } from './access.js';
import { SubscriptionModel } from './billing.model.js';
import { formatDay } from './periods.js';

const REMIND_BEFORE = 3 * 86_400_000;
const WARN_AT = 0.8;
const USAGE_NAMES: Record<PlanLimit, string> = {
  aiAnswers: 'AI answers',
  automationRuns: 'automation runs',
  members: 'team members',
  documents: 'knowledge documents',
};

interface Reminder {
  /** Names the occasion, so that each reminder is sent once. */
  key: string;
  text: string;
  email?: string;
}

function aboutTime({ state, plan, until, graceUntil, subscription }: Access): Reminder | null {
  if (!until || !graceUntil || subscription?.cancelledAt) return null;
  const at = until.toISOString();
  const name = plan ? `${plan.name} plan` : 'plan';
  if (state === 'grace') {
    return {
      key: `grace:${at}`,
      email: 'Your plan has ended',
      text: `Your ${name} has ended. Everything keeps working until ${formatDay(graceUntil)}. After that, AI agents and automations stop until you choose a plan.`,
    };
  }
  if (state === 'restricted') {
    return {
      key: `restricted:${at}`,
      email: 'AI agents and automations have stopped',
      text: 'AI agents and automations have stopped, because your plan has ended. Your data is safe, and your team can keep working by hand. Choose a plan to start them again.',
    };
  }
  if (until.getTime() - Date.now() > REMIND_BEFORE) return null;
  return {
    key: `ending:${at}`,
    email: 'Your plan ends soon',
    text: `Your ${state === 'trial' ? 'free trial' : name} ends on ${formatDay(until)}. Choose a plan to continue without a break.`,
  };
}

async function aboutUsage(businessId: Types.ObjectId, { limits, plan, state }: Access) {
  const reminders: Reminder[] = [];
  if (state === 'restricted') return reminders;
  for (const name of PLAN_LIMITS) {
    const limit = limits?.[name];
    // Members and documents do not grow by themselves. Whoever adds them sees the limit.
    if (!limit || name === 'members' || name === 'documents') continue;
    const used = await countUsage(businessId, name);
    if (used < limit * WARN_AT) continue;
    const isOver = used >= limit;
    reminders.push({
      key: `${name}:${isOver ? 100 : 80}:${monthStart().toISOString().slice(0, 7)}`,
      text: isOver
        ? `You have used all ${limit} ${USAGE_NAMES[name]} of your ${plan?.name ?? ''} plan for this month. Choose a larger plan to continue now.`
        : `You have used ${used} of ${limit} ${USAGE_NAMES[name]} of your ${plan?.name ?? ''} plan for this month.`,
      ...(isOver && { email: `All ${USAGE_NAMES[name]} of this month are used` }),
    });
  }
  return reminders;
}

/** Tells the people who can pay about the end of a plan or a limit, once for each occasion. */
export async function remindBusiness(ctx: AppContext, businessId: Types.ObjectId): Promise<void> {
  const access = await getAccess(businessId);
  if (access.state === 'free') return;
  const time = aboutTime(access);
  const reminders = [...(time ? [time] : []), ...(await aboutUsage(businessId, access))];
  for (const { key, text, email } of reminders) {
    if (access.subscription?.notices.includes(key)) continue;
    const userIds = await withTransaction(async (session) => {
      await SubscriptionModel.updateOne(
        { businessId },
        { $setOnInsert: { businessId } },
        { session, upsert: true },
      );
      const claimed = await SubscriptionModel.updateOne(
        { businessId, notices: { $ne: key } },
        { $push: { notices: { $each: [key], $slice: -30 } } },
        { session },
      );
      if (claimed.modifiedCount === 0) return [];
      const members = await membersWith(session, businessId, 'billing:manage');
      await notify(session, members, { businessId, source: 'Billing', text });
      return members;
    });
    if (!email || userIds.length === 0) continue;
    const [business, users] = await Promise.all([
      BusinessModel.findById(businessId).orFail().lean(),
      UserModel.find({ _id: { $in: userIds }, disabledAt: null }).lean(),
    ]);
    for (const user of users) {
      ctx.background.run('billing email', () =>
        ctx.mailer.send(
          billingEmail(ctx.env.WEB_ORIGIN, user.email, user.name, business, email, text),
        ),
      );
    }
  }
}

export async function sweepReminders(ctx: AppContext): Promise<void> {
  if (!(await getSettings()).charging) return;
  for await (const { _id } of BusinessModel.find({ suspendedAt: null }, '_id').lean().cursor()) {
    try {
      await remindBusiness(ctx, _id);
    } catch (err) {
      ctx.logger.warn({ err, businessId: _id.toString() }, 'Reminders could not be sent');
    }
  }
}
