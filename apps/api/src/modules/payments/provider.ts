import type { PaymentMode } from '@kasuwa/shared-types';
import type { IncomingHttpHeaders } from 'node:http';
import type { ZodType } from 'zod';

const TIMEOUT = 10_000;

/** What the provider itself says about one payment. */
export interface Charge {
  /** `open` covers everything that may still be paid, such as an abandoned page. */
  state: 'paid' | 'open' | 'failed' | 'reversed';
  reference: string;
  /** Received, in the minor unit. */
  amount: number;
  currency: string;
  /** Null if the provider does not say. */
  mode: PaymentMode | null;
}

export interface CheckoutRequest {
  reference: string;
  amount: number;
  currency: string;
  email: string;
  businessName: string;
  orderNumber?: number;
  /** Where the provider sends the customer afterwards. Arriving there proves nothing. */
  returnUrl: string;
}

export interface WebhookProof {
  headers: IncomingHttpHeaders;
  /** Exactly as received. */
  body: Buffer;
  secretKey: string;
  webhookSecret: string | null;
}

/** One company that takes payments. Further providers only need another implementation. */
export interface PaymentProvider {
  modeOf(secretKey: string): PaymentMode;
  /** Returns the address of the page where the customer pays. */
  createCheckout(secretKey: string, request: CheckoutRequest): Promise<string>;
  /** Null if the provider does not know the reference. `id` is its own ID, if known. */
  find(secretKey: string, reference: string, id?: string | null): Promise<Charge | null>;
  isAuthentic(proof: WebhookProof): boolean;
  /** Which payment a webhook is about. Nothing else in a webhook is used. */
  subjectOf(content: unknown): { reference: string; id: string | null } | null;
}

/** `access`: the key does not work. `unreachable`: nobody knows whether the request arrived. */
export class PaymentError extends Error {
  constructor(
    readonly kind: 'access' | 'refused' | 'unreachable',
    detail: string,
    options?: ErrorOptions,
  ) {
    super(`Payment provider: ${detail}`, options);
    this.name = 'PaymentError';
  }
}

/** Errors never contain the key, or what the provider wrote about the customer. */
export async function request(
  fetcher: typeof fetch,
  url: string,
  secretKey: string,
  body?: object,
): Promise<{ status: number; content: unknown }> {
  let response: Response;
  let content: unknown;
  try {
    response = await fetcher(url, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        ...(body && { 'Content-Type': 'application/json' }),
      },
      ...(body && { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT),
    });
    content = await response.json();
  } catch (err) {
    throw new PaymentError('unreachable', 'no usable answer', { cause: err });
  }
  const { status } = response;
  if (status === 401 || status === 403) throw new PaymentError('access', `status ${status}`);
  if (status === 429 || status >= 500) throw new PaymentError('unreachable', `status ${status}`);
  return { status, content };
}

/** The customer is sent there, so it must be a normal, encrypted web address. */
export function checkoutUrl(value: string): string {
  if (!URL.canParse(value) || new URL(value).protocol !== 'https:') {
    throw new PaymentError('refused', 'unexpected address of the payment page');
  }
  return value;
}

/** An answer that cannot be understood says as little as none. */
export function read<T>(schema: ZodType<T>, content: unknown): T {
  const result = schema.safeParse(content);
  if (!result.success) throw new PaymentError('unreachable', 'unexpected answer');
  return result.data;
}
