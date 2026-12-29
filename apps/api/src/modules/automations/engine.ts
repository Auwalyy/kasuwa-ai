import {
  AUTOMATION_TRIGGERS,
  type AutomationAction,
  type AutomationCondition,
} from '@kasuwa/shared-types';
import type { CountryCode } from '@kasuwa/validators';
import { Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { withTransaction } from '../../database/connection.js';
import { AppError } from '../../utils/errors.js';
import { fromLocalTime } from '../agents/hours.js';
import { BusinessModel, type Business } from '../businesses/business.model.js';
import { ConversationModel } from '../conversations/conversation.model.js';
import { CustomerModel } from '../customers/customer.model.js';
import { NotificationModel } from '../notifications/notification.model.js';
import { membersWith, notify } from '../notifications/notification.service.js';
import { balanceOf } from '../orders/balance.js';
import { OrderModel } from '../orders/order.model.js';
import { ProductModel } from '../products/product.model.js';
import {
  AutomationModel,
  AutomationRunModel,
  type Automation,
  type AutomationRun,
  type StepResult,
} from './automation.model.js';
import { SCANS, scanConversations, scanKey } from './scan.js';
import { StepSkipped, prepare, type Subject, type Work } from './steps.js';

const MINUTE = 60_000;
/** Longer than a run can take. */
const LOCK = 5 * MINUTE;
/** Minutes before each new attempt. Only for faults that can pass, never for refusals. */
const RETRY_AFTER = [1, 5, 30];
const RUNS_PER_SWEEP = 50;
/** Nobody wants an automatic message at night. */
const DAY_HOURS = { from: '08:00', to: '20:00' };

/** Another process took over, or the customer was erased. */
class RunLost extends Error {}

const localTime = (timeZone: string, now: Date) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' })
    .format(now)
    .split(' ') as [date: string, time: string];

/** Null during the day, otherwise the next morning. */
export function nextMorning(timeZone: string, now: Date): Date | null {
  const [date, time] = localTime(timeZone, now);
  if (time >= DAY_HOURS.from && time < DAY_HOURS.to) return null;
  const today = fromLocalTime(date, DAY_HOURS.from, timeZone);
  if (today > now) return today;
  const tomorrow = new Date(`${date}T00:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return fromLocalTime(tomorrow.toISOString().slice(0, 10), DAY_HOURS.from, timeZone);
}

async function loadSubject(run: AutomationRun): Promise<Subject> {
  const { businessId, customerId, conversationId, orderId, productId } = run;
  const [customer, conversation, order, product] = await Promise.all([
    customerId && CustomerModel.findOne({ businessId, _id: customerId }).lean(),
    conversationId
      ? ConversationModel.findOne({ businessId, _id: conversationId }).lean()
      : customerId &&
        ConversationModel.findOne({ businessId, customerId }).sort({ lastMessageAt: -1 }).lean(),
    orderId && OrderModel.findOne({ businessId, _id: orderId }).lean(),
    productId && ProductModel.findOne({ businessId, _id: productId }).lean(),
  ]);
  return {
    customer: customer ?? null,
    conversation: conversation ?? null,
    order: order ?? null,
    product: product ?? null,
  };
}

/** Time can pass before a run starts. Returns why the event no longer matters. */
export function outdated(
  { trigger }: Automation,
  { key }: AutomationRun,
  { customer, conversation, order, product }: Subject,
): string | null {
  const { subject } = AUTOMATION_TRIGGERS[trigger];
  if (subject === 'product') return product ? null : 'The product no longer exists';
  if (!customer) return 'The customer no longer exists';
  if (subject === 'order') {
    if (!order) return 'The order no longer exists';
    if (trigger !== 'order_cancelled' && order.status === 'cancelled') {
      return 'The order was cancelled';
    }
    if (trigger === 'order_unpaid' && balanceOf(order) === 0) return 'The order was paid';
    if (trigger === 'order_paid' && order.paymentStatus !== 'paid') return 'The order was refunded';
  }
  const scan = SCANS[trigger];
  if (scan) {
    const isSame =
      conversation?.status === 'open' &&
      scan.holds(conversation) &&
      scanKey(scan, conversation) === key;
    if (!isSame) return 'Someone wrote or resolved the conversation in the meantime';
  }
  return null;
}

export function matches(
  condition: AutomationCondition,
  { customer, conversation, order }: Subject,
): boolean {
  switch (condition.field) {
    case 'orderTotal': {
      if (!order) return false;
      const isEnough = order.total >= condition.value;
      return condition.op === 'at_least' ? isEnough : !isEnough;
    }
    case 'channel':
      return (conversation?.channel === condition.value) === (condition.op === 'is');
    case 'leadStatus':
      return (customer?.leadStatus === condition.value) === (condition.op === 'is');
    case 'tag':
      return (customer?.tags.includes(condition.value) ?? false) === (condition.op === 'is');
  }
}

type RunUpdate = Partial<
  Pick<AutomationRun, 'status' | 'reason' | 'runAt' | 'attempts' | 'actions'>
>;

/** Every change requires the lock, so a process that was too slow can no longer do anything. */
const own = ({ businessId, _id, lock }: AutomationRun) => ({
  businessId,
  _id,
  status: 'running' as const,
  lock,
});
const release = (run: AutomationRun, update: RunUpdate) =>
  AutomationRunModel.updateOne(own(run), { ...update, lock: null, lockedUntil: null });

async function perform(work: Work, action: AutomationAction): Promise<void> {
  const { run, step } = work;
  const complete = async (
    result: Omit<StepResult, 'action'>,
    session: Parameters<Parameters<typeof withTransaction>[0]>[0],
  ) => {
    const done = await AutomationRunModel.updateOne(
      { ...own(run), step },
      { step: step + 1, $push: { results: { ...result, action: action.type } } },
      { session },
    );
    if (done.modifiedCount === 0) throw new RunLost();
  };
  try {
    const { apply, after } = await prepare(work, action);
    await withTransaction(async (session) =>
      complete({ outcome: 'done', detail: await apply(session) }, session),
    );
    const { ctx, conversation } = work;
    if (conversation) ctx.realtime.conversationChanged(run.businessId, conversation._id);
    await after?.();
  } catch (err) {
    if (!(err instanceof StepSkipped)) throw err;
    await withTransaction((session) =>
      complete({ outcome: 'skipped', detail: err.message }, session),
    );
  }
}

async function fail(run: AutomationRun, automation: Automation, reason: string) {
  const { businessId } = run;
  await withTransaction(async (session) => {
    const ended = await AutomationRunModel.updateOne(
      own(run),
      { status: 'failed', reason, lock: null, lockedUntil: null },
      { session },
    );
    if (ended.modifiedCount === 0) return;
    const automationId = automation._id;
    const source = 'Failed automation';
    for (const userId of await membersWith(session, businessId, 'automations:write')) {
      // One unread notice is enough, however often it fails.
      const known = { businessId, userId, automationId, source, readAt: null };
      if (await NotificationModel.exists(known).session(session)) continue;
      const text = `“${automation.name}” could not finish: ${reason}`.slice(0, 400);
      await notify(session, [userId], { businessId, text, source, automationId });
    }
  });
}

async function execute(ctx: AppContext, run: AutomationRun): Promise<void> {
  const { businessId } = run;
  const skip = (reason: string) => release(run, { status: 'skipped', reason });
  const [automation, business] = await Promise.all([
    AutomationModel.findOne({
      businessId,
      _id: run.automationId,
    }).lean() as Promise<Automation | null>,
    BusinessModel.findOne({
      _id: businessId,
      suspendedAt: null,
    }).lean() as Promise<Business | null>,
  ]);
  if (!automation) return void (await skip('The automation was deleted'));
  if (!business) return void (await skip('The business is suspended'));
  const tenant = {
    businessId,
    country: business.country as CountryCode,
    currency: business.currency,
  };
  try {
    if (run.attempts > RETRY_AFTER.length + 1) {
      return await fail(run, automation, 'It was interrupted too often');
    }
    if (run.step === 0) {
      if (automation.status !== 'active') return void (await skip('The automation was paused'));
      const subject = await loadSubject(run);
      const reason = outdated(automation, run, subject);
      if (reason) return void (await skip(reason));
      if (!automation.conditions.every((c) => matches(c, subject))) {
        return void (await skip('The conditions were not met'));
      }
      // Direct reactions, such as thanks for a payment, are expected at any time.
      const writes = automation.actions.some(
        ({ type }) => type === 'send_message' || type === 'trigger_agent',
      );
      const morning =
        writes && automation.delayMinutes > 0 && nextMorning(business.timezone, new Date());
      if (morning) {
        await release(run, { status: 'waiting', runAt: morning, attempts: run.attempts - 1 });
        return;
      }
    }
    const actions = run.actions ?? automation.actions;
    if (!run.actions) await AutomationRunModel.updateOne(own(run), { actions });
    for (const [step, action] of actions.entries()) {
      if (step < run.step) continue;
      // Loaded again each time, because the action before may have changed it.
      await perform(
        { ctx, tenant, business, automation, run, step, ...(await loadSubject(run)) },
        action,
      );
    }
    await release(run, { status: 'succeeded', reason: null });
  } catch (err) {
    if (err instanceof RunLost) return;
    const isRefusal = err instanceof AppError && err.status < 500;
    const delay = isRefusal ? undefined : RETRY_AFTER[run.attempts - 1];
    const reason = err instanceof AppError ? err.message : 'Something went wrong';
    if (!isRefusal) {
      ctx.logger.warn({ err, runId: run._id.toString() }, 'An automation was interrupted');
    }
    if (delay === undefined) return await fail(run, automation, reason);
    const runAt = new Date(Date.now() + delay * MINUTE);
    await release(run, { status: 'waiting', reason: `Trying again: ${reason}`, runAt });
  }
}

/** Takes the next run that is due, also one whose process has stopped. */
async function claim(): Promise<AutomationRun | null> {
  const now = new Date();
  const claimed = {
    status: 'running' as const,
    lock: new Types.ObjectId(),
    lockedUntil: new Date(now.getTime() + LOCK),
    $inc: { attempts: 1 },
  };
  const options = { crossTenant: true, returnDocument: 'after' } as const;
  // crossTenant: only finds work. Everything after this happens within the business of the run.
  const run =
    (await AutomationRunModel.findOneAndUpdate(
      { status: 'waiting', runAt: { $lte: now } },
      claimed,
      { ...options, sort: { runAt: 1 } },
    ).lean()) ??
    (await AutomationRunModel.findOneAndUpdate(
      { status: 'running', lockedUntil: { $lt: now } },
      claimed,
      options,
    ).lean());
  return run as AutomationRun | null;
}

/** Starts what is due. Several processes can do this at the same time. */
export async function sweepAutomations(ctx: AppContext): Promise<void> {
  await scanConversations(ctx);
  for (let i = 0; i < RUNS_PER_SWEEP; i++) {
    const run = await claim();
    if (!run) return;
    try {
      await execute(ctx, run);
    } catch (err) {
      // Its lock expires, and then it is tried again.
      ctx.logger.error({ err, runId: run._id.toString() }, 'An automation run broke');
    }
  }
}
