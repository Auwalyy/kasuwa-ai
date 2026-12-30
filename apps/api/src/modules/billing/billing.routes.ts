import { billingChoiceSchema } from '@kasuwa/validators';
import type { AppContext } from '../../context.js';
import type { ApiRouter } from '../../http/route.js';
import * as billing from './billing.service.js';

export function billingRoutes(api: ApiRouter, ctx: AppContext) {
  const base = '/businesses/:businessId/billing';
  api.public_('get', '/public/site', { summary: 'Plans and facts for the website' }, () =>
    billing.getPublicSite(),
  );
  api.tenant(
    'get',
    base,
    'billing:manage',
    { summary: 'Plan, usage and invoices of the business' },
    ({ tenant }) => billing.getBilling(ctx, tenant),
  );
  api.tenant(
    'get',
    `${base}/quote`,
    'billing:manage',
    { summary: 'What a plan costs now, and when it starts', query: billingChoiceSchema },
    ({ tenant, query }) => billing.getQuote(tenant, query),
  );
  api.tenant(
    'post',
    `${base}/checkout`,
    'billing:manage',
    { summary: 'Open the payment page for a plan', body: billingChoiceSchema },
    ({ tenant, auth, body }) => billing.startCheckout(ctx, tenant, auth.user, body),
  );
  api.tenant(
    'post',
    `${base}/invoices/:invoiceId/check`,
    'billing:manage',
    { summary: 'Ask the payment provider about an invoice' },
    ({ tenant, id }) => billing.checkInvoice(ctx, tenant, id('invoiceId')),
  );
  api.tenant(
    'post',
    `${base}/cancel`,
    'billing:manage',
    { summary: 'Do not continue after the paid time' },
    ({ tenant, auth }) => billing.setCancelled(tenant, auth.user, true),
  );
  api.tenant(
    'post',
    `${base}/resume`,
    'billing:manage',
    { summary: 'Take back the cancellation' },
    ({ tenant, auth }) => billing.setCancelled(tenant, auth.user, false),
  );
}
