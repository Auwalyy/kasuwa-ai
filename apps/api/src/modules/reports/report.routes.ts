import { reportQuerySchema } from '@kasuwa/validators';
import type { ApiRouter } from '../../http/route.js';
import { getReport } from './report.service.js';

export function reportRoutes(api: ApiRouter) {
  api.tenant(
    'get',
    '/businesses/:businessId/reports',
    'reports:read',
    { summary: 'Sales, channels, orders, money and agents in a period', query: reportQuerySchema },
    ({ tenant, query }) => getReport(tenant, query.days),
  );
}
