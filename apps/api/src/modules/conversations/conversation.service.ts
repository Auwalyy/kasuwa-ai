import {
  roleHasPermission,
  type ConversationDto,
  type MessageDto,
  type Page,
} from '@kasuwa/shared-types';
import type {
  ConversationQuery,
  PageQuery,
  SendMessageInput,
  UpdateConversationInput,
} from '@kasuwa/validators';
import type { ClientSession, Types } from 'mongoose';
import { ChannelError, WINDOW_CLOSED } from '../../channels/channel.js';
import type { AppContext } from '../../context.js';
import { isDuplicateKeyError, withTransaction } from '../../database/connection.js';
import type { Actor, TenantContext } from '../../middleware/request-types.js';
import { AppError, notFound } from '../../utils/errors.js';
import { contains, toPage } from '../../utils/query.js';
import { scheduleAgent } from '../agents/conversation-runner.js';
import { CustomerModel } from '../customers/customer.model.js';
import { finishDue } from '../follow-ups/follow-up.service.js';
import { MembershipModel } from '../memberships/membership.model.js';
import { UserModel, type UserDocument } from '../users/user.model.js';
import {
  ConversationModel,
  MessageModel,
  type Conversation,
  type Message,
  type MessageTemplate,
} from './conversation.model.js';
import { applyEarly } from './delivery-status.js';

const SEND_TIMEOUT = 15_000;
/** After this, a message that is still "sending" was interrupted, for example by a restart. */
const SEND_ABANDONED = 60_000;
const MAX_SEARCH_CUSTOMERS = 500;
const UNCONFIRMED = 'Sending was interrupted. The customer may or may not have received it.';

const wasAbandoned = (m: Pick<Message, 'status' | 'attemptedAt'>) =>
  m.status === 'sending' && Date.now() - (m.attemptedAt?.getTime() ?? 0) > SEND_ABANDONED;

/** WhatsApp allows normal replies for 24 hours after the customer last wrote. */
const REPLY_WINDOW = 24 * 3_600_000;
const replyUntil = ({ channel, lastInboundAt }: Pick<Conversation, 'channel' | 'lastInboundAt'>) =>
  channel === 'whatsapp' && lastInboundAt ? new Date(lastInboundAt.getTime() + REPLY_WINDOW) : null;
export const canReply = (conversation: Pick<Conversation, 'channel' | 'lastInboundAt'>) =>
  (replyUntil(conversation)?.getTime() ?? Infinity) > Date.now();

const toMessageDto = (m: Message): MessageDto => ({
  id: m._id.toString(),
  kind: m.kind,
  text: m.text,
  authorName: m.authorName ?? null,
  byAgent: m.byAgent,
  status: wasAbandoned(m) ? 'failed' : (m.status ?? null),
  error: wasAbandoned(m) ? UNCONFIRMED : (m.error ?? null),
  media: m.media ? { kind: m.media.kind, filename: m.media.filename ?? null } : null,
  createdAt: m.createdAt.toISOString(),
});

async function toDtos(
  businessId: Types.ObjectId,
  conversations: Conversation[],
): Promise<ConversationDto[]> {
  const [customers, users] = await Promise.all([
    CustomerModel.find({ businessId, _id: { $in: conversations.map((c) => c.customerId) } }).lean(),
    UserModel.find({ _id: { $in: conversations.flatMap((c) => c.assigneeId ?? []) } }).lean(),
  ]);
  const customerById = new Map(customers.map((c) => [c._id.toString(), c]));
  const userById = new Map(users.map((u) => [u._id.toString(), u]));
  return conversations.map((c) => {
    const customer = customerById.get(c.customerId.toString());
    const assignee = c.assigneeId && userById.get(c.assigneeId.toString());
    return {
      id: c._id.toString(),
      channel: c.channel,
      customer: {
        id: c.customerId.toString(),
        name: customer?.name ?? 'Unknown customer',
        phone: customer?.phone ?? null,
      },
      status: c.status,
      priority: c.priority,
      assignee: assignee ? { id: assignee._id.toString(), name: assignee.name } : null,
      tags: c.tags,
      unreadCount: c.unreadCount,
      lastMessage: { text: c.lastMessageText, fromCustomer: c.lastMessageFromCustomer },
      lastMessageAt: c.lastMessageAt.toISOString(),
      ai: c.ai,
      handoffReason: c.handoffReason ?? null,
      language: c.language ?? null,
      replyUntil: replyUntil(c)?.toISOString() ?? null,
    };
  });
}

function afterCursor(cursor: string) {
  const [time, id] = cursor.split('_');
  const lastMessageAt = new Date(Number(time));
  return {
    $or: [{ lastMessageAt: { $lt: lastMessageAt } }, { lastMessageAt, _id: { $lt: id } }],
  };
}

export async function listConversations(
  { businessId }: TenantContext,
  user: UserDocument,
  { cursor, limit, search, assignee, tag, unread, handoff, ...filters }: ConversationQuery,
): Promise<Page<ConversationDto>> {
  const customerIds =
    search &&
    (
      await CustomerModel.find({
        businessId,
        $or: [{ name: contains(search) }, { phone: contains(search) }, { email: contains(search) }],
      })
        .select('_id')
        .sort({ _id: -1 })
        .limit(MAX_SEARCH_CUSTOMERS)
        .lean()
    ).map((c) => c._id);
  const rows = await ConversationModel.find({
    businessId,
    ...filters,
    ...(assignee && {
      assigneeId: assignee === 'me' ? user._id : assignee === 'none' ? null : assignee,
    }),
    ...(tag && { tags: tag }),
    ...(unread && { unreadCount: { $gt: 0 } }),
    ...(handoff && { handoffReason: { $type: 'string' } }),
    ...(customerIds && { customerId: { $in: customerIds } }),
    ...(cursor && afterCursor(cursor)),
  })
    .sort({ lastMessageAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: await toDtos(businessId, page),
    nextCursor:
      rows.length > limit && last ? `${last.lastMessageAt.getTime()}_${last._id.toString()}` : null,
  };
}

async function findConversation(businessId: Types.ObjectId, id: string): Promise<Conversation> {
  const conversation = await ConversationModel.findOne({ businessId, _id: id }).lean();
  if (!conversation) throw notFound('Conversation');
  return conversation;
}

export async function getConversation(
  { businessId }: TenantContext,
  id: string,
): Promise<ConversationDto> {
  const [dto] = await toDtos(businessId, [await findConversation(businessId, id)]);
  if (!dto) throw notFound('Conversation');
  return dto;
}

export async function listMessages(
  { businessId }: TenantContext,
  id: string,
  { cursor, limit }: PageQuery,
): Promise<Page<MessageDto>> {
  await findConversation(businessId, id);
  const rows = await MessageModel.find({
    businessId,
    conversationId: id,
    ...(cursor && { _id: { $lt: cursor } }),
  })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  return toPage(rows, limit, toMessageDto);
}

/** Adds an entry that the customer never sees. */
export const addInternal = (
  session: ClientSession,
  { businessId, _id, customerId, channel }: Conversation,
  kind: 'note' | 'event',
  actor: Actor,
  texts: string[],
) =>
  MessageModel.create(
    texts.map((text) => ({
      businessId,
      conversationId: _id,
      customerId,
      channel,
      kind,
      text,
      authorName: actor.name,
    })),
    { session, ordered: true },
  );

/** Returns the name of a member who may answer conversations, or refuses. */
export async function checkAssignee(
  session: ClientSession,
  businessId: Types.ObjectId,
  userId: string,
): Promise<string> {
  // Writing makes a simultaneous removal or role change conflict with this assignment.
  const membership = await MembershipModel.findOneAndUpdate(
    { businessId, userId },
    { updatedAt: new Date() },
    { session },
  ).lean();
  if (!membership || !roleHasPermission(membership.role, 'conversations:write')) {
    const message = 'This person cannot answer conversations';
    throw new AppError(400, 'VALIDATION_ERROR', message, [{ path: 'assigneeId', message }]);
  }
  const user = await UserModel.findById(userId, null, { session }).lean();
  return user?.name ?? 'a team member';
}

export async function updateConversation(
  ctx: AppContext,
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  input: UpdateConversationInput,
): Promise<ConversationDto> {
  const { businessId } = tenant;
  const { status, priority, assigneeId, tags } = input;
  // Giving the conversation to someone, or resolving it, also decides who answers next.
  const ai = input.ai ?? (assigneeId ? 'paused' : status === 'resolved' ? 'active' : undefined);
  const change = {
    ...input,
    ...(ai && { ai, aiRunId: null, aiLockedUntil: null, aiAttempts: 0 }),
    ...((ai === 'active' || status === 'resolved') && { handoffReason: null }),
    ...(status === 'resolved' && { aiPendingAt: null, waitingSince: null }),
  };
  const conversationId = await withTransaction(async (session) => {
    const before = await ConversationModel.findOneAndUpdate({ businessId, _id: id }, change, {
      session,
      returnDocument: 'before',
      runValidators: true,
    }).lean();
    if (!before) throw notFound('Conversation');

    const events: string[] = [];
    if (assigneeId !== undefined && assigneeId !== (before.assigneeId?.toString() ?? null)) {
      if (assigneeId === null) events.push('removed the assignment');
      else {
        const name = await checkAssignee(session, businessId, assigneeId);
        const isSelf = actor._id.equals(assigneeId);
        events.push(isSelf ? 'took the conversation' : `assigned it to ${name}`);
      }
    }
    if (status && status !== before.status) {
      events.push(status === 'resolved' ? 'resolved the conversation' : 'reopened it');
    }
    if (priority && priority !== before.priority) events.push(`set the priority to ${priority}`);
    if (tags && tags.join() !== before.tags.join()) {
      events.push(tags.length > 0 ? `set the tags to ${tags.join(', ')}` : 'removed the tags');
    }
    if (input.ai && input.ai !== before.ai) {
      events.push(input.ai === 'paused' ? 'paused the AI agent' : 'let the AI agent continue');
    }
    if (events.length > 0) await addInternal(session, before, 'event', actor, events);
    return before._id;
  });
  ctx.realtime.conversationChanged(businessId, conversationId);
  // It answers what the customer wrote during the pause, if nobody did.
  if (input.ai === 'active') scheduleAgent(ctx, businessId, conversationId);
  return getConversation(tenant, id);
}

export async function markRead(
  { realtime }: AppContext,
  { businessId }: TenantContext,
  id: string,
): Promise<void> {
  const conversation = await findConversation(businessId, id);
  if (conversation.unreadCount === 0) return;
  // Subtracts what was seen, so a message that arrives at this moment stays unread.
  await ConversationModel.updateOne(
    { businessId, _id: id, unreadCount: { $gte: conversation.unreadCount } },
    { $inc: { unreadCount: -conversation.unreadCount } },
  );
  realtime.conversationChanged(businessId, conversation._id);
}

export async function addNote(
  { realtime }: AppContext,
  { businessId }: TenantContext,
  actor: UserDocument,
  id: string,
  text: string,
): Promise<void> {
  const conversationId = await withTransaction(async (session) => {
    // Writing makes a simultaneous erasure of the customer conflict, so no note is left behind.
    const conversation = await ConversationModel.findOneAndUpdate(
      { businessId, _id: id },
      { updatedAt: new Date() },
      { session },
    ).lean();
    if (!conversation) throw notFound('Conversation');
    await addInternal(session, conversation, 'note', actor, [text]);
    return conversation._id;
  });
  realtime.conversationChanged(businessId, conversationId);
}

/** Hands a stored message to its channel and records the outcome. */
export async function deliver(
  ctx: AppContext,
  message: Message,
  contactId: string,
): Promise<MessageDto> {
  const { channels, logger, realtime } = ctx;
  const { businessId, conversationId, _id, channel, text, template } = message;
  let result: Partial<Pick<Message, 'status' | 'error' | 'externalId'>>;
  try {
    const adapter = channels[channel];
    if (!adapter) throw new ChannelError('This channel is not connected');
    // Checked for each attempt: a reply can be prepared or repeated after the window closed.
    const conversation = await ConversationModel.findOne({
      businessId,
      _id: conversationId,
    }).lean();
    if (!template && conversation && !canReply(conversation)) throw new ChannelError(WINDOW_CLOSED);
    const signal = AbortSignal.timeout(SEND_TIMEOUT);
    const { externalId } = await adapter.send({
      businessId,
      to: contactId,
      text,
      template: template ?? null,
      signal,
    });
    result = { status: 'sent', externalId, error: null };
  } catch (err) {
    logger.warn({ err, channel, messageId: _id.toString() }, 'Message was not sent');
    result = {
      status: 'failed',
      error: err instanceof ChannelError ? err.message : 'The channel did not accept the message',
    };
  }
  const saved = await MessageModel.findOneAndUpdate({ businessId, _id }, result, {
    returnDocument: 'after',
  }).lean();
  if (result.externalId) await applyEarly(ctx, businessId, channel, result.externalId);
  realtime.conversationChanged(businessId, conversationId);
  if (!saved) throw notFound('Message');
  return toMessageDto(saved);
}

export async function sendReply(
  ctx: AppContext,
  { businessId }: TenantContext,
  actor: UserDocument,
  id: string,
  {
    text,
    idempotencyKey,
    template = null,
  }: SendMessageInput & { template?: MessageTemplate | null },
): Promise<MessageDto> {
  const found = await findConversation(businessId, id);
  const { channel, contactId } = found;
  const adapter = ctx.channels[channel];
  if (!adapter || (adapter.isConnected && !(await adapter.isConnected(businessId)))) {
    throw new AppError(409, 'CHANNEL_UNAVAILABLE', 'This channel is not connected');
  }
  if (template && channel !== 'whatsapp') {
    throw new AppError(409, 'INVALID_STATE', 'Templates exist for WhatsApp only');
  }
  if (!template && !canReply(found)) throw new AppError(409, 'INVALID_STATE', WINDOW_CLOSED);
  let message: Message;
  try {
    // Stored before it is sent, so a crash can never lose track of a message that went out.
    message = await withTransaction(async (session) => {
      const conversation = await ConversationModel.findOneAndUpdate(
        { businessId, _id: id },
        {
          status: 'open',
          lastMessageText: text.slice(0, 200),
          lastMessageFromCustomer: false,
          lastMessageAt: new Date(),
          waitingSince: null,
          repliedAt: new Date(),
          // A person has taken over. This also cancels a reply that an agent is preparing.
          ai: 'paused',
          aiPendingAt: null,
          aiRunId: null,
          aiLockedUntil: null,
          handoffReason: null,
        },
        { session, returnDocument: 'before' },
      ).lean();
      if (!conversation) throw notFound('Conversation');
      await finishDue(session, businessId, id);
      if (!conversation.assigneeId) {
        // Answering means taking the conversation, so that two people do not answer it.
        await ConversationModel.updateOne(
          { businessId, _id: id },
          { assigneeId: actor._id },
          { session },
        );
        await addInternal(session, conversation, 'event', actor, ['took the conversation']);
      }
      const [created] = await MessageModel.create(
        [
          {
            businessId,
            conversationId: conversation._id,
            customerId: conversation.customerId,
            channel,
            kind: 'outbound',
            text,
            authorName: actor.name,
            idempotencyKey,
            template,
            status: 'sending',
            attemptedAt: new Date(),
          },
        ],
        { session },
      );
      if (!created) throw new Error('Message was not created');
      return created.toObject();
    });
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
    const existing = await MessageModel.findOne({ businessId, idempotencyKey }).lean();
    if (existing?.text !== text || existing.conversationId.toString() !== id.toLowerCase()) {
      throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'This key was used for a different message');
    }
    return toMessageDto(existing);
  }
  return deliver(ctx, message, contactId);
}

/** Tries a failed message again. The status is part of the update, so it cannot go out twice. */
export async function retryMessage(
  ctx: AppContext,
  { businessId }: TenantContext,
  id: string,
  messageId: string,
): Promise<MessageDto> {
  const { contactId } = await findConversation(businessId, id);
  const filter = { businessId, conversationId: id, _id: messageId };
  const message = await MessageModel.findOneAndUpdate(
    {
      ...filter,
      $or: [
        { status: 'failed' },
        { status: 'sending', attemptedAt: { $lt: new Date(Date.now() - SEND_ABANDONED) } },
      ],
    },
    { status: 'sending', error: null, attemptedAt: new Date() },
    { returnDocument: 'after' },
  ).lean();
  if (!message) {
    if (!(await MessageModel.exists(filter))) throw notFound('Message');
    throw new AppError(409, 'INVALID_STATE', 'Only failed messages can be sent again');
  }
  return deliver(ctx, message, contactId);
}
