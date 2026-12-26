import { BUSINESS_ROLES } from '@kasuwa/shared-types';
import { z } from 'zod';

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
  NG: { name: 'Nigeria', currency: 'NGN', timezone: 'Africa/Lagos' },
  GH: { name: 'Ghana', currency: 'GHS', timezone: 'Africa/Accra' },
  KE: { name: 'Kenya', currency: 'KES', timezone: 'Africa/Nairobi' },
  ZA: { name: 'South Africa', currency: 'ZAR', timezone: 'Africa/Johannesburg' },
} as const;
export type CountryCode = keyof typeof COUNTRIES;
const countryCodes = Object.keys(COUNTRIES) as [CountryCode, ...CountryCode[]];

export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email('Enter a valid email address'));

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
export const loginSchema = z.object({ email: emailSchema, password: existingPassword });
export const emailOnlySchema = z.object({ email: emailSchema });
export const verifyEmailSchema = z.object({ token: tokenSchema, password: existingPassword });
export const resetPasswordSchema = z.object({ token: tokenSchema, password: passwordSchema });
export const updateProfileSchema = z.object({ name: nameSchema });
export const changePasswordSchema = z.object({
  currentPassword: existingPassword,
  newPassword: passwordSchema,
});

const emptyToNull = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? null : value;
const optionalText = (max: number) =>
  z.preprocess(emptyToNull, z.string().trim().max(max).nullable()).optional();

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

export const pageQuerySchema = z.object({
  cursor: objectIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type CreateBusinessInput = z.infer<typeof createBusinessSchema>;
export type UpdateBusinessInput = z.infer<typeof updateBusinessSchema>;
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
export type PageQuery = z.infer<typeof pageQuerySchema>;
