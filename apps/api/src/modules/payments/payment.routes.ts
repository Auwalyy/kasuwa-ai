import {
  checkoutSchema,
  connectPaymentSchema,
  createPaymentLinkSchema,
  orderReasonSchema,
  pageQuerySchema,
  paymentProviderSchema,
  signingSecretSchema,
} from '@kasuwa/validators';
import type { Request } from 'express';
import type { AppContext } from '../../context.js';
import type { ApiRouter } from '../../http/route.js';
import { sharedLimiter } from '../../middleware/rate-limit.js';
import { notFound } from '../../utils/errors.js';
import * as accounts from './account.service.js';
import * as checkout from './checkout.service.js';

const tokenOf = (req: Request) => {
  const { token } = req.params;
  return typeof token === 'string' ? token : '';
};
const providerOf = (req: Request) => {
  const provider = paymentProviderSchema.safeParse(req.params.provider);
  if (!provider.success) throw notFound();
  return provider.data;
};

export function paymentRoutes(api: ApiRouter, ctx: AppContext) {
  const business = '/businesses/:businessId' as const;
  const account = `${business}/payment-accounts` as const;
  const order = `${business}/orders/:orderId` as const;
  const setup = sharedLimiter({ name: 'payment-setup', windowMinutes: 15, limit: 20 });

  api.tenant(
    'get',
    account,
    'payments:connect',
    { summary: 'List the connected payment accounts' },
    ({ tenant }) => accounts.listAccounts(ctx, tenant),
  );
  api.tenant(
    'post',
    account,
    'payments:connect',
    {
      summary: 'Check a secret key with the provider and connect, or replace the key',
      body: connectPaymentSchema,
      before: [setup],
    },
    ({ auth, tenant, body }) => accounts.connectAccount(ctx, tenant, auth.user, body),
  );
  api.tenant(
    'post',
    `${account}/paystack/signing-secret`,
    'payments:connect',
    { summary: 'Store the webhook signing secret of Paystack', body: signingSecretSchema },
    ({ auth, tenant, body }) =>
      accounts.setSigningSecret(ctx, tenant, auth.user, body.signingSecret),
  );
  api.tenant(
    'delete',
    `${account}/:provider`,
    'payments:connect',
    { summary: 'Disconnect and delete the key' },
    ({ req, auth, tenant }) => accounts.disconnectAccount(tenant, auth.user, providerOf(req)),
  );

  api.tenant(
    'get',
    `${order}/payments`,
    'orders:read',
    { summary: 'Get the payment link and payment problems of an order' },
    ({ tenant, id }) => checkout.getOrderPayments(ctx, tenant, id('orderId')),
  );
  api.tenant(
    'post',
    `${order}/payment-link`,
    'orders:write',
    {
      summary: 'Get or create the payment link of an unpaid order',
      body: createPaymentLinkSchema,
    },
    async ({ auth, tenant, id, body }) => {
      await checkout.createLink(ctx, tenant, auth.user, id('orderId'), body);
      return checkout.getOrderPayments(ctx, tenant, id('orderId'));
    },
  );
  api.tenant(
    'post',
    `${order}/check-payment`,
    'orders:write',
    { summary: 'Ask the provider about unfinished payments of an order' },
    ({ tenant, id }) => checkout.checkOrder(ctx, tenant, id('orderId')),
  );
  api.tenant(
    'get',
    `${business}/payments`,
    'orders:read',
    { summary: 'List payments that settled orders, newest first', query: pageQuerySchema },
    ({ tenant, query }) => checkout.listPayments(tenant, query),
  );
  api.tenant(
    'get',
    `${business}/payment-problems`,
    'orders:read',
    { summary: 'List money that needs a decision, such as second payments' },
    ({ tenant }) => checkout.listProblems(tenant),
  );
  api.tenant(
    'post',
    `${business}/payment-problems/:problemId/resolve`,
    'payments:record',
    { summary: 'Record how a payment problem was solved', body: orderReasonSchema },
    ({ auth, tenant, id, body }) =>
      checkout.resolveProblem(tenant, auth.user, id('problemId'), body.reason),
  );

  // For customers. They have no account: the token in the address is the permission.
  const page = '/pay/:token';
  const perLink = (name: string, limit: number) =>
    sharedLimiter({ name, windowMinutes: 15, limit, key: tokenOf });
  api.public_('get', page, { summary: 'What a payment link is for' }, ({ req }) =>
    checkout.getPayPage(ctx, tokenOf(req)),
  );
  api.public_(
    'post',
    `${page}/check`,
    { summary: 'Ask the provider whether it was paid', before: [perLink('pay-check', 60)] },
    ({ req }) => checkout.checkPayPage(ctx, tokenOf(req)),
  );
  api.public_(
    'post',
    `${page}/checkout`,
    {
      summary: 'Open the payment page of the provider',
      body: checkoutSchema,
      before: [perLink('pay-checkout', 20)],
    },
    ({ req, body }) => checkout.startCheckout(ctx, tokenOf(req), body.email ?? null),
  );
}
