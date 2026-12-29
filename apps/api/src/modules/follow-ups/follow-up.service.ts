import type { FollowUpDto } from '@kasuwa/shared-types';
import type { CreateFollowUpInput } from '@kasuwa/validators';
import type { ClientSession, Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { withTransaction } from '../../database/connection.js';
import type { Actor, BusinessContext } from '../../middleware/request-types.js';
import { AppError, notFound } from '../../utils/errors.js';
import { scheduleAgent } from '../agents/conversation-runner.js';
import { startAutomations } from '../automations/start.js';
import { ConversationModel } from '../conversations/conversation.model.js';
import { addInternal } from '../conversations/conversation.service.js';
import { CustomerModel } from '../customers/customer.model.js';
import { FollowUpModel, type FollowUp } from './follow-up.model.js';

const DAY = 86_400_000;
const MAX_AHEAD = 90 * DAY;
const MAX_OPEN = 5;
const SWEEP_LIMIT = 20;
const OPEN = { $in: ['scheduled', 'due'] as const };

const toDto = (f: FollowUp): FollowUpDto => ({
  id: f._id.toString(),
  conversationId: f.conversationId.toString(),
  note: f.note,
  dueAt: f.dueAt.toISOString(),
  status: f.status,
  createdByName: f.createdByName,
  byAgent: f.byAgent,
});

export async function createFollowUp(
  { businessId }: BusinessContext,
  actor: Actor,
  conversationId: string,
  { note, dueAt }: CreateFollowUpInput,
  byAgent = false,
): Promise<FollowUpDto> {
  const due = new Date(dueAt);
  if (due.getTime() <= Date.now() || due.getTime() > Date.now() + MAX_AHEAD) {
    const message = 'Choose a time in the next 90 days';
    throw new AppError(400, 'VALIDATION_ERROR', message, [{ path: 'dueAt', message }]);
  }
  return withTransaction(async (session) => {
    // Writing makes a simultaneous erasure of the customer conflict.
    const conversation = await ConversationModel.findOneAndUpdate(
      { businessId, _id: conversationId },
      { updatedAt: new Date() },
      { session },
    ).lean();
    if (!conversation) throw notFound('Conversation');
    const open = await FollowUpModel.countDocuments(
      { businessId, conversationId, status: OPEN },
      { session },
    );
    if (open >= MAX_OPEN) {
      throw new AppError(409, 'LIMIT_REACHED', `${MAX_OPEN} follow-ups are waiting already`);
    }
    const [created] = await FollowUpModel.create(
      [
        {
          businessId,
          conversationId: conversation._id,
          customerId: conversation.customerId,
          note,
          dueAt: due,
          createdByName: actor.name,
          byAgent,
        },
      ],
      { session },
    );
    if (!created) throw new Error('Follow-up was not created');
    await addInternal(session, conversation, 'event', actor, [`scheduled a follow-up: ${note}`]);
    return toDto(created.toObject());
  });
}

/** What is still to be done, the most urgent first. */
export async function listFollowUps(
  { businessId }: BusinessContext,
  conversationId: string,
): Promise<FollowUpDto[]> {
  const rows = await FollowUpModel.find({ businessId, conversationId, status: OPEN })
    .sort({ dueAt: 1 })
    .lean();
  return rows.map(toDto);
}

export async function closeFollowUp(
  ctx: AppContext,
  { businessId }: BusinessContext,
  id: string,
  status: 'done' | 'cancelled',
): Promise<FollowUpDto> {
  const followUp = await FollowUpModel.findOneAndUpdate(
    { businessId, _id: id, status: OPEN },
    { status },
    { returnDocument: 'after' },
  ).lean();
  if (!followUp) throw notFound('Follow-up');
  ctx.realtime.conversationChanged(businessId, followUp.conversationId);
  return toDto(followUp);
}

/** Someone wrote to the customer, which is what a due follow-up is waiting for. */
export const finishDue = (
  session: ClientSession,
  businessId: Types.ObjectId,
  conversationId: Types.ObjectId | string,
) =>
  FollowUpModel.updateMany(
    { businessId, conversationId, status: 'due' },
    { status: 'done' },
    { session },
  );

export const handoffText = (note: string) => `Follow-up due: ${note}`.slice(0, 300);

/** Brings follow-ups back at their time: to the agent that promised it, or else to the team. */
export async function sweepFollowUps(ctx: AppContext): Promise<void> {
  // crossTenant: only finds work. Each follow-up is then handled within its own business.
  const due = await FollowUpModel.find({ status: 'scheduled', dueAt: { $lte: new Date() } }, null, {
    crossTenant: true,
  })
    .sort({ dueAt: 1 })
    .limit(SWEEP_LIMIT)
    .lean();
  for (const followUp of due) {
    const { businessId, _id, conversationId, customerId, note, byAgent, createdByName } = followUp;
    const forAgent = await withTransaction(async (session) => {
      const claimed = await FollowUpModel.updateOne(
        { businessId, _id, status: 'scheduled' },
        { status: 'due' },
        { session },
      );
      const before = await ConversationModel.findOne({ businessId, _id: conversationId }, null, {
        session,
      }).lean();
      if (claimed.modifiedCount === 0 || !before) return null;
      const optedOut = await CustomerModel.exists({
        businessId,
        _id: customerId,
        optedOut: true,
      }).session(session);
      const isForAgent =
        byAgent && !optedOut && before.ai === 'active' && Object.keys(ctx.ai).length > 0;
      await ConversationModel.updateOne(
        { businessId, _id: conversationId },
        {
          status: 'open',
          // The runner leaves it to the team if the agent may not write at this moment.
          ...(isForAgent
            ? { aiPendingAt: new Date() }
            : { handoffReason: handoffText(note), priority: 'high' }),
        },
        { session },
      );
      const actor = { name: createdByName };
      await addInternal(session, before, 'event', actor, [`wanted a follow-up now: ${note}`]);
      if (!followUp.byAutomation) {
        await startAutomations(session, 'follow_up_due', {
          businessId,
          key: `follow-up:${_id.toString()}`,
          conversationId,
          customerId,
        });
      }
      return isForAgent;
    });
    if (forAgent === null) continue;
    ctx.realtime.conversationChanged(businessId, conversationId);
    if (forAgent) scheduleAgent(ctx, businessId, conversationId);
  }
}
