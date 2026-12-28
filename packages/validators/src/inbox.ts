import { CHANNELS } from '@kasuwa/shared-types';
import { z } from 'zod';
import { objectIdSchema, pageQuerySchema } from './common.js';

const messageText = z.string().trim().min(1, 'Write a message').max(4000);
const tag = z.string().trim().toLowerCase().min(1).max(30);

export const conversationQuerySchema = pageQuerySchema.extend({
  /** Position in a list sorted by latest message: a time and an ID. */
  cursor: z
    .string()
    .regex(/^\d{1,15}_[a-f\d]{24}$/i, 'Invalid cursor')
    .optional(),
  search: z.string().trim().max(100).optional(),
  status: z.enum(['open', 'resolved']).optional(),
  assignee: z.union([z.enum(['me', 'none']), objectIdSchema]).optional(),
  channel: z.enum(CHANNELS).optional(),
  priority: z.enum(['normal', 'high']).optional(),
  tag: tag.optional(),
  unread: z.literal('true').optional(),
  /** Conversations in which an agent asked for a person. */
  handoff: z.literal('true').optional(),
});

export const updateConversationSchema = z
  .object({
    status: z.enum(['open', 'resolved']),
    priority: z.enum(['normal', 'high']),
    assigneeId: objectIdSchema.nullable(),
    tags: z.array(tag).max(20),
    /** Pause the agent, or let it continue. */
    ai: z.enum(['active', 'paused']),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update');

export const sendMessageSchema = z.object({
  /** Chosen once per message, so that a repeated request does not send it twice. */
  idempotencyKey: z.string().min(16).max(100),
  text: messageText,
});
export const conversationNoteSchema = z.object({ text: messageText });
export const simulatedMessageSchema = z.object({
  phone: z.string().min(7).max(30),
  name: z.string().trim().min(1).max(100),
  text: messageText,
});

export type ConversationQuery = z.infer<typeof conversationQuerySchema>;
export type UpdateConversationInput = z.infer<typeof updateConversationSchema>;
export type SendMessageInput = z.infer<typeof sendMessageSchema>;
