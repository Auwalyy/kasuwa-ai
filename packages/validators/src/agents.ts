import {
  AGENT_TONES,
  AGENT_TOOL_NAMES,
  AGENT_TYPES,
  APPROVABLE_TOOLS,
  CHANNELS,
} from '@kasuwa/shared-types';
import { z } from 'zod';
import { LANGUAGES, type LanguageCode } from './commerce.js';
import { objectIdSchema, pageQuerySchema } from './common.js';

const languageCodes = Object.keys(LANGUAGES) as [LanguageCode, ...LanguageCode[]];
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time, e.g. 08:00');
const unique = <T>(values: T[]) => [...new Set(values)];

const agentFields = {
  name: z.string().trim().min(2, 'Enter at least 2 characters').max(60),
  instructions: z.string().trim().max(6000),
  languages: z
    .array(z.enum(languageCodes))
    .min(1, 'Choose at least one language')
    .transform(unique),
  tone: z.enum(AGENT_TONES),
  model: z.string().min(1).max(100),
  channels: z.array(z.enum(CHANNELS)).transform(unique),
  hours: z
    .object({
      days: z
        .array(z.number().int().min(0).max(6))
        .min(1, 'Choose at least one day')
        .transform(unique),
      from: time,
      to: time,
    })
    .refine((h) => h.from !== h.to, { path: ['to'], message: 'Must differ from the start' })
    .nullable(),
  tools: z.array(z.enum(AGENT_TOOL_NAMES)).transform(unique),
  approvalTools: z.array(z.enum(APPROVABLE_TOOLS)).transform(unique),
  knowledge: z.array(objectIdSchema).max(100).transform(unique),
};

/** Only the name and type are needed. The server fills in safe defaults for the rest. */
export const createAgentSchema = z.object({
  type: z.enum(AGENT_TYPES),
  name: agentFields.name,
});
export const updateAgentSchema = z
  .object(agentFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update');

export const agentChatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().trim().min(1).max(4000),
      }),
    )
    .min(1)
    .max(20)
    .refine((m) => m.at(-1)?.role === 'user', 'The last message must be yours'),
});
export const agentActionQuerySchema = pageQuerySchema.extend({
  status: z.enum(['pending']).optional(),
  conversationId: objectIdSchema.optional(),
});

export type CreateAgentInput = z.infer<typeof createAgentSchema>;
export type UpdateAgentInput = z.infer<typeof updateAgentSchema>;
export type AgentChatInput = z.infer<typeof agentChatSchema>;
export type AgentActionQuery = z.infer<typeof agentActionQuerySchema>;
