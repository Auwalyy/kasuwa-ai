import { z } from 'zod';
import { safeEqual } from '../../utils/crypto.js';
import { PaymentError, checkoutUrl, read, request, type PaymentProvider } from './provider.js';

const BASE_URL = 'https://api.flutterwave.com/v3';

const isSuccess = (content: unknown) =>
  z.object({ status: z.literal('success') }).safeParse(content).success;
const createdSchema = z.object({ data: z.object({ link: z.string() }) });
const chargeSchema = z.object({
  data: z.object({
    status: z.string(),
    tx_ref: z.string(),
    amount: z.number(),
    currency: z.string(),
  }),
});
const eventSchema = z.object({
  data: z.object({
    tx_ref: z.string(),
    id: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]).nullish(),
  }),
});

export function flutterwave(fetcher: typeof fetch = fetch): PaymentProvider {
  return {
    modeOf: (key) => (key.startsWith('FLWSECK_TEST') ? 'test' : 'live'),

    async createCheckout(key, r) {
      const { status, content } = await request(fetcher, `${BASE_URL}/payments`, key, {
        tx_ref: r.reference,
        // Flutterwave counts in naira, not in kobo.
        amount: r.amount / 100,
        currency: r.currency,
        redirect_url: r.returnUrl,
        customer: { email: r.email },
        customizations: { title: r.businessName, description: `Order #${r.orderNumber}` },
      });
      if (!isSuccess(content)) throw new PaymentError('refused', `status ${status}`);
      return checkoutUrl(read(createdSchema, content).data.link);
    },

    async find(key, reference, id) {
      // The ID finds the exact payment, also if the customer needed several attempts.
      const path = id
        ? `/transactions/${encodeURIComponent(id)}/verify`
        : `/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`;
      const { status, content } = await request(fetcher, `${BASE_URL}${path}`, key);
      if (!isSuccess(content)) {
        if (status === 400 || status === 404) return null;
        throw new PaymentError('refused', `status ${status}`);
      }
      const { data } = read(chargeSchema, content);
      const states = { successful: 'paid', failed: 'failed' } as const;
      return {
        state: states[data.status as keyof typeof states] ?? 'open',
        reference: data.tx_ref,
        amount: Math.round(data.amount * 100),
        currency: data.currency,
        mode: null,
      };
    },

    // Flutterwave does not sign requests. It repeats the secret that was entered there.
    isAuthentic: ({ headers, webhookSecret }) =>
      webhookSecret !== null &&
      typeof headers['verif-hash'] === 'string' &&
      safeEqual(headers['verif-hash'], webhookSecret),

    subjectOf(content) {
      const data = eventSchema.safeParse(content).data?.data;
      return data ? { reference: data.tx_ref, id: data.id?.toString() ?? null } : null;
    },
  };
}
