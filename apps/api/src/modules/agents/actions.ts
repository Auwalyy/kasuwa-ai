import {
  roleHasPermission,
  type AgentActionDto,
  type AgentToolName,
  type Page,
} from '@kasuwa/shared-types';
import type { AgentActionQuery } from '@kasuwa/validators';
import { createHash } from 'node:crypto';
import type { Logger } from 'pino';
import type { AppContext } from '../../context.js';
import { withTransaction } from '../../database/connection.js';
import type { BusinessContext, TenantContext } from '../../middleware/request-types.js';
import { AppError, forbidden, notFound } from '../../utils/errors.js';
import { toPage } from '../../utils/query.js';
import { recordAudit } from '../audit/audit.service.js';
import { ConversationModel, type Conversation } from '../conversations/conversation.model.js';
import { addInternal } from '../conversations/conversation.service.js';
import type { UserDocument } from '../users/user.model.js';
import { AgentActionModel, type Agent, type AgentAction, type AgentRun } from './agent.model.js';
import { scheduleAgent } from './conversation-runner.js';
import { TOOLS, actionKey, runTool, type ToolContext } from './tools.js';

/** The same change, requested again within this time, is not made twice. */
const REPEAT_WINDOW = 10 * 60_000;
/** After this, an approved action that is still running was interrupted. */
const INTERRUPTED_AFTER = 60_000;

/** The conversation no longer belongs to this run, for example because a person replied. */
export class RunSuperseded extends Error {}

const failed = (error: string) => ({ output: { error }, isError: true });

/** Messages of `AppError` are written for users, so the model may see them. Others are logged. */
export function toolFailure(logger: Logger, tool: string, err: unknown) {
  if (err instanceof AppError) return failed(err.message);
  logger.error({ err, tool }, 'An agent tool failed');
  return failed('This did not work. Transfer to a person.');
}

/** Makes a recorded change. Safe to repeat, because the key is the same every time. */
async function execute(
  app: AppContext,
  tenant: BusinessContext,
  action: AgentAction,
  author: string,
) {
  const { businessId, _id, tool, customerId, conversationId } = action;
  const input: unknown = action.input;
  let result;
  try {
    const context: ToolContext = {
      app,
      tenant,
      actor: { name: author },
      customerId: customerId.toString(),
      conversationId: conversationId.toString(),
      idempotencyKey: actionKey(_id),
    };
    result = { output: await runTool(tool, context, input), isError: false };
  } catch (err) {
    result = toolFailure(app.logger, tool, err);
  }
  await AgentActionModel.updateOne(
    { businessId, _id },
    { status: result.isError ? 'failed' : 'succeeded', output: result.output },
  );
  return result;
}

interface ChangeRequest {
  app: AppContext;
  tenant: BusinessContext;
  agent: Agent;
  run: AgentRun;
  conversation: Conversation;
  tool: AgentToolName;
  /** Already validated. */
  input: unknown;
}

/** Makes a change during a conversation, or leaves it for the team to approve. */
export async function requestChange(request: ChangeRequest) {
  const { app, tenant, agent, run, conversation, tool, input } = request;
  const { businessId } = tenant;
  const { summary: describe, identity = (value: unknown) => value } = TOOLS[tool];
  const inputHash = createHash('sha256')
    .update(JSON.stringify(identity(input)))
    .digest('hex');
  const context = {
    app,
    tenant,
    actor: agent,
    customerId: conversation.customerId.toString(),
    conversationId: conversation._id.toString(),
    idempotencyKey: '',
  };
  let summary: string;
  try {
    summary = (await describe?.(context, input)) ?? tool;
  } catch (err) {
    return toolFailure(app.logger, tool, err);
  }
  const needsApproval = (agent.approvalTools as AgentToolName[]).includes(tool);

  const { action, repeated } = await withTransaction(async (session) => {
    // Fails if a person took over. It also conflicts with an erasure of the customer.
    const owned = await ConversationModel.updateOne(
      { businessId, _id: conversation._id, aiRunId: run._id },
      { updatedAt: new Date() },
      { session },
    );
    if (owned.matchedCount === 0) throw new RunSuperseded();
    const earlier = await AgentActionModel.findOne(
      {
        businessId,
        conversationId: conversation._id,
        tool,
        inputHash,
        status: { $in: ['running', 'pending', 'succeeded'] },
        createdAt: { $gt: new Date(Date.now() - REPEAT_WINDOW) },
      },
      null,
      { session },
    ).lean();
    if (earlier) return { action: earlier, repeated: true };
    const [created] = await AgentActionModel.create(
      [
        {
          businessId,
          agentId: agent._id,
          agentName: agent.name,
          runId: run._id,
          conversationId: conversation._id,
          customerId: conversation.customerId,
          tool,
          input,
          inputHash,
          summary: summary.slice(0, 1000),
          status: needsApproval ? 'pending' : 'running',
        },
      ],
      { session },
    );
    if (!created) throw new Error('Action was not created');
    if (needsApproval) {
      await addInternal(session, conversation, 'event', agent, ['asked for approval']);
      await ConversationModel.updateOne(
        { businessId, _id: conversation._id },
        { priority: 'high' },
        { session },
      );
    }
    return { action: created.toObject(), repeated: false };
  });

  if (action.status === 'pending') {
    const note =
      'Not done yet. The team must approve it. Tell the customer that it will be confirmed.';
    return { output: { status: 'waiting for approval', note }, isError: false };
  }
  if (repeated && action.status === 'succeeded') {
    return { output: { alreadyDone: true, result: action.output as unknown }, isError: false };
  }
  return execute(app, tenant, action, agent.name);
}

const toDto = (a: AgentAction): AgentActionDto => ({
  id: a._id.toString(),
  conversationId: a.conversationId.toString(),
  agentName: a.agentName,
  tool: a.tool,
  status: a.status,
  summary: a.summary,
  error: a.status === 'failed' ? ((a.output as { error?: string } | null)?.error ?? null) : null,
  createdAt: a.createdAt.toISOString(),
});

export async function listActions(
  { businessId }: TenantContext,
  { cursor, limit, ...filters }: AgentActionQuery,
): Promise<Page<AgentActionDto>> {
  const rows = await AgentActionModel.find({
    businessId,
    ...filters,
    ...(cursor && { _id: { $lt: cursor } }),
  })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  return toPage(rows, limit, toDto);
}

/** Approves or rejects a waiting change, then lets the agent tell the customer. */
export async function decide(
  ctx: AppContext,
  tenant: TenantContext,
  user: UserDocument,
  id: string,
  decision: 'approve' | 'reject',
): Promise<AgentActionDto> {
  const { businessId } = tenant;
  const existing = await AgentActionModel.findOne({ businessId, _id: id }).lean();
  if (!existing) throw notFound('Request');
  // Approving means doing it, so it needs the same permission.
  if (!roleHasPermission(tenant.role, TOOLS[existing.tool].permission)) throw forbidden();

  const approved = decision === 'approve';
  const action = await withTransaction(async (session) => {
    const claimed = await AgentActionModel.findOneAndUpdate(
      {
        businessId,
        _id: id,
        $or: [
          { status: 'pending' },
          ...(approved
            ? [
                {
                  status: 'running' as const,
                  decidedBy: { $ne: null },
                  updatedAt: { $lt: new Date(Date.now() - INTERRUPTED_AFTER) },
                },
              ]
            : []),
        ],
      },
      { status: approved ? 'running' : 'rejected', decidedBy: user._id },
      { session, returnDocument: 'after' },
    ).lean();
    if (!claimed) throw new AppError(409, 'INVALID_STATE', 'This was already decided');
    await recordAudit(session, {
      businessId,
      actor: user,
      action: approved ? 'agent.action_approved' : 'agent.action_rejected',
      targetType: 'agent_action',
      targetId: claimed._id,
      metadata: { tool: claimed.tool },
    });
    return claimed;
  });

  const result = approved
    ? await execute(ctx, tenant, action, `${action.agentName}, approved by ${user.name}`)
    : null;
  const text = !approved
    ? 'declined the request of the AI agent'
    : result?.isError
      ? 'approved the request of the AI agent, but it was not possible'
      : 'approved the request of the AI agent';
  const { conversationId } = action;
  await withTransaction(async (session) => {
    const conversation = await ConversationModel.findOneAndUpdate(
      { businessId, _id: conversationId },
      { updatedAt: new Date() },
      { session },
    ).lean();
    if (!conversation) return;
    await addInternal(session, conversation, 'event', user, [text]);
    // While a person is handling the conversation, they also pass on the outcome.
    await ConversationModel.updateOne(
      { businessId, _id: conversationId, ai: 'active' },
      { aiPendingAt: new Date() },
      { session },
    );
  });
  ctx.realtime.conversationChanged(businessId, conversationId);
  scheduleAgent(ctx, businessId, conversationId);
  const saved = await AgentActionModel.findOne({ businessId, _id: id }).lean();
  if (!saved) throw notFound('Request');
  return toDto(saved);
}
