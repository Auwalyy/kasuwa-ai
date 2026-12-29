import { automationRunQuerySchema, automationSchema } from '@kasuwa/validators';
import type { ApiRouter } from '../../http/route.js';
import * as automations from './automation.service.js';

export function automationRoutes(api: ApiRouter) {
  const base = '/businesses/:businessId/automations' as const;
  const one = `${base}/:automationId` as const;

  api.tenant(
    'get',
    base,
    'automations:read',
    { summary: 'List automations, newest first' },
    ({ tenant }) => automations.listAutomations(tenant),
  );
  api.tenant(
    'post',
    base,
    'automations:write',
    { summary: 'Create an automation. It starts paused.', body: automationSchema, status: 201 },
    ({ auth, tenant, body }) => automations.createAutomation(tenant, auth.user, body),
  );
  api.tenant('get', one, 'automations:read', { summary: 'Get an automation' }, ({ tenant, id }) =>
    automations.getAutomation(tenant, id('automationId')),
  );
  api.tenant(
    'patch',
    one,
    'automations:write',
    { summary: 'Replace the settings of an automation', body: automationSchema },
    ({ auth, tenant, id, body }) =>
      automations.updateAutomation(tenant, auth.user, id('automationId'), body),
  );
  api.tenant(
    'delete',
    one,
    'automations:write',
    { summary: 'Delete an automation and its history' },
    ({ auth, tenant, id }) => automations.deleteAutomation(tenant, auth.user, id('automationId')),
  );
  for (const [action, status] of [
    ['activate', 'active'],
    ['pause', 'paused'],
  ] as const) {
    api.tenant(
      'post',
      `${one}/${action}`,
      'automations:write',
      { summary: `Set an automation to ${status}` },
      ({ auth, tenant, id }) =>
        automations.setAutomationStatus(tenant, auth.user, id('automationId'), status),
    );
  }
  api.tenant(
    'get',
    `${one}/runs`,
    'automations:read',
    { summary: 'List executions, newest first', query: automationRunQuerySchema },
    ({ tenant, id, query }) => automations.listRuns(tenant, id('automationId'), query),
  );
  api.tenant(
    'post',
    '/businesses/:businessId/automation-runs/:runId/retry',
    'automations:write',
    { summary: 'Try a failed execution again' },
    ({ tenant, id }) => automations.retryRun(tenant, id('runId')),
  );
}
