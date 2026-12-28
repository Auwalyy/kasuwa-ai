import type { Channel } from '@kasuwa/shared-types';
import type { Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { EarlyStatusModel, MessageModel } from './conversation.model.js';

interface StatusUpdate {
  businessId: Types.ObjectId;
  channel: Channel;
  externalId: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  error: string | null;
}
/** Updates can arrive in any order, so each one only replaces an earlier stage. */
const REPLACES = {
  sent: ['sending'],
  delivered: ['sending', 'sent'],
  read: ['sending', 'sent', 'delivered'],
  failed: ['sending', 'sent'],
} as const;

async function apply(ctx: AppContext, update: StatusUpdate): Promise<boolean> {
  const { businessId, channel, externalId, status, error } = update;
  const message = await MessageModel.findOneAndUpdate(
    { businessId, channel, externalId, kind: 'outbound', status: { $in: REPLACES[status] } },
    { status, error },
  ).lean();
  if (message) {
    ctx.realtime.conversationChanged(businessId, message.conversationId);
    return true;
  }
  return (await MessageModel.exists({ businessId, channel, externalId })) !== null;
}

/** Records what a provider reports about a message that was sent. */
export async function recordStatus(ctx: AppContext, update: StatusUpdate): Promise<void> {
  if (await apply(ctx, update)) return;
  // The report can be faster than the answer to our own request. `applyEarly` picks it up then.
  await EarlyStatusModel.create(update);
  await apply(ctx, update);
}

/** Called once the provider's ID of a message is stored. */
export async function applyEarly(
  ctx: AppContext,
  businessId: Types.ObjectId,
  channel: Channel,
  externalId: string,
): Promise<void> {
  const early = await EarlyStatusModel.find({ businessId, channel, externalId }).lean();
  for (const { status, error } of early) {
    await apply(ctx, { businessId, channel, externalId, status, error: error ?? null });
  }
}
