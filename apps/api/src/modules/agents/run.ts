import type { AiUsageDto } from '@kasuwa/shared-types';
import type { Types } from 'mongoose';
import { z } from 'zod';
import { costMicros } from '../../ai/catalogue.js';
import { runAgent, toParameters, type AgentReply } from '../../ai/engine.js';
import {
  AiProviderError,
  type HistoryMessage,
  type TokenUsage,
  type ToolCall,
  type ToolDefinition,
} from '../../ai/provider.js';
import { providerFor } from '../../ai/providers.js';
import type { AppContext } from '../../context.js';
import type { AgentToolName } from '@kasuwa/shared-types';
import { getAccess, limitProblem, monthStart } from '../billing/access.js';
import { EmbeddingChargeModel } from '../knowledge/knowledge.model.js';
import { getSettings } from '../platform/settings.model.js';
import { AgentRunModel, type Agent, type AgentRun } from './agent.model.js';
import { rulesFor } from './prompt.js';
import { reviewReply } from './safety.js';
import { TOOLS } from './tools.js';

const RUN_TIMEOUT = 90_000;

const handoffSchema = z.object({
  reason: z.string().trim().min(1).max(200).describe('Short reason for the team, in English'),
  summary: z.string().trim().min(1).max(1000).describe('What the customer needs, in English'),
});
export type Handoff = z.infer<typeof handoffSchema>;
const TRANSFER: ToolDefinition = {
  name: 'transferToHuman',
  description: 'Hand the conversation to the team. Afterwards, tell the customer with respond.',
  parameters: toParameters(handoffSchema),
};

type ToolOutcome = { output: unknown; isError: boolean };

export interface AgentOutcome {
  reply: AgentReply;
  handoff: Handoff | null;
}

interface RunInput {
  agent: Agent;
  run: AgentRun;
  system: string;
  history: HistoryMessage[];
  /** Payment links that the agent got earlier in this conversation. */
  paymentLinks?: string[];
  /** Receives validated input of a tool that the agent may use. */
  execute: (name: AgentToolName, input: unknown) => Promise<ToolOutcome>;
}

/** Whether a tool result contains an order that is recorded as paid. */
const showsPaidOrder = (name: AgentToolName, output: unknown) =>
  (name === 'getOrderStatus' || name === 'verifyPaymentStatus') &&
  (output as { orders?: { paymentStatus: string }[] }).orders?.some(
    (o) => o.paymentStatus === 'paid',
  ) === true;

/** From the result itself, or from the result of the same change made before. */
export function paymentLinkOf(output: unknown): string | null {
  const { url, result } = (output ?? {}) as { url?: unknown; result?: { url?: unknown } | null };
  const link = url ?? result?.url;
  return typeof link === 'string' ? link : null;
}

/** Runs an agent and records its tools, tokens and costs, whether or not it succeeds. */
export async function performRun(
  ctx: AppContext,
  { agent, run, system, history, paymentLinks = [], execute }: RunInput,
): Promise<AgentOutcome> {
  const provider = providerFor(ctx.ai, agent.model);
  if (!provider) throw new AiProviderError('The chosen AI model is not available', false);
  const usage: TokenUsage = { input: 0, cachedInput: 0, output: 0 };
  const used: { name: string; ok: boolean }[] = [];
  const facts = {
    paidOrderSeen: false,
    paymentLinks: new Set(paymentLinks),
    rules: rulesFor(agent.type),
  };
  const sources = new Set<string>();
  let handoff: Handoff | null = null;
  // Offering a search without sources would only waste a step.
  const tools = agent.tools.filter((t) => t !== 'searchKnowledge' || agent.knowledge.length > 0);

  const call = async ({ name, input }: ToolCall): Promise<ToolOutcome> => {
    if (name === TRANSFER.name && agent.audience === 'customers') {
      const parsed = handoffSchema.safeParse(input);
      if (!parsed.success) return { output: z.prettifyError(parsed.error), isError: true };
      handoff = parsed.data;
      return { output: { transferred: true }, isError: false };
    }
    // The model can name any tool. Only those the owner allowed are run.
    const allowed = tools.find((t) => t === name);
    if (!allowed) return { output: 'This tool does not exist.', isError: true };
    const parsed = TOOLS[allowed].input.safeParse(input);
    if (!parsed.success) return { output: z.prettifyError(parsed.error), isError: true };
    const result = await execute(allowed, parsed.data);
    if (!result.isError && showsPaidOrder(allowed, result.output)) facts.paidOrderSeen = true;
    if (!result.isError && allowed === 'generatePaymentLink') {
      const link = paymentLinkOf(result.output);
      if (link) facts.paymentLinks.add(link);
    }
    if (!result.isError && allowed === 'searchKnowledge') {
      const { passages } = result.output as { passages: { title: string }[] };
      for (const { title } of passages) sources.add(title);
    }
    return result;
  };

  try {
    const reply = await runAgent({
      provider,
      model: agent.model,
      system,
      history,
      signal: AbortSignal.timeout(RUN_TIMEOUT),
      tools: [
        ...tools.map((name) => ({
          name,
          description: TOOLS[name].description,
          parameters: toParameters(TOOLS[name].input),
        })),
        ...(agent.audience === 'customers' ? [TRANSFER] : []),
      ],
      execute: async (toolCall) => {
        const result = await call(toolCall);
        used.push({ name: toolCall.name.slice(0, 60), ok: !result.isError });
        return result;
      },
      review: (message) => reviewReply(message, facts),
      onUsage: (added) => {
        usage.input += added.input;
        usage.cachedInput += added.cachedInput;
        usage.output += added.output;
      },
    });
    return { reply, handoff };
  } finally {
    await AgentRunModel.updateOne(
      { businessId: agent.businessId, _id: run._id },
      {
        tools: used,
        sources: [...sources],
        inputTokens: usage.input,
        outputTokens: usage.output,
        costMicros: costMicros(agent.model, usage),
        durationMs: Date.now() - run.createdAt.getTime(),
      },
    );
  }
}

export async function getUsage(ctx: AppContext, businessId: Types.ObjectId): Promise<AiUsageDto> {
  const month = monthStart();
  const { plan } = await getAccess(businessId);
  const [totals] = await AgentRunModel.aggregate<Omit<AiUsageDto, 'budgetMicros'>>([
    { $match: { businessId, createdAt: { $gte: month } } },
    {
      $group: {
        _id: null,
        runs: { $sum: 1 },
        handedOff: { $sum: { $cond: [{ $eq: ['$status', 'handed_off'] }, 1, 0] } },
        costMicros: { $sum: '$costMicros' },
      },
    },
  ]);
  const [embeddings] = await EmbeddingChargeModel.aggregate<{ costMicros: number }>([
    { $match: { businessId, createdAt: { $gte: month } } },
    { $group: { _id: null, costMicros: { $sum: '$costMicros' } } },
  ]);
  return {
    runs: totals?.runs ?? 0,
    handedOff: totals?.handedOff ?? 0,
    costMicros: (totals?.costMicros ?? 0) + (embeddings?.costMicros ?? 0),
    budgetMicros: Math.round((plan?.aiBudgetUsd ?? ctx.env.AI_MONTHLY_BUDGET_USD) * 1_000_000),
  };
}

/** Why an agent may not work now, or null. */
export async function agentProblem(
  ctx: AppContext,
  { businessId, model }: Pick<Agent, 'businessId' | 'model'>,
): Promise<string | null> {
  const { aiPaused, disabledModels } = await getSettings();
  if (aiPaused) return 'AI agents are paused on the whole platform at the moment';
  if (disabledModels.includes(model)) return 'This AI model is switched off at the moment';
  const problem = await limitProblem(businessId, 'aiAnswers');
  if (problem) return problem;
  return (await isWithinBudget(ctx, businessId)) ? null : 'The AI budget for this month is used up';
}

export async function isWithinBudget(ctx: AppContext, businessId: Types.ObjectId) {
  const { costMicros: spent, budgetMicros } = await getUsage(ctx, businessId);
  return spent < budgetMicros;
}
