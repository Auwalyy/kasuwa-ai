import { setTimeout as sleep } from 'node:timers/promises';

const VERSION = 'v27.0';
const BASE_URL = `https://graph.facebook.com/${VERSION}`;
const TIMEOUT = 10_000;
const MAX_RETRIES = 2;
const MAX_MEDIA_BYTES = 16 * 1024 * 1024;

/** Meta refused these before doing anything, and says to try again later. */
const TRANSIENT = new Set([2, 4, 80007, 130429, 131016, 131056, 133004]);
const ACCESS = new Set([0, 10, 190, 200]);

/** `code` is Meta's error code, or null if there was no understandable answer. */
export class GraphError extends Error {
  constructor(
    readonly code: number | null,
    detail: string,
    options?: ErrorOptions,
  ) {
    super(`WhatsApp request failed (${code ?? 'no code'}): ${detail}`, options);
    this.name = 'GraphError';
  }
  get isTransient() {
    return this.code !== null && TRANSIENT.has(this.code);
  }
  /** The token expired, was revoked or lacks permission. */
  get isAccess() {
    return this.code !== null && ACCESS.has(this.code);
  }
}

interface Call {
  token: string;
  body?: object;
  query?: Record<string, string>;
  signal?: AbortSignal;
}

/** Meta's official Graph API. Errors never contain the token or the content of a message. */
export class GraphApi {
  constructor(
    private readonly fetcher: typeof fetch = fetch,
    private readonly retryDelay = 1_000,
  ) {}

  /**
   * Repeats a request only when Meta clearly refused it. After a timeout nobody knows whether a
   * message went out, so that is left to a person.
   */
  async call(method: 'GET' | 'POST' | 'DELETE', path: string, call: Call): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once(method, path, call);
      } catch (err) {
        call.signal?.throwIfAborted();
        if (!(err instanceof GraphError && err.isTransient) || attempt >= MAX_RETRIES) throw err;
        await sleep(this.retryDelay * 3 ** attempt, undefined, {
          ...(call.signal && { signal: call.signal }),
        });
      }
    }
  }

  private async once(
    method: string,
    path: string,
    { token, body, query, signal }: Call,
  ): Promise<unknown> {
    let response: Response;
    let answer: { error?: { code?: unknown } } | null;
    try {
      response = await this.fetcher(
        `${BASE_URL}/${path}${query ? `?${new URLSearchParams(query).toString()}` : ''}`,
        {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body && { 'Content-Type': 'application/json' }),
          },
          ...(body && { body: JSON.stringify(body) }),
          redirect: 'error',
          signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT), ...(signal ? [signal] : [])]),
        },
      );
      answer = (await response.json()) as typeof answer;
    } catch (err) {
      throw new GraphError(null, 'no usable answer', { cause: err });
    }
    if (response.ok && !answer?.error) return answer;
    const code = answer?.error?.code;
    throw new GraphError(typeof code === 'number' ? code : null, `status ${response.status}`);
  }

  /** Downloads a file that a customer sent. Meta keeps them for a limited time. */
  async media(id: string, phoneNumberId: string, token: string): Promise<Buffer> {
    const info = (await this.call('GET', id, {
      token,
      query: { phone_number_id: phoneNumberId },
    })) as { url?: unknown; file_size?: unknown };
    const url = new URL(String(info.url));
    // The request carries the token, so it may only go to Meta.
    if (
      url.protocol !== 'https:' ||
      !/\.(fbsbx\.com|facebook\.com|whatsapp\.net)$/.test(url.hostname)
    )
      throw new GraphError(null, 'unexpected address of a file');
    if (Number(info.file_size) > MAX_MEDIA_BYTES) throw new GraphError(null, 'file too large');
    const response = await this.fetcher(url, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT * 3),
    });
    if (!response.ok || !response.body) throw new GraphError(null, `status ${response.status}`);
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of response.body) {
      size += (part as Uint8Array).length;
      if (size > MAX_MEDIA_BYTES) throw new GraphError(null, 'file too large');
      parts.push(part as Uint8Array);
    }
    return Buffer.concat(parts);
  }
}
