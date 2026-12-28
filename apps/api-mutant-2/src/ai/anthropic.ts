import Anthropic from '@anthropic-ai/sdk';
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

const toParams = ({
  model,
  system,
  history,
  turns,
  tools,
}: GenerateRequest): Anthropic.MessageCreateParamsNonStreaming => ({
  model,
  system,
  max_tokens: MAX_OUTPUT_TOKENS,
  output_config: { effort: 'low' },
  tools: tools.map(({ name, description, parameters }) => ({
    name,
    description,
    input_schema: parameters as Anthropic.Tool.InputSchema,
  })),
  messages: [
    ...history.map(({ role, text }) => ({ role, content: text })),
    ...turns.flatMap(({ raw, results }): Anthropic.MessageParam[] => [
      { role: 'assistant', content: raw as Anthropic.ContentBlockParam[] },
      {
        role: 'user',
        content: results.map(({ callId, output, isError }) => ({
          type: 'tool_result',
          tool_use_id: callId,
          content: JSON.stringify(output),
          is_error: isError,
        })),
      },
    ]),
  ],
});

/**
 * Refused requests are not repeated on another model: the engine hands the conversation to a person,
 * and the cost is always that of the chosen model.
 */
function toResult({ content, stop_reason, usage }: Anthropic.Message): GenerateResult {
  if (stop_reason === 'schema_enforcement_failed') {
    throw new AiProviderError('Claude produced an unreadable tool call', true);
  }
  return {
    text: content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('')
      .trim(),
    toolCalls: content.flatMap((block) =>
      block.type === 'tool_use' ? [{ id: block.id, name: block.name, input: block.input }] : [],
    ),
    stop:
      stop_reason === 'end_turn' || stop_reason === 'tool_use'
        ? 'complete'
        : stop_reason === 'max_tokens'
          ? 'length'
          : 'blocked',
    usage: {
      input:
        usage.input_tokens +
        (usage.cache_read_input_tokens ?? 0) +
        (usage.cache_creation_input_tokens ?? 0),
      cachedInput: usage.cache_read_input_tokens ?? 0,
      output: usage.output_tokens,
    },
    raw: content,
  };
}

export class AnthropicProvider implements AiProvider {
  private readonly client: Anthropic;

  constructor(apiKey: string, fetcher?: typeof fetch) {
    this.client = new Anthropic({
      apiKey,
      timeout: REQUEST_TIMEOUT,
      maxRetries: MAX_RETRIES,
      ...(fetcher && { fetch: fetcher }),
    });
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    try {
      const { signal } = request;
      return toResult(await this.client.messages.create(toParams(request), { signal }));
    } catch (err) {
      request.signal.throwIfAborted();
      if (!(err instanceof Anthropic.APIError)) throw err;
      const status = err.status as number | undefined;
      throw new AiProviderError(
        `Claude answered with status ${status ?? 'none'}`,
        isTransientStatus(status),
      );
    }
  }
}
