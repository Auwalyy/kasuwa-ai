import OpenAI from 'openai';
import type { Response, ResponseInputItem } from 'openai/resources/responses/responses';
import {
  AiProviderError,
  MAX_OUTPUT_TOKENS,
  MAX_RETRIES,
  REQUEST_TIMEOUT,
  isTransientStatus,
  type AiProvider,
  type GenerateRequest,
  type GenerateResult,
} from './provider.js';

const toParams = ({ model, system, history, turns, tools }: GenerateRequest) => ({
  model,
  instructions: system,
  max_output_tokens: MAX_OUTPUT_TOKENS,
  reasoning: { effort: 'low' as const },
  // Nothing is kept at OpenAI, so reasoning has to travel with the request.
  store: false,
  include: ['reasoning.encrypted_content' as const],
  tools: tools.map(({ name, description, parameters }) => ({
    type: 'function' as const,
    name,
    description,
    parameters,
    // The engine validates every input itself.
    strict: false,
  })),
  input: [
    ...history.map(({ role, text }) => ({ role, content: text })),
    ...turns.flatMap(({ raw, results }) => [
      ...(raw as ResponseInputItem[]),
      ...results.map(({ callId, output, isError }) => ({
        type: 'function_call_output' as const,
        call_id: callId,
        output: JSON.stringify(isError ? { error: output } : output),
      })),
    ]),
  ],
});

function parseArguments(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Validation rejects this and tells the model to correct it.
    return null;
  }
}

function toResult({ output, status, incomplete_details, usage }: Response): GenerateResult {
  if (status === 'failed') throw new AiProviderError('OpenAI could not answer', true);
  const parts = output.flatMap((item) => (item.type === 'message' ? item.content : []));
  const refused = parts.some((part) => part.type === 'refusal');
  return {
    text: parts
      .map((part) => (part.type === 'output_text' ? part.text : ''))
      .join('')
      .trim(),
    toolCalls: output.flatMap((item) =>
      item.type === 'function_call'
        ? [{ id: item.call_id, name: item.name, input: parseArguments(item.arguments) }]
        : [],
    ),
    stop:
      status === 'completed' && !refused
        ? 'complete'
        : incomplete_details?.reason === 'max_output_tokens'
          ? 'length'
          : 'blocked',
    usage: {
      input: usage?.input_tokens ?? 0,
      cachedInput: usage?.input_tokens_details?.cached_tokens ?? 0,
      output: usage?.output_tokens ?? 0,
    },
    raw: output,
  };
}

export class OpenAiProvider implements AiProvider {
  private readonly client: OpenAI;

  constructor(apiKey: string, fetcher?: typeof fetch) {
    this.client = new OpenAI({
      apiKey,
      timeout: REQUEST_TIMEOUT,
      maxRetries: MAX_RETRIES,
      ...(fetcher && { fetch: fetcher }),
    });
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    try {
      const { signal } = request;
      return toResult(await this.client.responses.create(toParams(request), { signal }));
    } catch (err) {
      request.signal.throwIfAborted();
      if (!(err instanceof OpenAI.APIError)) throw err;
      const status = err.status as number | undefined;
      throw new AiProviderError(
        `OpenAI answered with status ${status ?? 'none'}`,
        isTransientStatus(status),
      );
    }
  }
}
