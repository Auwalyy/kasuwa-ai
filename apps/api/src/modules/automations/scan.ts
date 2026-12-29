import type { AutomationTrigger } from '@kasuwa/shared-types';
import type { AppContext } from '../../context.js';
import { isDuplicateKeyError } from '../../database/connection.js';
import { ConversationModel, type Conversation } from '../conversations/conversation.model.js';
import { AutomationModel, type Automation } from './automation.model.js';
import { addRun } from './start.js';

const PER_AUTOMATION = 200;

type Field = 'repliedAt' | 'waitingSince' | 'lastInboundAt';
interface Scan {
  /** The moment from which the waiting time counts. */
  field: Field;
  filter: object;
  /** Whether it still applies when the run starts. */
  holds: (conversation: Conversation) => boolean;
  /**
   * What makes it a new event. For a silent customer this is their last message, not ours, so an
   * automation cannot write again and again to someone who does not answer.
   */
  since: 'waitingSince' | 'lastInboundAt';
}
export const SCANS: Partial<Record<AutomationTrigger, Scan>> = {
  customer_silent: {
    field: 'repliedAt',
    filter: { waitingSince: null },
    holds: (c) => !c.waitingSince,
    since: 'lastInboundAt',
  },
  team_silent: {
    field: 'waitingSince',
    filter: {},
    holds: (c) => Boolean(c.waitingSince),
    since: 'waitingSince',
  },
  conversation_unresolved: {
    field: 'lastInboundAt',
    filter: {},
    holds: () => true,
    since: 'lastInboundAt',
  },
};

export const scanKey = ({ since }: Scan, c: Conversation) =>
  `${since}:${c._id.toString()}:${c[since]?.getTime() ?? 0}`;

async function scan(automation: Automation, rule: Scan) {
  const { businessId, _id, delayMinutes, scannedUntil } = automation;
  const until = new Date(Date.now() - delayMinutes * 60_000);
  const from = scannedUntil ?? until;
  if (from > until) return;
  const found = await ConversationModel.find({
    businessId,
    status: 'open',
    ...rule.filter,
    [rule.field]: { $gte: from, $lte: until },
  })
    .sort({ [rule.field]: 1 })
    .limit(PER_AUTOMATION)
    .lean();
  for (const conversation of found) {
    try {
      await addRun(
        null,
        automation,
        {
          businessId,
          key: scanKey(rule, conversation),
          conversationId: conversation._id,
          customerId: conversation.customerId,
        },
        new Date(),
      );
    } catch (err) {
      // Found before, or by another process at this moment.
      if (!isDuplicateKeyError(err)) throw err;
    }
  }
  const last = found.length === PER_AUTOMATION ? found.at(-1)?.[rule.field] : null;
  await AutomationModel.updateOne(
    // Unless someone changed or paused it in the meantime.
    { businessId, _id, scannedUntil: scannedUntil ?? null },
    { scannedUntil: last ?? until },
    { timestamps: false },
  );
}

/** Looks for conversations in which nothing has happened for the chosen time. */
export async function scanConversations(ctx: AppContext): Promise<void> {
  // crossTenant: only finds work. Each automation then looks within its own business.
  const automations = (await AutomationModel.find(
    { status: 'active', trigger: { $in: Object.keys(SCANS) as AutomationTrigger[] } },
    null,
    { crossTenant: true },
  ).lean()) as Automation[];
  for (const automation of automations) {
    const rule = SCANS[automation.trigger];
    if (!rule) continue;
    try {
      await scan(automation, rule);
    } catch (err) {
      ctx.logger.error({ err, automationId: automation._id.toString() }, 'A scan failed');
    }
  }
}
