export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema of an object. */
  parameters: Record<string, unknown>;
}

export interface HistoryMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface ToolCall {
  id: string;
  name: string;
  /** Not validated yet. It comes from the model, so treat it as untrusted. */
  input: unknown;
}

export interface ToolResult {
  callId: string;
  name: string;
  output: unknown;
  isError: boolean;
}

/**
 * One model answer and the results of its tool calls. `raw` is the answer in the provider's own
 * format. It goes back unchanged, because it can carry signatures that the provider checks.
 */
export interface Turn {
  raw: unknown;
  results: ToolResult[];
}

export interface GenerateRequest {
  model: string;
  system: string;
  /** Starts and ends with the user. */
  history: HistoryMessage[];
  /** What happened since the last message in `history`. */
  turns: Turn[];
  tools: ToolDefinition[];
  signal: AbortSignal;
}

export interface TokenUsage {
  /** Includes cached tokens. */
  input: number;
  cachedInput: number;
  /** Includes thinking. */
  output: number;
}

export interface GenerateResult {
  text: string;
  toolCalls: ToolCall[];
  /** `blocked`: the provider refused. `length`: the answer was cut off. Neither may be used. */
  stop: 'complete' | 'blocked' | 'length';
  usage: TokenUsage;
  raw: unknown;
}

export interface AiProvider {
  generate(request: GenerateRequest): Promise<GenerateResult>;
}

/** `transient` failures, such as an overloaded provider, may be tried again later. */
export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly transient: boolean,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'AiProviderError';
  }
}

export const isTransientStatus = (status: number | undefined) =>
  status === undefined || status === 408 || status === 409 || status === 429 || status >= 500;

/** Enough for thinking and a short answer. */
export const MAX_OUTPUT_TOKENS = 4_000;
export const REQUEST_TIMEOUT = 30_000;
export const MAX_RETRIES = 2;
