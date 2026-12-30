import {
  extendTrialSchema,
  grantPeriodSchema,
  pageQuerySchema,
  planSchema,
  platformInvoiceQuerySchema,
  platformReasonSchema,
  platformSearchSchema,
  platformSettingsSchema,
  resolveInvoiceSchema,
} from '@kasuwa/validators';
import type { AppContext } from '../../context.js';
import type { ApiRouter } from '../../http/route.js';
import * as platform from './platform.service.js';

/** The administration of KASUWA AI itself. `support` may look, only `admin` may change things. */
export function platformRoutes(api: ApiRouter, ctx: AppContext) {
  const business = '/platform/businesses/:businessId' as const;

  api.platform('get', '/platform/overview', 'support', { summary: 'Figures of the platform' }, () =>
    platform.getOverview(),
  );
  api.platform(
    'get',
    '/platform/health',
    'support',
    { summary: 'State of services and jobs' },
    () => platform.getHealth(ctx),
  );
  api.platform(
    'get',
    '/platform/audit',
    'support',
    { summary: 'What the staff did, newest first', query: pageQuerySchema },
    ({ query }) => platform.listAudit(query),
  );

  api.platform(
    'get',
    '/platform/businesses',
    'support',
    { summary: 'List businesses', query: platformSearchSchema },
    ({ query }) => platform.listBusinesses(query),
  );
  api.platform('get', business, 'support', { summary: 'Plan, usage and counts' }, ({ id }) =>
    platform.getBusiness(ctx, id('businessId')),
  );
  api.platform(
    'post',
    `${business}/diagnostics`,
    'support',
    {
      summary: 'See technical details, if the business allowed it. It is recorded.',
      body: platformReasonSchema,
    },
    ({ staff, id, body }) => platform.getDiagnostics(staff, id('businessId'), body.reason),
  );
  for (const [path, isSuspended] of [
    ['suspend', true],
    ['reactivate', false],
  ] as const) {
    api.platform(
      'post',
      `${business}/${path}`,
      'admin',
      { summary: isSuspended ? 'Suspend' : 'Reactivate', body: platformReasonSchema },
      ({ staff, id, body }) =>
        platform.setSuspended(staff, id('businessId'), isSuspended, body.reason),
    );
  }
  api.platform(
    'post',
    `${business}/periods`,
    'admin',
    { summary: 'Give time on a plan', body: grantPeriodSchema, status: 201 },
    ({ staff, id, body }) => platform.grantPeriod(staff, id('businessId'), body),
  );
  api.platform(
    'post',
    `${business}/trial`,
    'admin',
    { summary: 'Extend the free trial', body: extendTrialSchema },
    ({ staff, id, body }) => platform.extendTrial(staff, id('businessId'), body.days, body.reason),
  );

  api.platform(
    'get',
    '/platform/invoices',
    'support',
    { summary: 'List invoices', query: platformInvoiceQuerySchema },
    ({ query }) => platform.listInvoices(query),
  );
  api.platform(
    'post',
    '/platform/invoices/:invoiceId/resolve',
    'admin',
    { summary: 'Decide about money that did not fit', body: resolveInvoiceSchema },
    ({ staff, id, body }) =>
      platform.resolveInvoice(staff, id('invoiceId'), body.activate, body.reason),
  );

  api.platform(
    'get',
    '/platform/users',
    'support',
    { summary: 'List users', query: platformSearchSchema },
    ({ query }) => platform.listUsers(query),
  );
  for (const [path, isDisabled] of [
    ['disable', true],
    ['enable', false],
  ] as const) {
    api.platform(
      'post',
      `/platform/users/:userId/${path}`,
      'admin',
      { summary: isDisabled ? 'Disable and sign out' : 'Enable again', body: platformReasonSchema },
      ({ staff, id, body }) =>
        platform.setUserDisabled(staff, id('userId'), isDisabled, body.reason),
    );
  }

  api.platform('get', '/platform/plans', 'support', { summary: 'List all plans' }, () =>
    platform.listPlans(),
  );
  api.platform(
    'post',
    '/platform/plans',
    'admin',
    { summary: 'Add a plan', body: planSchema, status: 201 },
    ({ staff, body }) => platform.createPlan(staff, body),
  );
  api.platform(
    'patch',
    '/platform/plans/:planId',
    'admin',
    { summary: 'Change a plan', body: planSchema },
    ({ staff, id, body }) => platform.updatePlan(staff, id('planId'), body),
  );
  api.platform(
    'get',
    '/platform/settings',
    'support',
    { summary: 'Settings of the platform' },
    () => platform.getPlatformSettings(),
  );
  api.platform(
    'patch',
    '/platform/settings',
    'admin',
    { summary: 'Change settings of the platform', body: platformSettingsSchema },
    ({ staff, body }) => platform.updateSettings(staff, body),
  );
}
