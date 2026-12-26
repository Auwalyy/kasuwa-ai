import { updateMemberRoleSchema } from '@kasuwa/validators';
import type { ApiRouter } from '../../http/route.js';
import * as memberships from './membership.service.js';

export function membershipRoutes(api: ApiRouter) {
  api.tenant(
    'get',
    '/businesses/:businessId/members',
    'team:read',
    { summary: 'List team members' },
    ({ tenant }) => memberships.listMembers(tenant.businessId),
  );

  api.tenant(
    'patch',
    '/businesses/:businessId/members/:memberId',
    'team:manage',
    { summary: "Change a member's role", body: updateMemberRoleSchema },
    ({ auth, tenant, body, id }) =>
      memberships.changeMemberRole(tenant, auth.user, id('memberId'), body.role),
  );

  api.tenant(
    'delete',
    '/businesses/:businessId/members/:memberId',
    'team:manage',
    { summary: 'Remove a member' },
    ({ auth, tenant, id }) => memberships.removeMember(tenant, auth.user, id('memberId')),
  );

  api.tenant(
    'post',
    '/businesses/:businessId/leave',
    'business:read',
    { summary: 'Leave a business' },
    ({ auth, tenant }) =>
      memberships.removeMember(tenant, auth.user, tenant.membershipId.toString()),
  );
}
