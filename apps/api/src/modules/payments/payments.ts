import type { PaymentProviderName } from '@kasuwa/shared-types';
import type { Types } from 'mongoose';
import type { Env } from '../../config/env.js';
import type { AppContext } from '../../context.js';
import { AppError } from '../../utils/errors.js';
import { SecretBox } from '../../utils/secret-box.js';
import { flutterwave } from './flutterwave.js';
import { PaymentAccountModel, type PaymentAccount } from './payment.model.js';
import { paystack } from './paystack.js';
import type { PaymentProvider } from './provider.js';

/** What payments need on this server. Null without an encryption key. */
export interface Payments {
  providers: Record<PaymentProviderName, PaymentProvider>;
  secrets: SecretBox;
}
export const createPayments = (env: Env, fetcher?: typeof fetch): Payments | null =>
  env.ENCRYPTION_KEY
    ? {
        providers: { paystack: paystack(fetcher), flutterwave: flutterwave(fetcher) },
        secrets: new SecretBox(env.ENCRYPTION_KEY),
      }
    : null;

type Secret = 'secretKey' | 'webhookSecret';
type Owner = Pick<PaymentAccount, 'businessId' | 'provider'>;
const context = ({ businessId, provider }: Owner, field: Secret) =>
  `payments:${businessId.toString()}:${provider}:${field}`;

export const sealSecret = ({ secrets }: Payments, owner: Owner, field: Secret, value: string) =>
  secrets.seal(value, context(owner, field));
export const openSecret = ({ secrets }: Payments, account: PaymentAccount, field: Secret) => {
  const sealed = account[field];
  return sealed ? secrets.open(sealed, context(account, field)) : null;
};

export function requirePayments({ payments }: AppContext): Payments {
  if (!payments) {
    throw new AppError(503, 'CHANNEL_UNAVAILABLE', 'Online payments are not set up on this server');
  }
  return payments;
}

/** The account, its key and its provider. Null if the business has not connected this provider. */
export async function openAccount(
  { payments }: AppContext,
  businessId: Types.ObjectId,
  provider: PaymentProviderName,
) {
  const account = await PaymentAccountModel.findOne({ businessId, provider }).lean();
  const secretKey = account && payments && openSecret(payments, account, 'secretKey');
  return account && payments && secretKey
    ? { account, secretKey, api: payments.providers[provider] }
    : null;
}
