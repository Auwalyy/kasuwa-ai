import {
  agentActionQuerySchema,
  agentChatSchema,
  createAgentSchema,
  pageQuerySchema,
  updateAgentSchema,
} from '@kasuwa/validators';
import { agentOptions } from '../../ai/providers.js';
import type { AppContext } from '../../context.js';
import type { ApiRouter } from '../../http/route.js';
import { sharedLimiter } from '../../middleware/rate-limit.js';
import { decide, listActions } from './actions.js';
import * as agents from './agent.service.js';
import { getUsage } from './run.js';

export function agentRoutes(api: ApiRouter, ctx: AppContext) {
  const base = '/businesses/:businessId/agents' as const;
  const one = `${base}/:agentId` as const;
  const actions = '/businesses/:businessId/agent-actions' as const;

  api.tenant('get', base, 'agents:read', { summary: 'List AI agents' }, ({ tenant }) =>
    agents.listAgents(tenant),
  );
  api.tenant(
    'post',
    base,
    'agents:write',
    { summary: 'Create a draft agent with safe defaults', body: createAgentSchema, status: 201 },
    ({ auth, tenant, body }) => agents.createAgent(ctx, tenant, auth.user, body),
  );
  api.tenant(
    'get',
    '/businesses/:businessId/agent-options',
    'agents:read',
    { summary: 'List the models that agents can use' },
    async () => agentOptions(ctx.ai, ctx.env.AI_DEFAULT_MODEL),
  );
  api.tenant(
    'get',
    '/businesses/:businessId/ai-usage',
    'agents:read',
    { summary: 'Get AI use and cost in this month' },
    ({ tenant }) => getUsage(ctx, tenant.businessId),
  );
  api.tenant('get', one, 'agents:read', { summary: 'Get an agent' }, ({ tenant, id }) =>
    agents.getAgent(tenant, id('agentId')),
  );
  api.tenant(
    'patch',
    one,
    'agents:write',
    {
      summary: 'Change an agent. A change of behaviour pauses it until it is tested again.',
      body: updateAgentSchema,
    },
    ({ auth, tenant, id, body }) => agents.updateAgent(ctx, tenant, auth.user, id('agentId'), body),
  );
  api.tenant(
    'post',
    `${one}/activate`,
    'agents:write',
    { summary: 'Let a tested agent answer' },
    ({ auth, tenant, id }) => agents.setStatus(ctx, tenant, auth.user, id('agentId'), 'active'),
  );
  api.tenant(
    'post',
    `${one}/pause`,
    'agents:write',
    { summary: 'Stop an agent in all conversations' },
    ({ auth, tenant, id }) => agents.setStatus(ctx, tenant, auth.user, id('agentId'), 'paused'),
  );
  api.tenant(
    'post',
    `${one}/chat`,
    'agents:read',
    {
      summary: 'Test a customer agent without saving anything, or ask a team agent',
      body: agentChatSchema,
      before: [sharedLimiter({ name: 'agent-chat', windowMinutes: 5, limit: 60 })],
    },
    ({ tenant, id, body }) => agents.chat(ctx, tenant, id('agentId'), body),
  );
  api.tenant(
    'get',
    `${one}/runs`,
    'agents:read',
    { summary: 'List what an agent did, newest first', query: pageQuerySchema },
    ({ tenant, id, query }) => agents.listRuns(tenant, id('agentId'), query),
  );

  api.tenant(
    'get',
    actions,
    'conversations:read',
    { summary: 'List changes made or requested by agents', query: agentActionQuerySchema },
    ({ tenant, query }) => listActions(tenant, query),
  );
  api.tenant(
    'post',
    `${actions}/:actionId/approve`,
    'conversations:write',
    { summary: 'Approve and make a requested change' },
    ({ auth, tenant, id }) => decide(ctx, tenant, auth.user, id('actionId'), 'approve'),
  );
  api.tenant(
    'post',
    `${actions}/:actionId/reject`,
    'conversations:write',
    { summary: 'Decline a requested change' },
    ({ auth, tenant, id }) => decide(ctx, tenant, auth.user, id('actionId'), 'reject'),
  );
}
