import {
  AUTOMATION_RUN_STATUSES,
  AUTOMATION_TRIGGERS,
  AUTOMATION_TRIGGER_NAMES,
  CHANNELS,
  TEAM_ACTIONS,
  variablesFor,
  type AutomationAction,
} from '@kasuwa/shared-types';
import { z } from 'zod';
import { LEAD_STATUSES } from './commerce.js';
import { objectIdSchema, pageQuerySchema } from './common.js';

const HOUR = 60;
const MAX_DELAY = 30 * 24 * HOUR;
/** Shorter times would interrupt a normal conversation. */
const MIN_WAIT = 15;

const text = (max: number) => z.string().trim().min(2, 'Enter a text').max(max);
/** As customer tags are stored. */
const tag = z.string().trim().toLowerCase().min(1, 'Enter a tag').max(30);
const is = z.enum(['is', 'is_not']);

const conditionSchema = z.discriminatedUnion('field', [
  z.object({ field: z.literal('channel'), op: is, value: z.enum(CHANNELS) }),
  z.object({ field: z.literal('leadStatus'), op: is, value: z.enum(LEAD_STATUSES) }),
  z.object({ field: z.literal('tag'), op: is, value: tag }),
  z.object({
    field: z.literal('orderTotal'),
    op: z.enum(['at_least', 'below']),
    value: z.number().int().min(1).max(100_000_000_000),
  }),
]);

const actionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('send_message'),
    text: text(1000),
    template: z
      .object({
        name: z.string().min(1).max(512),
        language: z.string().min(1).max(20),
        values: z.record(z.string().max(100), z.string().trim().min(1).max(500)),
      })
      .nullable(),
  }),
  z.object({ type: z.literal('trigger_agent'), instructions: text(500) }),
  z.object({ type: z.literal('assign'), userId: objectIdSchema }),
  z.object({ type: z.literal('add_tag'), tag }),
  z.object({ type: z.literal('set_lead_status'), leadStatus: z.enum(LEAD_STATUSES) }),
  z.object({
    type: z.literal('create_task'),
    title: text(200),
    dueInHours: z
      .number()
      .int()
      .min(1)
      .max(90 * 24)
      .nullable(),
    userId: objectIdSchema.nullable(),
  }),
  z.object({
    type: z.literal('schedule_follow_up'),
    note: text(300),
    inHours: z
      .number()
      .int()
      .min(1)
      .max(90 * 24),
  }),
  z.object({
    type: z.literal('notify'),
    text: text(300),
    to: z.union([z.enum(['managers', 'team']), objectIdSchema]),
  }),
]);

const textsOf = (action: AutomationAction): string[] => {
  switch (action.type) {
    case 'send_message':
      return [action.text, ...Object.values(action.template?.values ?? {})];
    case 'trigger_agent':
      return [action.instructions];
    case 'create_task':
      return [action.title];
    case 'schedule_follow_up':
      return [action.note];
    case 'notify':
      return [action.text];
    default:
      return [];
  }
};

export const automationSchema = z
  .object({
    name: z.string().trim().min(2, 'Enter at least 2 characters').max(80),
    trigger: z.enum(AUTOMATION_TRIGGER_NAMES),
    delayMinutes: z.number().int().min(0).max(MAX_DELAY, 'Wait 30 days at most'),
    conditions: z.array(conditionSchema).max(5),
    actions: z.array(actionSchema).min(1, 'Add at least one action').max(5),
  })
  .superRefine(({ trigger, delayMinutes, conditions, actions }, check) => {
    const { subject, waits } = AUTOMATION_TRIGGERS[trigger];
    const problem = (path: (string | number)[], message: string) =>
      check.addIssue({ code: 'custom', path, message });
    if (waits && delayMinutes < MIN_WAIT) {
      problem(['delayMinutes'], `Wait at least ${MIN_WAIT} minutes`);
    }
    conditions.forEach(({ field }, i) => {
      if (subject === 'product' || (field === 'orderTotal' && subject !== 'order')) {
        problem(['conditions', i], 'This condition does not fit the trigger');
      }
    });
    const known = variablesFor(trigger) as string[];
    actions.forEach((action, i) => {
      if (subject === 'product' && !TEAM_ACTIONS.includes(action.type)) {
        problem(['actions', i], 'This action needs a customer');
      }
      for (const value of textsOf(action)) {
        for (const [, name = ''] of value.matchAll(/\{\{(.*?)\}\}/g)) {
          if (!known.includes(name.trim())) {
            problem(['actions', i], `{{${name.trim()}}} is not available for this trigger`);
          }
        }
      }
    });
  });

export const automationRunQuerySchema = pageQuerySchema.extend({
  status: z.enum(AUTOMATION_RUN_STATUSES).optional(),
});
export const createTaskSchema = z.object({
  title: text(200),
  dueAt: z.iso.datetime().nullable().default(null),
  assigneeId: objectIdSchema.nullable().default(null),
});
export const taskQuerySchema = pageQuerySchema.extend({
  status: z.enum(['open', 'done']).default('open'),
  mine: z.enum(['true']).optional(),
});

export type AutomationInput = z.infer<typeof automationSchema>;
export type AutomationRunQuery = z.infer<typeof automationRunQuerySchema>;
export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type TaskQuery = z.infer<typeof taskQuerySchema>;
