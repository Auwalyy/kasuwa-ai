import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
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

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

interface Part {
  text?: string;
  thought?: boolean;
  functionCall?: { id?: string; name: string; args?: unknown };
}
interface Content {
  role: string;
  parts?: Part[];
}
interface GeminiResponse {
  candidates?: { content?: Content; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    cachedContentTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}

const toBody = ({ system, history, turns, tools }: GenerateRequest) => ({
  systemInstruction: { parts: [{ text: system }] },
  contents: [
    ...history.map(({ role, text }) => ({
      role: role === 'user' ? 'user' : 'model',
      parts: [{ text }],
    })),
    ...turns.flatMap(({ raw, results }) => [
      raw,
      {
        role: 'user',
        parts: results.map(({ callId, name, output, isError }) => ({
          functionResponse: {
            id: callId,
            name,
            response: isError ? { error: output } : { result: output },
          },
        })),
      },
    ]),
  ],
  tools: [
    {
      functionDeclarations: tools.map(({ name, description, parameters }) => ({
        name,
        description,
        parametersJsonSchema: parameters,
      })),
    },
  ],
  generationConfig: {
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    thinkingConfig: { thinkingLevel: 'low' },
  },
});

function toResult({
  candidates,
  promptFeedback,
  usageMetadata: u,
}: GeminiResponse): GenerateResult {
  const [candidate] = candidates ?? [];
  const parts = candidate?.content?.parts ?? [];
  const reason = candidate?.finishReason;
  if (reason === 'MALFORMED_FUNCTION_CALL') {
    throw new AiProviderError('Gemini produced an unreadable tool call', true);
  }
  // Every other reason, known or new, means that the answer must not be used.
  const stop =
    promptFeedback?.blockReason || !candidate
      ? 'blocked'
      : reason === 'STOP'
        ? 'complete'
        : reason === 'MAX_TOKENS'
          ? 'length'
          : 'blocked';
  return {
    text: parts
      .filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('')
      .trim(),
    toolCalls: parts.flatMap(({ functionCall: call }) =>
      call ? [{ id: call.id ?? randomUUID(), name: call.name, input: call.args ?? {} }] : [],
    ),
    stop,
    usage: {
      input: u?.promptTokenCount ?? 0,
      cachedInput: u?.cachedContentTokenCount ?? 0,
      output: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0),
    },
    raw: candidate?.content,
  };
}

interface GeminiCall {
  apiKey: string;
  fetcher: typeof fetch;
  retryDelay: number;
  /** Model and method. */
  path: string;
  body: unknown;
  signal: AbortSignal;
}

async function postOnce({ apiKey, fetcher, path, body, signal }: GeminiCall): Promise<unknown> {
  let response: Response;
  try {
    response = await fetcher(`${BASE_URL}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT)]),
    });
    if (response.ok) return await response.json();
  } catch (err) {
    throw new AiProviderError('Gemini could not be reached', true, { cause: err });
  }
  // The body can repeat parts of the request, so only the status is kept.
  await response.body?.cancel();
  throw new AiProviderError(
    `Gemini answered with status ${response.status}`,
    isTransientStatus(response.status),
  );
}

/** Tries again after transient failures, also when `read` finds the answer unusable. */
export async function postToGemini<T = unknown>(
  call: GeminiCall,
  read: (answer: unknown) => T = (answer) => answer as T,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return read(await postOnce(call));
    } catch (err) {
      call.signal.throwIfAborted();
      const retry = err instanceof AiProviderError && err.transient && attempt < MAX_RETRIES;
      if (!retry) throw err;
      await sleep(call.retryDelay * 2 ** attempt, undefined, { signal: call.signal });
    }
  }
}

export class GeminiProvider implements AiProvider {
  constructor(
    private readonly apiKey: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly retryDelay = 1_000,
  ) {}

  generate(request: GenerateRequest): Promise<GenerateResult> {
    const { apiKey, fetcher, retryDelay } = this;
    const { model, signal } = request;
    return postToGemini(
      {
        apiKey,
        fetcher,
        retryDelay,
        path: `${model}:generateContent`,
        body: toBody(request),
        signal,
      },
      (answer) => toResult(answer as GeminiResponse),
    );
  }
}
