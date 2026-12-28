import { z } from 'zod';
import {
  AiProviderError,
  type AiProvider,
  type GenerateRequest,
  type TokenUsage,
  type ToolCall,
  type ToolDefinition,
  type ToolResult,
  type Turn,
} from './provider.js';

const MAX_STEPS = 8;
const MAX_TOOL_CALLS = 16;
const MAX_CORRECTIONS = 2;

export const INTENTS = [
  'greeting',
  'product_question',
  'purchase',
  'order_status',
  'delivery',
  'payment',
  'complaint',
  'other',
] as const;

const replySchema = z.object({
  message: z.string().trim().min(1).max(4000),
  language: z.enum(['en', 'pcm', 'ha', 'other']),
  intent: z.enum(INTENTS),
});

export interface AgentReply {
  message: string;
  language: string | null;
  intent: string | null;
}

/** JSON Schema for tool parameters. Use `.nullable()`, not `.optional()`: OpenAI prefers it. */
export function toParameters(schema: z.ZodType): Record<string, unknown> {
  const parameters = z.toJSONSchema(schema, { io: 'input' });
  delete parameters.$schema;
  return parameters;
}

const RESPOND: ToolDefinition = {
  name: 'respond',
  description:
    'Send your message to the person. Always finish with this tool, called alone. language is the ' +
    'language of their latest message: en English, pcm Nigerian Pidgin, ha Hausa.',
  parameters: toParameters(replySchema),
};

/** The agent cannot finish by itself, so a person has to take over. The message is safe to show. */
export class AgentStopped extends Error {}

export interface AgentRequest extends Pick<
  GenerateRequest,
  'model' | 'system' | 'history' | 'signal'
> {
  provider: AiProvider;
  tools: ToolDefinition[];
  /** Must validate the input. Resolves with an error result instead of throwing. */
  execute: (call: ToolCall) => Promise<Pick<ToolResult, 'output' | 'isError'>>;
  /** Returns what is wrong with a reply, or null. */
  review: (message: string) => string | null;
  /** Called after every request, so that costs are known even if a later step fails. */
  onUsage: (usage: TokenUsage) => void;
}

const failure = (output: string) => ({ output, isError: true });

/** Runs the model until it has a reply. It knows nothing about businesses, customers or storage. */
export async function runAgent(request: AgentRequest): Promise<AgentReply> {
  const { provider, model, system, history, signal, execute, review, onUsage } = request;
  const tools = [...request.tools, RESPOND];
  const turns: Turn[] = [];
  let calls = 0;
  let corrections = 0;

  /** A reply that passes the review ends the run. Otherwise the model hears what to change. */
  const judge = (message: string) => {
    const problem = review(message);
    if (problem && ++corrections > MAX_CORRECTIONS) {
      throw new AgentStopped('The agent could not write a reply that follows the rules');
    }
    return problem;
  };

  for (let step = 0; step < MAX_STEPS; step++) {
    const answer = await provider.generate({ model, system, history, turns, tools, signal });
    onUsage(answer.usage);
    if (answer.stop === 'blocked') throw new AgentStopped('The AI provider declined to answer');
    if (answer.stop === 'length') throw new AgentStopped('The answer was too long');

    const { toolCalls, text, raw } = answer;
    const [first] = toolCalls;
    if (!first) {
      // Some models answer directly. That is a valid reply without language and intent.
      if (!text) throw new AiProviderError('The model returned an empty answer', true);
      if (judge(text)) throw new AgentStopped('The agent could not write a suitable reply');
      return { message: text, language: null, intent: null };
    }

    const results: ToolResult[] = [];
    for (const call of toolCalls) {
      let result: Pick<ToolResult, 'output' | 'isError'>;
      if (call.name !== RESPOND.name) {
        if (++calls > MAX_TOOL_CALLS) throw new AgentStopped('The agent needed too many steps');
        signal.throwIfAborted();
        result = await execute(call);
      } else if (toolCalls.length > 1) {
        result = failure('Not sent. Read the results of the other tools first, then respond.');
      } else {
        const reply = replySchema.safeParse(call.input);
        if (!reply.success) result = failure(`Not sent. ${z.prettifyError(reply.error)}`);
        else {
          const problem = judge(reply.data.message);
          if (!problem) return reply.data;
          result = failure(`Not sent. ${problem}`);
        }
      }
      results.push({ callId: call.id, name: call.name, ...result });
    }
    turns.push({ raw, results });
  }
  throw new AgentStopped('The agent needed too many steps');
}
