import { CHANNELS } from '@kasuwa/shared-types';
import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const id = (ref: string) => ({ type: Schema.Types.ObjectId, ref, required: true }) as const;
const businessId = { ...id('Business'), immutable: true } as const;

/** One per customer address and channel. It is reopened when the customer writes again. */
const conversationSchema = new Schema(
  {
    businessId,
    channel: { type: String, enum: CHANNELS, required: true, immutable: true },
    /** The customer's address in the channel, such as a phone number. */
    contactId: { type: String, required: true, immutable: true },
    customerId: id('Customer'),
    status: { type: String, enum: ['open', 'resolved'], default: 'open' },
    priority: { type: String, enum: ['normal', 'high'], default: 'normal' },
    assigneeId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    tags: { type: [String], default: [] },
    /** Customer messages that nobody on the team has read. */
    unreadCount: { type: Number, default: 0 },
    lastMessageText: { type: String, default: '' },
    lastMessageFromCustomer: { type: Boolean, default: true },
    lastMessageAt: { type: Date, required: true },
    /** `paused` means that a person is handling it. Resolving the conversation ends the pause. */
    ai: { type: String, enum: ['active', 'paused'], default: 'active' },
    /** Why an agent asked for a person. Cleared when someone replies. */
    handoffReason: { type: String, default: null },
    language: { type: String, default: null },
    /** Set while a customer message is unanswered. It is the agents' work queue. */
    aiPendingAt: { type: Date, default: null },
    /** The run that may reply. Cleared when a person replies, which cancels the run. */
    aiRunId: { type: Schema.Types.ObjectId, default: null },
    /** No other run may start before this time. */
    aiLockedUntil: { type: Date, default: null },
    aiAttempts: { type: Number, default: 0 },
  },
  { timestamps: true },
);
conversationSchema.plugin(tenantScoped);
conversationSchema.index({ businessId: 1, channel: 1, contactId: 1 }, { unique: true });
conversationSchema.index({ businessId: 1, lastMessageAt: -1, _id: -1 });
conversationSchema.index({ businessId: 1, status: 1, lastMessageAt: -1, _id: -1 });
conversationSchema.index({ businessId: 1, customerId: 1 });
conversationSchema.index({ businessId: 1, assigneeId: 1 });
conversationSchema.index({ businessId: 1, handoffReason: 1 });
// For the sweep that looks for unanswered messages in all businesses.
conversationSchema.index(
  { ai: 1, aiPendingAt: 1 },
  { partialFilterExpression: { aiPendingAt: { $type: 'date' } } },
);

const messageSchema = new Schema(
  {
    businessId,
    conversationId: { ...id('Conversation'), immutable: true },
    customerId: id('Customer'),
    channel: { type: String, enum: CHANNELS, required: true },
    kind: { type: String, enum: ['inbound', 'outbound', 'note', 'event'], required: true },
    text: { type: String, required: true },
    authorName: { type: String, default: null },
    byAgent: { type: Boolean, default: false },
    /** The provider's message ID. It is how repeated deliveries are recognised. */
    externalId: { type: String, default: null },
    idempotencyKey: { type: String, default: null },
    status: { type: String, enum: ['sending', 'sent', 'failed', null], default: null },
    error: { type: String, default: null },
    attemptedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
messageSchema.plugin(tenantScoped);
messageSchema.index({ businessId: 1, conversationId: 1, _id: -1 });
messageSchema.index({ businessId: 1, customerId: 1 });
messageSchema.index(
  { businessId: 1, channel: 1, externalId: 1 },
  { unique: true, partialFilterExpression: { externalId: { $type: 'string' } } },
);
messageSchema.index(
  { businessId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);

export type Conversation = InferSchemaType<typeof conversationSchema> & { _id: Types.ObjectId };
export type Message = InferSchemaType<typeof messageSchema> & { _id: Types.ObjectId };
export const ConversationModel = model('Conversation', conversationSchema);
export const MessageModel = model('Message', messageSchema);
