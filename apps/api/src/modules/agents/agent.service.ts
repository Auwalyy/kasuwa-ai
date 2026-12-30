import {
  APPROVABLE_TOOLS,
  audienceOf,
  roleHasPermission,
  toolsFor,
  type AgentChatReplyDto,
  type AgentDto,
  type AgentRunDto,
  type Page,
} from '@kasuwa/shared-types';
import type {
  AgentChatInput,
  CreateAgentInput,
  PageQuery,
  UpdateAgentInput,
} from '@kasuwa/validators';
import type { ClientSession } from 'mongoose';
import { AgentStopped } from '../../ai/engine.js';
import { AiProviderError, type HistoryMessage } from '../../ai/provider.js';
import { agentOptions, providerFor } from '../../ai/providers.js';
import type { AppContext } from '../../context.js';
import { isDuplicateKeyError, withTransaction } from '../../database/connection.js';
import type { TenantContext } from '../../middleware/request-types.js';
import { AppError, conflict, forbidden, notFound } from '../../utils/errors.js';
import { toPage } from '../../utils/query.js';
import { recordAudit, type AuditAction } from '../audit/audit.service.js';
import { BusinessModel } from '../businesses/business.model.js';
import { KnowledgeSourceModel } from '../knowledge/knowledge.model.js';
import { searchKnowledge } from '../knowledge/search.js';
import { getSettings } from '../platform/settings.model.js';
import type { UserDocument } from '../users/user.model.js';
import { toolFailure } from './actions.js';
import { AgentModel, AgentRunModel, type Agent, type AgentRun } from './agent.model.js';
import { buildSystemPrompt } from './prompt.js';
import { agentProblem, performRun } from './run.js';
import { TOOLS, isChange, runTool } from './tools.js';

const MAX_AGENTS = 20;
/** Changing these does not change what an agent says, so no new test is needed. */
const WITHOUT_TEST = new Set(['name', 'channels', 'hours']);

const toDto = (a: Agent): AgentDto => ({
  id: a._id.toString(),
  name: a.name,
  type: a.type,
  instructions: a.instructions,
  languages: a.languages,
  tone: a.tone,
  model: a.model,
  channels: a.channels,
  hours: a.hours ? { days: a.hours.days, from: a.hours.from, to: a.hours.to } : null,
  tools: a.tools,
  approvalTools: a.approvalTools,
  knowledge: a.knowledge.map(String),
  status: a.status,
  tested: a.testedVersion === a.version,
  createdAt: a.createdAt.toISOString(),
});

const invalid = (path: string, message: string) =>
  new AppError(400, 'VALIDATION_ERROR', message, [{ path, message }]);

const audit = (
  session: ClientSession,
  actor: UserDocument,
  action: AuditAction,
  { businessId, _id, name }: Agent,
  metadata: Record<string, unknown> = {},
) =>
  recordAudit(session, {
    businessId,
    actor,
    action,
    targetType: 'agent',
    targetId: _id,
    metadata: { name, ...metadata },
  });

export async function listAgents({ businessId }: TenantContext): Promise<AgentDto[]> {
  return (await AgentModel.find({ businessId }).sort({ _id: 1 }).lean()).map(toDto);
}

async function findAgent({ businessId }: TenantContext, id: string): Promise<Agent> {
  const agent = await AgentModel.findOne({ businessId, _id: id }).lean();
  if (!agent) throw notFound('Agent');
  return agent;
}

export const getAgent = async (tenant: TenantContext, id: string) =>
  toDto(await findAgent(tenant, id));

/** The models that have a key and that the platform has not switched off. */
export const getOptions = async ({ ai, env }: AppContext) =>
  agentOptions(ai, env.AI_DEFAULT_MODEL, (await getSettings()).disabledModels);

export async function createAgent(
  ctx: AppContext,
  { businessId }: TenantContext,
  actor: UserDocument,
  { type, name }: CreateAgentInput,
): Promise<AgentDto> {
  const { defaultModel } = await getOptions(ctx);
  if (!defaultModel) {
    throw new AppError(503, 'AI_UNAVAILABLE', 'No AI provider is set up on this server');
  }
  if ((await AgentModel.countDocuments({ businessId })) >= MAX_AGENTS) {
    throw new AppError(409, 'LIMIT_REACHED', `A business can have ${MAX_AGENTS} agents`);
  }
  const tools = toolsFor(type);
  return withTransaction(async (session) => {
    const [created] = await AgentModel.create(
      [
        {
          businessId,
          type,
          name,
          audience: audienceOf(type),
          languages: ['en', 'pcm', 'ha'],
          tone: 'friendly',
          model: defaultModel,
          // Only sales agents place orders and send payment links from the start. Both wait for
          // approval.
          tools:
            type === 'sales'
              ? tools
              : tools.filter((t) => t !== 'createOrder' && t !== 'generatePaymentLink'),
          approvalTools: audienceOf(type) === 'customers' ? [...APPROVABLE_TOOLS] : [],
        },
      ],
      { session },
    );
    if (!created) throw new Error('Agent was not created');
    const agent = created.toObject() as Agent;
    await audit(session, actor, 'agent.created', agent, { type });
    return toDto(agent);
  });
}

/** An active agent whose behaviour changes is paused, because it needs a new test. */
export async function updateAgent(
  ctx: AppContext,
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  input: UpdateAgentInput,
): Promise<AgentDto> {
  const { type, model } = await findAgent(tenant, id);
  const allowed = toolsFor(type);
  if (input.tools?.some((t) => !allowed.includes(t))) {
    throw invalid('tools', 'This type of agent cannot use one of these tools');
  }
  if (input.channels?.length && audienceOf(type) === 'team') {
    throw invalid('channels', 'This type of agent does not talk to customers');
  }
  if (input.model && input.model !== model && !providerFor(ctx.ai, input.model)) {
    throw invalid('model', 'This model is not available');
  }
  const { knowledge } = input;
  if (knowledge?.length) {
    const filter = { businessId: tenant.businessId, _id: { $in: knowledge } };
    if ((await KnowledgeSourceModel.countDocuments(filter)) !== knowledge.length) {
      throw invalid('knowledge', 'One of these sources does not exist any more');
    }
  }
  try {
    return await withTransaction(async (session) => {
      const filter = { businessId: tenant.businessId, _id: id };
      const before = await AgentModel.findOne(filter, null, { session }).lean();
      if (!before) throw notFound('Agent');
      const changed = Object.entries(input)
        .filter(([key, value]) => {
          const old = before[key as keyof Agent] ?? null;
          return JSON.stringify(old) !== JSON.stringify(value);
        })
        .map(([key]) => key);
      if (changed.length === 0) return toDto(before);
      if (before.status === 'active' && input.channels?.length === 0) {
        throw invalid('channels', 'Pause the agent first, or keep at least one channel');
      }
      const needsTest = changed.some((key) => !WITHOUT_TEST.has(key));
      const agent = await AgentModel.findOneAndUpdate(
        filter,
        {
          ...input,
          ...(needsTest && {
            $inc: { version: 1 },
            ...(before.status === 'active' && { status: 'paused' as const }),
          }),
        },
        { session, returnDocument: 'after', runValidators: true },
      )
        .orFail()
        .lean();
      await audit(session, actor, 'agent.updated', agent, { fields: changed });
      return toDto(agent);
    });
  } catch (err) {
    throw channelTaken(err);
  }
}

const channelTaken = (err: unknown) =>
  isDuplicateKeyError(err)
    ? conflict('Another active agent already answers one of these channels. Pause it first.')
    : err;

export async function setStatus(
  ctx: AppContext,
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  status: 'active' | 'paused',
): Promise<AgentDto> {
  const { version, testedVersion, model, audience, channels } = await findAgent(tenant, id);
  if (status === 'active') {
    if (version !== testedVersion) {
      throw new AppError(409, 'INVALID_STATE', 'Test the agent with its current settings first');
    }
    if (audience === 'customers' && channels.length === 0) {
      throw invalid('channels', 'Choose at least one channel');
    }
    if (!providerFor(ctx.ai, model)) throw invalid('model', 'This model is not available');
  }
  try {
    return await withTransaction(async (session) => {
      const agent = await AgentModel.findOneAndUpdate(
        // The version is part of the filter, so settings cannot change between check and activation.
        { businessId: tenant.businessId, _id: id, ...(status === 'active' && { version }) },
        { status },
        { session, returnDocument: 'after' },
      ).lean();
      if (!agent) throw conflict('The agent was changed at the same time. Try again.');
      await audit(session, actor, status === 'active' ? 'agent.activated' : 'agent.paused', agent);
      return toDto(agent);
    });
  } catch (err) {
    throw channelTaken(err);
  }
}

/**
 * Talks to an agent from the dashboard. For customer agents this is a test: nothing is saved and
 * nobody receives a message. Team agents answer with the permissions of the person who asks.
 */
export async function chat(
  ctx: AppContext,
  tenant: TenantContext,
  id: string,
  { messages }: AgentChatInput,
): Promise<AgentChatReplyDto> {
  const { businessId, role } = tenant;
  const agent = await findAgent(tenant, id);
  const mayConfigure = roleHasPermission(role, 'agents:write');
  if (!mayConfigure && (agent.audience === 'customers' || agent.status !== 'active')) {
    throw forbidden();
  }
  if (!providerFor(ctx.ai, agent.model)) {
    throw new AppError(503, 'AI_UNAVAILABLE', 'The chosen AI model is not available');
  }
  const problem = await agentProblem(ctx, agent);
  if (problem) throw new AppError(409, 'LIMIT_REACHED', problem);
  const business = await BusinessModel.findById(businessId).orFail().lean();
  const run = (
    await AgentRunModel.create({ businessId, agentId: agent._id, kind: 'chat', model: agent.model })
  ).toObject() as AgentRun;
  const end = (update: Partial<Pick<AgentRun, 'status' | 'reason' | 'language' | 'intent'>>) =>
    AgentRunModel.updateOne({ businessId, _id: run._id }, update);

  const history: HistoryMessage[] = messages.slice(messages.findIndex((m) => m.role === 'user'));
  try {
    const { reply, handoff } = await performRun(ctx, {
      agent,
      run,
      system: buildSystemPrompt({ agent, business, now: new Date() }),
      history,
      execute: async (tool, input) => {
        if (!roleHasPermission(role, TOOLS[tool].permission)) {
          return { output: { error: 'The person asking may not see this.' }, isError: true };
        }
        const context = {
          app: ctx,
          tenant,
          actor: agent,
          customerId: null,
          conversationId: null,
          idempotencyKey: '',
          searchKnowledge: (query: string) =>
            searchKnowledge(ctx, businessId, query, agent.knowledge),
        };
        try {
          if (!isChange(tool)) {
            return { output: await runTool(tool, context, input), isError: false };
          }
          // Still checks that the products exist.
          await TOOLS[tool].summary?.(context, input);
          const approval = (agent.approvalTools as string[]).includes(tool);
          const status = approval ? 'waiting for approval by the team' : 'done';
          return {
            output: { status, note: 'This is a test, so nothing was saved.' },
            isError: false,
          };
        } catch (err) {
          return toolFailure(ctx.logger, tool, err);
        }
      },
    });
    const { message, language, intent } = reply;
    await end({
      status: handoff ? 'handed_off' : 'completed',
      reason: handoff?.reason ?? null,
      language,
      intent,
    });
    if (mayConfigure) {
      await AgentModel.updateOne(
        { businessId, _id: agent._id, version: agent.version },
        { testedVersion: agent.version },
      );
    }
    const { tools, sources } = await AgentRunModel.findOne({ businessId, _id: run._id })
      .orFail()
      .lean();
    return {
      message,
      language,
      handoff: handoff?.reason ?? null,
      tools: tools.map(({ name, ok }) => ({ name, ok })),
      sources,
    };
  } catch (err) {
    const known = err instanceof AgentStopped || err instanceof AiProviderError;
    await end({ status: 'failed', reason: known ? err.message : 'Something went wrong' });
    if (!known) throw err;
    ctx.logger.warn({ err, runId: run._id.toString() }, 'An agent chat failed');
    throw new AppError(503, 'AI_UNAVAILABLE', `${err.message}. Try again.`);
  }
}

export async function listRuns(
  tenant: TenantContext,
  agentId: string,
  { cursor, limit }: PageQuery,
): Promise<Page<AgentRunDto>> {
  await findAgent(tenant, agentId);
  const rows = await AgentRunModel.find({
    businessId: tenant.businessId,
    agentId,
    ...(cursor && { _id: { $lt: cursor } }),
  })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  return toPage(rows, limit, (r) => ({
    id: r._id.toString(),
    kind: r.kind,
    conversationId: r.conversationId?.toString() ?? null,
    status: r.status,
    model: r.model,
    language: r.language ?? null,
    intent: r.intent ?? null,
    tools: r.tools.map(({ name, ok }) => ({ name, ok })),
    sources: r.sources,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    costMicros: r.costMicros,
    durationMs: r.durationMs ?? null,
    reason: r.reason ?? null,
    createdAt: r.createdAt.toISOString(),
  }));
}
