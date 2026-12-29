import type { Channel } from '@kasuwa/shared-types';
import type { ClientSession, Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { isDuplicateKeyError, withTransaction } from '../../database/connection.js';
import { scheduleAgent } from '../agents/conversation-runner.js';
import { startAutomations } from '../automations/start.js';
import { CustomerModel } from '../customers/customer.model.js';
import { announceCustomer } from '../customers/customer.service.js';
import { ConversationModel, MessageModel, type MessageMedia } from './conversation.model.js';

const MAX_ATTEMPTS = 3;
/** Later messages were held up by an outage. Their real age decides whether an agent answers. */
const LATE = 10 * 60_000;
/** The whole message, in English or Hausa. It ends or allows automatic messages again. */
const STOP = /^\s*(?:stop|unsubscribe|daina)[\s.!]*$/i;
const START = /^\s*start[\s.!]*$/i;

export interface IncomingMessage {
  /** Must come from the channel's own verified connection, never from the message itself. */
  businessId: Types.ObjectId;
  channel: Channel;
  /** The provider's ID for this message. */
  externalId: string;
  contact: {
    id: string;
    name: string;
    /** International format. Only for channels where the provider vouches for the number. */
    phone: string | null;
  };
  text: string;
  media?: MessageMedia | null;
  /** By the provider's clock. Now, if the channel does not say. */
  sentAt?: Date;
}

async function findOrCreateCustomer(
  session: ClientSession,
  businessId: Types.ObjectId,
  { name, phone }: IncomingMessage['contact'],
) {
  // Writing makes a simultaneous erasure of the customer conflict with this message.
  const existing =
    phone &&
    (await CustomerModel.findOneAndUpdate(
      { businessId, phone },
      { updatedAt: new Date() },
      { session },
    ).lean());
  if (existing) return existing._id;
  const [created] = await CustomerModel.create([{ businessId, name: name.slice(0, 100), phone }], {
    session,
  });
  if (!created) throw new Error('Customer was not created');
  await announceCustomer(session, businessId, created._id);
  return created._id;
}

async function store(session: ClientSession, message: IncomingMessage): Promise<Types.ObjectId> {
  const { businessId, channel, externalId, contact, text, media = null } = message;
  const now = new Date();
  const sentAt = message.sentAt && message.sentAt < now ? message.sentAt : now;
  const key = { businessId, channel, contactId: contact.id };
  const known = await ConversationModel.findOne(key, null, { session }).lean();
  const customerId =
    known?.customerId ?? (await findOrCreateCustomer(session, businessId, contact));
  const conversation = await ConversationModel.findOneAndUpdate(
    key,
    {
      $set: {
        status: 'open',
        lastMessageText: text.slice(0, 200),
        lastMessageFromCustomer: true,
        lastMessageAt: now,
        waitingSince: known?.waitingSince ?? now,
        aiPendingAt: now.getTime() - sentAt.getTime() > LATE ? sentAt : now,
      },
      $max: { lastInboundAt: sentAt },
      $setOnInsert: { customerId },
      $inc: { unreadCount: 1 },
    },
    { session, upsert: true, returnDocument: 'after' },
  ).orFail();
  if (!known) {
    await startAutomations(session, 'conversation_started', {
      businessId,
      key: `conversation:${conversation._id.toString()}`,
      conversationId: conversation._id,
      customerId,
    });
  }
  const wish = STOP.test(text) ? true : START.test(text) ? false : null;
  if (wish !== null) {
    await CustomerModel.updateOne({ businessId, _id: customerId }, { optedOut: wish }, { session });
  }
  await MessageModel.create(
    [
      {
        businessId,
        conversationId: conversation._id,
        customerId,
        channel,
        kind: 'inbound',
        text,
        authorName: contact.name,
        externalId,
        media,
      },
    ],
    { session },
  );
  return conversation._id;
}

/**
 * The single entry point for customer messages from every channel. Providers deliver at least once,
 * so a message that is already stored is ignored.
 */
export async function receiveMessage(
  ctx: AppContext,
  message: IncomingMessage,
): Promise<{ duplicate: boolean }> {
  const { businessId, channel, externalId } = message;
  for (let attempt = 1; ; attempt++) {
    if (await MessageModel.exists({ businessId, channel, externalId })) return { duplicate: true };
    try {
      const conversationId = await withTransaction((session) => store(session, message));
      ctx.realtime.conversationChanged(businessId, conversationId);
      scheduleAgent(ctx, businessId, conversationId);
      return { duplicate: false };
    } catch (err) {
      // A simultaneous message created the same customer, conversation or message. Look again.
      if (!isDuplicateKeyError(err) || attempt === MAX_ATTEMPTS) throw err;
    }
  }
}
