import { PAYMENT_PROVIDERS } from '@kasuwa/shared-types';
import { z } from 'zod';
import { emailSchema, emptyToNull } from './common.js';

const KEYS = {
  paystack: {
    pattern: /^(sk|rk)_(test|live)_\w{10,200}$/,
    message: 'Paste the secret key. It starts with sk_ or rk_.',
  },
  flutterwave: {
    pattern: /^FLWSECK(_TEST)?-[\w-]{10,200}$/,
    message: 'Paste the secret key. It starts with FLWSECK.',
  },
};
const signingSecret = z
  .string()
  .trim()
  .regex(/^whsec_\w{10,200}$/, 'It starts with whsec_');

export const paymentProviderSchema = z.enum(PAYMENT_PROVIDERS);
export const connectPaymentSchema = z
  .object({ provider: paymentProviderSchema, secretKey: z.string().trim() })
  .superRefine(({ provider, secretKey }, ctx) => {
    const { pattern, message } = KEYS[provider];
    if (!pattern.test(secretKey)) ctx.addIssue({ code: 'custom', path: ['secretKey'], message });
  });
export const signingSecretSchema = z.object({ signingSecret });
export const createPaymentLinkSchema = z.object({ provider: paymentProviderSchema.optional() });
export const checkoutSchema = z.object({
  email: z.preprocess(emptyToNull, emailSchema.nullable()).optional(),
});

export type ConnectPaymentInput = z.infer<typeof connectPaymentSchema>;
export type CreatePaymentLinkInput = z.infer<typeof createPaymentLinkSchema>;
