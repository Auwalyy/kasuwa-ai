import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { safeEqual } from '../../utils/crypto.js';
import { PaymentError, checkoutUrl, read, request, type PaymentProvider } from './provider.js';

const BASE_URL = 'https://api.paystack.co';
/** Paystack's own plugin allows the same difference between the clocks. */
const TOLERANCE_SECONDS = 300;

const answerSchema = z.object({ status: z.boolean(), message: z.string().optional() });
const createdSchema = z.object({ data: z.object({ authorization_url: z.string() }) });
const chargeSchema = z.object({
  data: z.object({
    status: z.string(),
    reference: z.string(),
    amount: z.number().int(),
    currency: z.string(),
    domain: z.enum(['test', 'live']),
  }),
});
const eventSchema = z.object({
  data: z.object({
    reference: z.string().nullish(),
    /** In events about refunds. */
    transaction_reference: z.string().nullish(),
  }),
});

const hmac = (key: string, ...parts: (string | Buffer)[]) => {
  const hash = createHmac('sha512', key);
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
};
const header = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '');

/** `t=<seconds>,v1=<key id>:<hex>`, with several `v1` while a secret is being replaced. */
function matchesSigningSecret(signature: string, body: Buffer, secret: string) {
  const parts = signature.split(',').map((part) => part.trim());
  const time = parts.find((p) => p.startsWith('t='))?.slice(2) ?? '';
  if (!/^\d{1,12}$/.test(time)) return false;
  if (Math.abs(Date.now() / 1000 - Number(time)) > TOLERANCE_SECONDS) return false;
  const expected = hmac(secret, `${time}.`, body);
  return parts
    .filter((p) => p.startsWith('v1='))
    .some((p) => safeEqual(p.slice(p.lastIndexOf(':') + 1).replace(/^v1=/, ''), expected));
}

export function paystack(fetcher: typeof fetch = fetch): PaymentProvider {
  async function call(path: string, key: string, body?: object) {
    const { status, content } = await request(fetcher, `${BASE_URL}${path}`, key, body);
    const answer = answerSchema.safeParse(content).data;
    // Documented with status 401 in one place and 400 in another.
    if (!answer?.status && /invalid key/i.test(answer?.message ?? '')) {
      throw new PaymentError('access', 'invalid key');
    }
    return { status, content, ok: status < 300 && answer?.status === true };
  }

  return {
    modeOf: (key) => (/^[a-z]+_live_/.test(key) ? 'live' : 'test'),

    async createCheckout(key, { reference, amount, currency, email, orderNumber, returnUrl }) {
      const { ok, status, content } = await call('/transaction/initialize', key, {
        reference,
        amount,
        currency,
        email,
        callback_url: returnUrl,
        ...(orderNumber !== undefined && { metadata: { order_number: orderNumber } }),
      });
      if (!ok) throw new PaymentError('refused', `status ${status}`);
      return checkoutUrl(read(createdSchema, content).data.authorization_url);
    },

    async find(key, reference) {
      const { ok, status, content } = await call(
        `/transaction/verify/${encodeURIComponent(reference)}`,
        key,
      );
      if (!ok) {
        if (status === 400 || status === 404) return null;
        throw new PaymentError('refused', `status ${status}`);
      }
      const { data } = read(chargeSchema, content);
      const states = { success: 'paid', failed: 'failed', reversed: 'reversed' } as const;
      return {
        state: states[data.status as keyof typeof states] ?? 'open',
        reference: data.reference,
        amount: data.amount,
        currency: data.currency,
        mode: data.domain,
      };
    },

    isAuthentic({ headers, body, secretKey, webhookSecret }) {
      // With a signing secret, the older signature no longer counts, so a leaked key is not enough.
      if (webhookSecret) {
        return matchesSigningSecret(header(headers['paystack-signature']), body, webhookSecret);
      }
      // Paystack never signs with a restricted key.
      return (
        secretKey.startsWith('sk_') &&
        safeEqual(header(headers['x-paystack-signature']), hmac(secretKey, body))
      );
    },

    subjectOf(content) {
      const data = eventSchema.safeParse(content).data?.data;
      const reference = data?.transaction_reference ?? data?.reference;
      return reference ? { reference, id: null } : null;
    },
  };
}
