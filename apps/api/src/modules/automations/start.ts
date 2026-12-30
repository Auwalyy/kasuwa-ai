import type { AutomationTrigger } from '@kasuwa/shared-types';
import type { ClientSession, Types } from 'mongoose';
import { limitProblem } from '../billing/access.js';
import { AutomationModel, AutomationRunModel, type Automation } from './automation.model.js';

/** Far above normal use. It limits the damage of a mistake, such as a wrong import elsewhere. */
export const RUNS_PER_DAY = 2_000;
const DAY = 86_400_000;

export interface AutomationEvent {
  businessId: Types.ObjectId;
  /** Unique for the event. Repeating the event with the same key does nothing. */
  key: string;
  customerId?: Types.ObjectId | null | undefined;
  conversationId?: Types.ObjectId | null;
  orderId?: Types.ObjectId | null;
  productId?: Types.ObjectId | null;
}

/** Why this run may not happen, or null. */
async function problemOf(session: ClientSession | null, businessId: Types.ObjectId) {
  const since = new Date(Date.now() - DAY);
  const count = await AutomationRunModel.countDocuments({
    businessId,
    createdAt: { $gt: since },
  }).session(session);
  return count >= RUNS_PER_DAY
    ? `The limit of ${RUNS_PER_DAY} runs in 24 hours was reached`
    : limitProblem(businessId, 'automationRuns', { session });
}

export async function addRun(
  session: ClientSession | null,
  automation: Pick<Automation, '_id'>,
  event: AutomationEvent,
  runAt: Date,
) {
  const { businessId } = event;
  const reason = await problemOf(session, businessId);
  await AutomationRunModel.create(
    [
      {
        ...event,
        automationId: automation._id,
        runAt,
        ...(reason && { status: 'skipped', reason }),
      },
    ],
    { session },
  );
}

/**
 * Starts the automations that wait for this event. The runs are stored in the transaction of the
 * event itself, so they exist exactly if it happened. The sweep executes them.
 *
 * Changes that automations make must not call this. That is what rules out endless loops.
 */
export async function startAutomations(
  session: ClientSession,
  trigger: AutomationTrigger | AutomationTrigger[],
  event: AutomationEvent,
): Promise<void> {
  const { businessId, key } = event;
  const automations = await AutomationModel.find(
    { businessId, trigger: { $in: [trigger].flat() }, status: 'active' },
    null,
    { session },
  ).lean();
  for (const automation of automations) {
    const automationId = automation._id;
    const repeated = await AutomationRunModel.exists({ businessId, automationId, key }).session(
      session,
    );
    if (repeated) continue;
    const runAt = new Date(Date.now() + automation.delayMinutes * 60_000);
    await addRun(session, automation, event, runAt);
  }
}
