import { BILLING_MONTHS, PLAN_LIMITS, type PlanLimit } from '@kasuwa/shared-types';
import { z } from 'zod';
import { objectIdSchema, pageQuerySchema } from './common.js';

const MAX_AMOUNT = 100_000_000_00;
const months = z.coerce.number().pipe(z.literal(BILLING_MONTHS));
export const billingChoiceSchema = z.object({ planId: objectIdSchema, months });

const limit = z.number().int().min(0).max(100_000_000).nullable();
export const planLimitsSchema = z.object(
  Object.fromEntries(PLAN_LIMITS.map((name) => [name, limit])) as Record<PlanLimit, typeof limit>,
);
export const planSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(40),
  description: z.string().trim().max(200),
  price: z.number().int().min(100_00, 'At least 100').max(MAX_AMOUNT).nullable(),
  limits: planLimitsSchema,
  aiBudgetUsd: z.number().min(0).max(100_000).nullable(),
  visible: z.boolean(),
  position: z.number().int().min(0).max(1_000),
});
export const platformSettingsSchema = z
  .object({
    charging: z.boolean(),
    trialDays: z.number().int().min(0).max(365),
    graceDays: z.number().int().min(0).max(60),
    trialPlanId: objectIdSchema,
    registrationOpen: z.boolean(),
    aiPaused: z.boolean(),
    disabledModels: z.array(z.string().max(100)).max(50),
    contactEmail: z.email('Enter a valid email address').nullable(),
  })
  .partial();
const reason = z.string().trim().min(5, 'Say why, in a few words').max(400);
export const platformReasonSchema = z.object({ reason });
/** Time that was paid outside the app, or is given for free. */
export const grantPeriodSchema = z.object({
  planId: objectIdSchema,
  months: z.number().int().min(1).max(24),
  /** What was received, in kobo. 0 if it is a gift. */
  amount: z.number().int().min(0).max(MAX_AMOUNT),
  idempotencyKey: z.uuid(),
  reason,
});
/** 0 ends the access. */
export const supportAccessSchema = z.object({ hours: z.literal([0, 24, 72]) });
export const extendTrialSchema = z.object({ days: z.number().int().min(1).max(90), reason });
export const resolveInvoiceSchema = z.object({ activate: z.boolean(), reason });
export const platformSearchSchema = pageQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
});
export const platformInvoiceQuerySchema = pageQuerySchema.extend({
  status: z.enum(['paid', 'review']).optional(),
});

export type BillingChoice = z.infer<typeof billingChoiceSchema>;
export type SupportAccessInput = z.infer<typeof supportAccessSchema>;
export type PlanInput = z.infer<typeof planSchema>;
export type PlatformSettingsInput = z.infer<typeof platformSettingsSchema>;
export type GrantPeriodInput = z.infer<typeof grantPeriodSchema>;
export type PlatformSearch = z.infer<typeof platformSearchSchema>;
