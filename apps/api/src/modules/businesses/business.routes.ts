import {
  createBusinessSchema,
  pageQuerySchema,
  supportAccessSchema,
  updateBusinessSchema,
} from '@kasuwa/validators';
import type { ApiRouter } from '../../http/route.js';
import { listAuditLogs } from '../audit/audit.service.js';
import * as businesses from './business.service.js';

export function businessRoutes(api: ApiRouter) {
  api.user(
    'post',
    '/businesses',
    { summary: 'Create a business owned by the caller', body: createBusinessSchema, status: 201 },
    ({ auth, body }) => businesses.createBusiness(auth.user, body),
  );

  api.tenant(
    'get',
    '/businesses/:businessId',
    'business:read',
    { summary: 'Get a business' },
    ({ tenant }) => businesses.getBusiness(tenant.businessId),
  );

  api.tenant(
    'patch',
    '/businesses/:businessId',
    'business:update',
    { summary: 'Update business details', body: updateBusinessSchema },
    ({ auth, tenant, body }) => businesses.updateBusiness(tenant.businessId, auth.user, body),
  );

  api.tenant(
    'post',
    '/businesses/:businessId/complete-onboarding',
    'business:update',
    { summary: 'Mark onboarding as complete' },
    ({ auth, tenant }) => businesses.completeOnboarding(tenant.businessId, auth.user),
  );

  api.tenant(
    'post',
    '/businesses/:businessId/support-access',
    'business:update',
    {
      summary: 'Allow the support of KASUWA AI to see technical details for some time',
      body: supportAccessSchema,
    },
    ({ auth, tenant, body }) =>
      businesses.setSupportAccess(tenant.businessId, auth.user, body.hours),
  );

  api.tenant(
    'get',
    '/businesses/:businessId/audit-logs',
    'audit:read',
    { summary: 'List audit log entries, newest first', query: pageQuerySchema },
    ({ tenant, query }) => listAuditLogs(tenant.businessId, query),
  );
}
