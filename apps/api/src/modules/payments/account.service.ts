import {
  PAYMENT_PROVIDER_LABELS,
  type PaymentAccountDto,
  type PaymentProviderName,
} from '@kasuwa/shared-types';
import type { ConnectPaymentInput } from '@kasuwa/validators';
import type { AppContext } from '../../context.js';
import { withTransaction } from '../../database/connection.js';
import type { TenantContext } from '../../middleware/request-types.js';
import { generateToken } from '../../utils/crypto.js';
import { AppError, notFound } from '../../utils/errors.js';
import { recordAudit, type AuditAction } from '../audit/audit.service.js';
import type { UserDocument } from '../users/user.model.js';
import { PaymentAccountModel, type PaymentAccount } from './payment.model.js';
import { openSecret, requirePayments, sealSecret, type Payments } from './payments.js';
import { PaymentError } from './provider.js';

const toDto = (
  { env }: AppContext,
  payments: Payments,
  account: PaymentAccount,
): PaymentAccountDto => {
  const { provider, mode, webhookSecret } = account;
  return {
    provider,
    mode,
    error: account.error ?? null,
    webhookUrl: `${env.WEB_ORIGIN}/api/v1/webhooks/payments/${account._id.toString()}`,
    secretHash: provider === 'flutterwave' ? openSecret(payments, account, 'webhookSecret') : null,
    hasSigningSecret: provider === 'paystack' && Boolean(webhookSecret),
    webhookReady:
      Boolean(webhookSecret) ||
      (openSecret(payments, account, 'secretKey')?.startsWith('sk_') ?? false),
    lastWebhookAt: account.lastWebhookAt?.toISOString() ?? null,
  };
};

export async function listAccounts(
  ctx: AppContext,
  { businessId }: TenantContext,
): Promise<PaymentAccountDto[]> {
  const payments = requirePayments(ctx);
  const accounts = await PaymentAccountModel.find({ businessId }).sort({ _id: 1 }).lean();
  return accounts.map((account) => toDto(ctx, payments, account));
}

const change = (
  { businessId }: TenantContext,
  actor: UserDocument,
  action: AuditAction,
  provider: PaymentProviderName,
  update: (
    session: Parameters<typeof recordAudit>[0],
  ) => Promise<PaymentAccount | null | undefined>,
) =>
  withTransaction(async (session) => {
    const account = await update(session);
    if (!account) throw notFound('Payment account');
    await recordAudit(session, {
      businessId,
      actor,
      action,
      targetType: 'payment_account',
      targetId: account._id,
      metadata: { provider, mode: account.mode },
    });
    return account;
  });

/** Checks the key with the provider and stores it. Connecting again replaces it. */
export async function connectAccount(
  ctx: AppContext,
  tenant: TenantContext,
  actor: UserDocument,
  { provider, secretKey }: ConnectPaymentInput,
): Promise<PaymentAccountDto> {
  const payments = requirePayments(ctx);
  const { businessId } = tenant;
  const api = payments.providers[provider];
  try {
    // Asks for a payment that does not exist. This moves nothing, and needs a key that works.
    await api.find(secretKey, 'kasuwa-key-check');
  } catch (err) {
    if (!(err instanceof PaymentError)) throw err;
    const name = PAYMENT_PROVIDER_LABELS[provider];
    const message =
      err.kind === 'unreachable'
        ? `${name} could not be reached. Try again.`
        : `${name} did not accept this key`;
    throw new AppError(400, 'VALIDATION_ERROR', message, [{ path: 'secretKey', message }]);
  }
  const owner = { businessId, provider };
  const account = await change(tenant, actor, 'payment_account.connected', provider, (session) =>
    PaymentAccountModel.findOneAndUpdate(
      owner,
      {
        $set: {
          mode: api.modeOf(secretKey),
          secretKey: sealSecret(payments, owner, 'secretKey', secretKey),
          error: null,
          // Test and live mode, and other accounts, have their own signing secret.
          ...(provider === 'paystack' && { webhookSecret: null }),
        },
        ...(provider === 'flutterwave' && {
          $setOnInsert: {
            webhookSecret: sealSecret(payments, owner, 'webhookSecret', generateToken()),
          },
        }),
      },
      { session, upsert: true, returnDocument: 'after' },
    ).lean(),
  );
  return toDto(ctx, payments, account);
}

export async function setSigningSecret(
  ctx: AppContext,
  tenant: TenantContext,
  actor: UserDocument,
  signingSecret: string,
): Promise<PaymentAccountDto> {
  const payments = requirePayments(ctx);
  const owner = { businessId: tenant.businessId, provider: 'paystack' as const };
  const account = await change(tenant, actor, 'payment_account.updated', 'paystack', (session) =>
    PaymentAccountModel.findOneAndUpdate(
      owner,
      { webhookSecret: sealSecret(payments, owner, 'webhookSecret', signingSecret) },
      { session, returnDocument: 'after' },
    ).lean(),
  );
  return toDto(ctx, payments, account);
}

export async function disconnectAccount(
  tenant: TenantContext,
  actor: UserDocument,
  provider: PaymentProviderName,
): Promise<void> {
  const { businessId } = tenant;
  await change(tenant, actor, 'payment_account.disconnected', provider, (session) =>
    PaymentAccountModel.findOneAndDelete({ businessId, provider }, { session }).lean(),
  );
}
