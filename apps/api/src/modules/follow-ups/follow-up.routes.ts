import { createFollowUpSchema } from '@kasuwa/validators';
import type { AppContext } from '../../context.js';
import type { ApiRouter } from '../../http/route.js';
import { closeFollowUp, createFollowUp, listFollowUps } from './follow-up.service.js';

export function followUpRoutes(api: ApiRouter, ctx: AppContext) {
  const base = '/businesses/:businessId/conversations/:conversationId/follow-ups' as const;
  const one = '/businesses/:businessId/follow-ups/:followUpId' as const;

  api.tenant(
    'get',
    base,
    'conversations:read',
    { summary: 'List the open follow-ups of a conversation' },
    ({ tenant, id }) => listFollowUps(tenant, id('conversationId')),
  );
  api.tenant(
    'post',
    base,
    'conversations:write',
    { summary: 'Schedule a follow-up for the team', body: createFollowUpSchema, status: 201 },
    ({ auth, tenant, id, body }) => createFollowUp(tenant, auth.user, id('conversationId'), body),
  );
  for (const [action, status] of [
    ['done', 'done'],
    ['cancel', 'cancelled'],
  ] as const) {
    api.tenant(
      'post',
      `${one}/${action}`,
      'conversations:write',
      { summary: `Mark a follow-up as ${status}` },
      ({ tenant, id }) => closeFollowUp(ctx, tenant, id('followUpId'), status),
    );
  }
}
