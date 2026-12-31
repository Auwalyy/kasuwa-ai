import type { AccountExportDto } from '@kasuwa/shared-types';
import { passwordOnlySchema, retentionSchema } from '@kasuwa/validators';
import type { AppContext } from '../../context.js';
import type { ApiRouter } from '../../http/route.js';
import { sharedLimiter } from '../../middleware/rate-limit.js';
import { listAccountEvents } from '../account/account-event.service.js';
import { requirePassword } from '../account/two-factor.service.js';
import { clearSessionCookie } from '../auth/session.service.js';
import { listBusinessesForUser } from '../businesses/business.service.js';
import { toUserDto } from '../users/user.dto.js';
import { deleteAccount, setDeletion, setRetention } from './deletion.js';
import { exportBusiness } from './export.js';

/** Taking data along and deleting it. An open computer is not enough, so they need the password. */
export function privacyRoutes(api: ApiRouter, ctx: AppContext) {
  const business = '/businesses/:businessId' as const;
  const guarded = [sharedLimiter({ name: 'privacy', windowMinutes: 60, limit: 20 })];

  api.tenant(
    'post',
    `${business}/export`,
    'business:close',
    {
      summary: 'Download everything that belongs to the business as JSON',
      body: passwordOnlySchema,
      before: guarded,
    },
    async ({ auth, tenant, body, res }) => {
      await requirePassword(auth.user._id, body.password);
      await exportBusiness(tenant, auth.user, res);
    },
  );
  api.tenant(
    'post',
    `${business}/deletion`,
    'business:close',
    { summary: 'Delete the business in 14 days', body: passwordOnlySchema, before: guarded },
    async ({ auth, tenant, body }) => {
      await requirePassword(auth.user._id, body.password);
      return setDeletion(ctx, tenant, auth.user, true);
    },
  );
  api.tenant(
    'delete',
    `${business}/deletion`,
    'business:close',
    { summary: 'Keep the business after all' },
    ({ auth, tenant }) => setDeletion(ctx, tenant, auth.user, false),
  );
  api.tenant(
    'patch',
    `${business}/retention`,
    'business:close',
    { summary: 'Choose after how many months messages are deleted', body: retentionSchema },
    ({ auth, tenant, body }) => setRetention(tenant, auth.user, body.months),
  );

  api.user(
    'get',
    '/account/export',
    { summary: 'Everything that is stored about the current user' },
    async ({ auth: { user } }): Promise<AccountExportDto> => {
      const { businesses, suspended } = await listBusinessesForUser(user._id);
      return {
        exportedAt: new Date().toISOString(),
        profile: toUserDto(user),
        businesses: [
          ...businesses.map(({ business: b, role }) => ({ name: b.name, role })),
          ...suspended.map((name) => ({ name, role: null })),
        ],
        activity: await listAccountEvents(user._id),
      };
    },
  );
  api.user(
    'post',
    '/account/delete',
    {
      summary: 'Delete the account of the current user',
      body: passwordOnlySchema,
      before: guarded,
    },
    async ({ auth: { user }, body, res }) => {
      await requirePassword(user._id, body.password);
      await deleteAccount(ctx, user);
      clearSessionCookie(ctx.env, res);
    },
  );
}
