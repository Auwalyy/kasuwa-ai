import type { ApiRouter } from '../../http/route.js';
import { listNotifications, markAllRead } from './notification.service.js';

export function notificationRoutes(api: ApiRouter) {
  const base = '/businesses/:businessId/notifications' as const;
  api.tenant(
    'get',
    base,
    'business:read',
    { summary: 'List your own latest notifications' },
    ({ auth, tenant }) => listNotifications(tenant, auth.user),
  );
  api.tenant(
    'post',
    `${base}/read`,
    'business:read',
    { summary: 'Mark your notifications as read' },
    ({ auth, tenant }) => markAllRead(tenant, auth.user),
  );
}
