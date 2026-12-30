import type { PaymentMode } from '@kasuwa/shared-types';
import type { Env } from '../../config/env.js';
import { paystack } from '../payments/paystack.js';
import type { PaymentProvider } from '../payments/provider.js';

export interface BillingAccount {
  api: PaymentProvider;
  secretKey: string;
  webhookSecret: string | null;
  mode: PaymentMode;
}

export function createBillingAccount(env: Env, fetcher?: typeof fetch): BillingAccount | null {
  const secretKey = env.BILLING_PAYSTACK_SECRET_KEY;
  if (!secretKey) return null;
  const api = paystack(fetcher);
  const webhookSecret = env.BILLING_PAYSTACK_SIGNING_SECRET ?? null;
  return { api, secretKey, webhookSecret, mode: api.modeOf(secretKey) };
}
