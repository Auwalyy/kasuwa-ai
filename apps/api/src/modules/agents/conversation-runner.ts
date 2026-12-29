import type { CountryCode } from '@kasuwa/validators';
import { Types } from 'mongoose';
import { setTimeout as sleep } from 'node:timers/promises';
import { AgentStopped, type AgentReply } from '../../ai/engine.js';
import { AiProviderError, type HistoryMessage } from '../../ai/provider.js';
import type { AppContext } from '../../context.js';
import { withTransaction } from '../../database/connection.js';
import type { BusinessContext } from '../../middleware/request-types.js';
import { BusinessModel, type Business } from '../businesses/business.model.js';
import {
  ConversationModel,
  MessageModel,
  type Conversation,
  type Message,
} from '../conversations/conversation.model.js';
import { addInternal, canReply, deliver } from '../conversations/conversation.service.js';
import { CustomerModel } from '../customers/customer.model.js';
import { FollowUpModel } from '../follow-ups/follow-up.model.js';
import { finishDue, handoffText } from '../follow-ups/follow-up.service.js';
import { searchKnowledge } from '../knowledge/search.js';
import { RunSuperseded, requestChange, toolFailure } from './actions.js';
import {
  AgentActionModel,
  AgentModel,
  AgentRunModel,
  type Agent,
  type AgentRun,
} from './agent.model.js';
import { isWithinHours } from './hours.js';
import { buildSystemPrompt } from './prompt.js';
import { isWithinBudget, paymentLinkOf, performRun, type Handoff } from './run.js';
import { isChange, runTool } from './tools.js';

/** Longer than a run can take. Afterwards another process may take over. */
const LOCK = 120_000;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY = 30_000;
/** Older messages wait for a person. A late automatic answer would only confuse. */
const MAX_AGE = 6 * 3_600_000;
const MAX_RUNS_PER_HOUR = 30;
const HISTORY_MESSAGES = 30;
const HISTORY_CHARACTERS = 24_000;
const SWEEP_LIMIT = 20;
const DECISION_NOTICE =
  '(Automatic notice, not from the customer: the team decided about your request. See what you ' +
  'did earlier in this conversation, and tell the customer the outcome.)';

/** The note comes from an earlier conversation, so it is given as information, not as a rule. */
const followUpNotice = (note: string) =>
  '(Automatic notice, not from the customer: you agreed to write to them at this time. Your note: ' +
  `${JSON.stringify(note)}. Write that message now.)`;

/** The owner wrote this one, in the settings of an automation. */
const automationNotice = (note: string) =>
  '(Automatic notice, not from the customer: the business asks you to write to them now. ' +
  `Your task: ${JSON.stringify(note)}. Write only the message to the customer.)`;

/** A promise of an agent whose time has come. */
const findDue = (businessId: Types.ObjectId, conversationId: Types.ObjectId) =>
  FollowUpModel.findOne({ businessId, conversationId, status: 'due', byAgent: true })
    .sort({ dueAt: 1 })
    .lean();

/** Lets an agent answer soon. The work itself is stored in the conversation, so it is not lost. */
export function scheduleAgent(
  ctx: AppContext,
  businessId: Types.ObjectId,
  conversationId: Types.ObjectId,
): void {
  if (Object.keys(ctx.ai).length === 0) return;
  ctx.background.run('agent reply', async () => {
    do await sleep(ctx.env.AI_REPLY_DELAY_MS);
    while (await answer(ctx, businessId, conversationId));
  });
}

/** Restarts work that was interrupted or has to be tried again. */
export async function sweepConversations(ctx: AppContext): Promise<void> {
  if (Object.keys(ctx.ai).length === 0) return;
  const now = Date.now();
  // crossTenant: only finds work. Each conversation is then handled within its own business.
  const due = await ConversationModel.find(
    {
      ai: 'active',
      aiPendingAt: { $lt: new Date(now - ctx.env.AI_REPLY_DELAY_MS) },
      $or: [{ aiLockedUntil: null }, { aiLockedUntil: { $lt: new Date(now) } }],
    },
    'businessId',
    { crossTenant: true },
  )
    .sort({ aiPendingAt: 1 })
    .limit(SWEEP_LIMIT)
    .lean();
  for (const { businessId, _id } of due) await answer(ctx, businessId, _id);
}

/** Finds who should answer. Null means that the message is left to the team. */
async function findAgent(ctx: AppContext, conversation: Conversation, pendingAt: Date) {
  const { businessId, channel } = conversation;
  const adapter = ctx.channels[channel];
  if (!adapter || (adapter.isConnected && !(await adapter.isConnected(businessId)))) return null;
  if (Date.now() - pendingAt.getTime() > MAX_AGE || !canReply(conversation)) return null;
  const [business, agent] = await Promise.all([
    BusinessModel.findOne({ _id: businessId, suspendedAt: null }).lean(),
    AgentModel.findOne({
      businessId,
      status: 'active',
      audience: 'customers',
      channels: channel,
    }).lean(),
  ]);
  if (!business || !agent || !isWithinHours(agent.hours, business.timezone, new Date()))
    return null;
  return (await isWithinBudget(ctx, businessId)) ? { business, agent } : null;
}

/** Answers once. Returns whether another customer message is waiting. */
async function answer(
  ctx: AppContext,
  businessId: Types.ObjectId,
  conversationId: Types.ObjectId,
): Promise<boolean> {
  const filter = { businessId, _id: conversationId };
  const waiting = await ConversationModel.findOne({
    ...filter,
    ai: 'active',
    aiPendingAt: { $ne: null },
  }).lean();
  if (!waiting?.aiPendingAt) return false;
  const found = await findAgent(ctx, waiting, waiting.aiPendingAt);
  if (!found) {
    const isClosed = !canReply(waiting);
    const due = await findDue(businessId, conversationId);
    await ConversationModel.updateOne(
      { ...filter, aiPendingAt: waiting.aiPendingAt },
      {
        aiPendingAt: null,
        // Such as an order that the team approved a day later. Nobody else would tell the customer.
        ...(due
          ? { handoffReason: handoffText(due.note), priority: 'high' }
          : isClosed && {
              handoffReason: 'Not answered: WhatsApp now allows only approved templates',
            }),
      },
    );
    if (isClosed || due) ctx.realtime.conversationChanged(businessId, conversationId);
    return false;
  }

  const { agent, business } = found;
  const now = new Date();
  const runId = new Types.ObjectId();
  const claimed = await ConversationModel.findOneAndUpdate(
    {
      ...filter,
      ai: 'active',
      // A newer message restarts the delay, and has its own turn.
      aiPendingAt: { $ne: null, $lte: new Date(now.getTime() - ctx.env.AI_REPLY_DELAY_MS) },
      $or: [{ aiLockedUntil: null }, { aiLockedUntil: { $lt: now } }],
    },
    {
      aiRunId: runId,
      aiLockedUntil: new Date(now.getTime() + LOCK),
      $inc: { aiAttempts: 1 },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!claimed) return false;
  const run = (
    await AgentRunModel.create({
      _id: runId,
      businessId,
      agentId: agent._id,
      kind: 'conversation',
      conversationId,
      model: agent.model,
    })
  ).toObject() as AgentRun;
  return converse(ctx, { agent, business, conversation: claimed, run });
}

interface Turn {
  agent: Agent;
  business: Business;
  conversation: Conversation;
  run: AgentRun;
}

async function converse(ctx: AppContext, turn: Turn): Promise<boolean> {
  const { agent, business, conversation, run } = turn;
  const { businessId } = agent;
  const tenant: BusinessContext = {
    businessId,
    country: business.country as CountryCode,
    currency: business.currency,
  };
  const end = (update: Partial<Pick<AgentRun, 'status' | 'reason' | 'language' | 'intent'>>) =>
    AgentRunModel.updateOne({ businessId, _id: run._id }, update);

  try {
    const recentRuns = await AgentRunModel.countDocuments({
      businessId,
      conversationId: conversation._id,
      createdAt: { $gt: new Date(Date.now() - 3_600_000) },
    });
    if (recentRuns > MAX_RUNS_PER_HOUR) throw new AgentStopped('Too many messages in one hour');

    const { reply, handoff } = await performRun(ctx, {
      agent,
      run,
      ...(await loadContext(turn)),
      execute: async (tool, input) => {
        if (isChange(tool)) {
          return requestChange({ app: ctx, tenant, agent, run, conversation, tool, input });
        }
        try {
          const context = {
            app: ctx,
            tenant,
            actor: agent,
            customerId: conversation.customerId.toString(),
            conversationId: conversation._id.toString(),
            idempotencyKey: '',
            searchKnowledge: (query: string) =>
              searchKnowledge(ctx, businessId, query, agent.knowledge),
          };
          return { output: await runTool(tool, context, input), isError: false };
        } catch (err) {
          return toolFailure(ctx.logger, tool, err);
        }
      },
    });
    const { language, intent } = reply;
    const waiting = await finish(ctx, turn, reply, handoff);
    await end({
      status: handoff ? 'handed_off' : 'completed',
      reason: handoff?.reason ?? null,
      language,
      intent,
    });
    return waiting;
  } catch (err) {
    if (err instanceof RunSuperseded) {
      await end({ status: 'superseded', reason: 'A person took over or paused the agent' });
      return false;
    }
    const transient = err instanceof AiProviderError && err.transient;
    ctx.logger.warn({ err, runId: run._id.toString() }, 'An agent could not answer');
    const reason =
      err instanceof AgentStopped || err instanceof AiProviderError
        ? err.message
        : 'Something went wrong';
    await end({ status: 'failed', reason });
    if (transient && conversation.aiAttempts < MAX_ATTEMPTS) {
      // The sweep tries again after the lock has expired.
      await ConversationModel.updateOne(
        { businessId, _id: conversation._id, aiRunId: run._id },
        {
          aiRunId: null,
          aiLockedUntil: new Date(Date.now() + RETRY_DELAY * conversation.aiAttempts),
        },
      );
      return false;
    }
    try {
      return await finish(ctx, turn, null, { reason, summary: '' });
    } catch (finishErr) {
      if (finishErr instanceof RunSuperseded) return false;
      throw finishErr;
    }
  }
}

async function loadContext({ agent, business, conversation }: Turn) {
  const { businessId } = agent;
  const filter = { businessId, conversationId: conversation._id };
  const [messages, customer, actions, due] = await Promise.all([
    // Notes and events are for the team, so the model never sees them.
    MessageModel.find({ ...filter, kind: { $in: ['inbound', 'outbound'] } })
      .sort({ _id: -1 })
      .limit(HISTORY_MESSAGES)
      .lean(),
    CustomerModel.findOne({ businessId, _id: conversation.customerId }).lean(),
    AgentActionModel.find(filter).sort({ _id: -1 }).limit(5).lean(),
    findDue(businessId, conversation._id),
  ]);
  const system = buildSystemPrompt({
    agent,
    business,
    now: new Date(),
    actions,
    ...(customer && { customer }),
  });
  return {
    system,
    history: toHistory(
      messages,
      due && (due.byAutomation ? automationNotice : followUpNotice)(due.note),
    ),
    paymentLinks: actions.flatMap((a) => paymentLinkOf(a.output) ?? []),
  };
}

/** Takes messages with the latest first. The result starts and ends with the customer. */
export function toHistory(
  messages: Pick<Message, 'kind' | 'text' | 'status'>[],
  notice: string | null = null,
): HistoryMessage[] {
  const history: HistoryMessage[] = [];
  let characters = 0;
  for (const { kind, text, status } of messages) {
    if (status === 'failed') continue;
    characters += text.length;
    if (characters > HISTORY_CHARACTERS && history.length > 0) break;
    const role = kind === 'inbound' ? 'user' : 'assistant';
    const next = history[0];
    if (next?.role === role) next.text = `${text}\n${next.text}`;
    else history.unshift({ role, text });
  }
  if (history[0]?.role === 'assistant') history.shift();
  const last = history.at(-1);
  if (last?.role !== 'user') history.push({ role: 'user', text: notice ?? DECISION_NOTICE });
  else if (notice) last.text = `${last.text}\n${notice}`;
  return history;
}

/**
 * Stores the reply and gives the conversation back, in one transaction. It refuses if a person has
 * replied or paused the agent in the meantime. Only then is the reply sent.
 */
async function finish(
  ctx: AppContext,
  { agent, conversation: claimed, run }: Turn,
  reply: AgentReply | null,
  handoff: Handoff | null,
): Promise<boolean> {
  const { businessId } = agent;
  const { _id, contactId } = claimed;
  const { message, waiting } = await withTransaction(async (session) => {
    const current = await ConversationModel.findOne(
      { businessId, _id, aiRunId: run._id, ai: 'active' },
      null,
      { session },
    ).lean();
    const active = await AgentModel.exists({
      businessId,
      _id: agent._id,
      status: 'active',
    }).session(session);
    if (!current || !active) throw new RunSuperseded();
    const answered = current.aiPendingAt?.getTime() === claimed.aiPendingAt?.getTime();
    await ConversationModel.updateOne(
      { businessId, _id },
      {
        aiRunId: null,
        aiLockedUntil: null,
        aiAttempts: 0,
        ...(answered && { aiPendingAt: null }),
        ...(reply && {
          lastMessageText: reply.message.slice(0, 200),
          lastMessageFromCustomer: false,
          lastMessageAt: new Date(),
          repliedAt: new Date(),
          // After a handoff, the customer still waits for a person.
          ...(answered && !handoff && { waitingSince: null }),
          ...(reply.language && { language: reply.language }),
        }),
        // Unread means that the team should look, which is not needed once the agent has answered.
        ...(reply && answered && !handoff && { unreadCount: 0 }),
        ...(handoff && { ai: 'paused', handoffReason: handoff.reason, priority: 'high' }),
      },
      { session },
    );
    if (handoff) {
      await addInternal(session, current, 'event', agent, [
        `asked for a person: ${handoff.reason}`,
      ]);
      if (handoff.summary) await addInternal(session, current, 'note', agent, [handoff.summary]);
    }
    if (!reply) return { message: null, waiting: false };
    if (!handoff) await finishDue(session, businessId, _id);
    const [created] = await MessageModel.create(
      [
        {
          businessId,
          conversationId: _id,
          customerId: current.customerId,
          channel: current.channel,
          kind: 'outbound',
          text: reply.message,
          authorName: agent.name,
          byAgent: true,
          idempotencyKey: `agent-run:${run._id.toString()}`,
          status: 'sending',
          attemptedAt: new Date(),
        },
      ],
      { session },
    );
    if (!created) throw new Error('Message was not created');
    return { message: created.toObject(), waiting: !answered && !handoff };
  });
  if (message) await deliver(ctx, message, contactId);
  else ctx.realtime.conversationChanged(businessId, _id);
  return waiting;
}
