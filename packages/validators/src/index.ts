import { BUSINESS_ROLES } from '@kasuwa/shared-types';
import { z } from 'zod';
import { emailSchema, emptyToNull, optionalText } from './common.js';

export * from './agents.js';
export * from './knowledge.js';
export * from './whatsapp.js';
export * from './payments.js';
export * from './follow-ups.js';
export * from './automations.js';
export * from './commerce.js';
export * from './inbox.js';
export { emailSchema, objectIdSchema, pageQuerySchema, type PageQuery } from './common.js';

export const INDUSTRIES = [
  'online_retail',
  'fashion',
  'beauty',
  'electronics',
  'distribution',
  'other',
] as const;
export const INDUSTRY_LABELS: Record<(typeof INDUSTRIES)[number], string> = {
  online_retail: 'Online retail',
  fashion: 'Fashion',
  beauty: 'Beauty and cosmetics',
  electronics: 'Electronics',
  distribution: 'Product distribution',
  other: 'Other',
};

/** Launch markets. Currency and timezone defaults are derived from the country on the server. */
export const COUNTRIES = {
  NG: { name: 'Nigeria', currency: 'NGN', timezone: 'Africa/Lagos', dialCode: '234' },
  GH: { name: 'Ghana', currency: 'GHS', timezone: 'Africa/Accra', dialCode: '233' },
  KE: { name: 'Kenya', currency: 'KES', timezone: 'Africa/Nairobi', dialCode: '254' },
  ZA: { name: 'South Africa', currency: 'ZAR', timezone: 'Africa/Johannesburg', dialCode: '27' },
} as const;
export type CountryCode = keyof typeof COUNTRIES;
const countryCodes = Object.keys(COUNTRIES) as [CountryCode, ...CountryCode[]];

export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128, 'Use at most 128 characters');

const nameSchema = z.string().trim().min(2, 'Enter at least 2 characters').max(100);
const tokenSchema = z.string().min(20, 'Invalid link').max(200);
const existingPassword = z.string().min(1, 'Enter your password').max(128);

export const registerSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});
/** Six digits of an authenticator app, or a recovery code. */
const codeSchema = z.string().trim().min(6, 'Enter the code').max(40);
export const loginSchema = z.object({
  email: emailSchema,
  password: existingPassword,
  /** Asked for only after the password was right. */
  code: codeSchema.optional(),
});
/** Reports look back 6 months at most, so less would change them. */
export const MESSAGE_MONTHS = [6, 12, 24, 36] as const;
export const retentionSchema = z.object({ months: z.literal(MESSAGE_MONTHS).nullable() });
export const passwordOnlySchema = z.object({ password: existingPassword });
export const enableTwoFactorSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{3} ?\d{3}$/, 'Enter the 6 digits from the app')
    .transform((c) => c.replace(' ', '')),
});
export const disableTwoFactorSchema = z.object({ password: existingPassword, code: codeSchema });
export const emailOnlySchema = z.object({ email: emailSchema });
export const verifyEmailSchema = z.object({ token: tokenSchema, password: existingPassword });
export const resetPasswordSchema = z.object({ token: tokenSchema, password: passwordSchema });
export const updateProfileSchema = z.object({ name: nameSchema });
export const changePasswordSchema = z.object({
  currentPassword: existingPassword,
  newPassword: passwordSchema,
});

const businessFields = {
  name: nameSchema,
  industry: z.enum(INDUSTRIES),
  country: z.enum(countryCodes),
  city: optionalText(100),
  phone: z
    .preprocess(
      emptyToNull,
      z
        .string()
        .trim()
        .regex(/^\+?[\d\s()-]{7,20}$/, 'Enter a valid phone number')
        .nullable(),
    )
    .optional(),
  website: z
    .preprocess(
      emptyToNull,
      z
        .url({ protocol: /^https?$/, message: 'Enter a full URL, e.g. https://example.com' })
        .max(300)
        .nullable(),
    )
    .optional(),
  description: optionalText(1000),
};

export const createBusinessSchema = z.object(businessFields);
export const updateBusinessSchema = z
  .object(businessFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update');

export const roleSchema = z.enum(BUSINESS_ROLES);
export const createInvitationSchema = z.object({ email: emailSchema, role: roleSchema });
export const updateMemberRoleSchema = z.object({ role: roleSchema });
export const tokenBodySchema = z.object({ token: tokenSchema });

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type CreateBusinessInput = z.infer<typeof createBusinessSchema>;
export type UpdateBusinessInput = z.infer<typeof updateBusinessSchema>;
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
export * from './reports.js';
export * from './billing.js';
