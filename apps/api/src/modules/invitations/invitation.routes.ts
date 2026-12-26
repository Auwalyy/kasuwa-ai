import { createInvitationSchema, tokenBodySchema } from '@kasuwa/validators';
import type { AppContext } from '../../context.js';
import type { ApiRouter } from '../../http/route.js';
import { sharedLimiter } from '../../middleware/rate-limit.js';
import * as invitations from './invitation.service.js';

export function invitationRoutes(api: ApiRouter, ctx: AppContext) {
  api.tenant(
    'get',
    '/businesses/:businessId/invitations',
    'team:invite',
    { summary: 'List pending invitations' },
    ({ tenant }) => invitations.listInvitations(tenant.businessId),
  );

  api.tenant(
    'post',
    '/businesses/:businessId/invitations',
    'team:invite',
    {
      summary: 'Invite someone by email',
      body: createInvitationSchema,
      status: 201,
      before: [sharedLimiter({ name: 'invite', windowMinutes: 60, limit: 50 })],
    },
    ({ auth, tenant, body }) => invitations.createInvitation(ctx, tenant, auth.user, body),
  );

  api.tenant(
    'delete',
    '/businesses/:businessId/invitations/:invitationId',
    'team:invite',
    { summary: 'Revoke a pending invitation' },
    ({ auth, tenant, id }) =>
      invitations.revokeInvitation(tenant, auth.user, id('invitationId')),
  );

  // POST keeps the token out of URLs and access logs.
  api.public_(
    'post',
    '/invitations/preview',
    {
      summary: 'Show who an invitation is from',
      body: tokenBodySchema,
      before: [sharedLimiter({ name: 'invite-preview', windowMinutes: 15, limit: 60 })],
    },
    ({ body }) => invitations.previewInvitation(body.token),
  );

  api.user(
    'post',
    '/invitations/accept',
    { summary: 'Accept an invitation sent to the caller', body: tokenBodySchema },
    ({ auth, body }) => invitations.acceptInvitation(auth.user, body.token),
  );
}
