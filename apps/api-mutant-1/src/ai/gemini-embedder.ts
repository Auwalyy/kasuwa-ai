import { z } from 'zod';
import type { Embedder, Embeddings } from './embedder.js';
import { postToGemini } from './gemini.js';
import { AiProviderError } from './provider.js';

const DIMENSIONS = 768;
const BATCH = 50;

const responseSchema = z.object({
  embeddings: z.array(z.object({ values: z.array(z.number()).length(DIMENSIONS) })),
  usageMetadata: z.object({ promptTokenCount: z.number() }).optional(),
});

export class GeminiEmbedder implements Embedder {
  readonly model = 'gemini-embedding-2';
  readonly price = 0.2;

  constructor(
    private readonly apiKey: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly retryDelay = 1_000,
  ) {}

  // Google's documented formats for this model. It ignores the older `taskType` field.
  documents(title: string, texts: string[], signal: AbortSignal) {
    return this.embed(
      texts.map((text) => `title: ${title} | text: ${text}`),
      signal,
    );
  }
  query(text: string, signal: AbortSignal) {
    return this.embed([`task: question answering | query: ${text}`], signal);
  }

  private async embed(texts: string[], signal: AbortSignal): Promise<Embeddings> {
    const vectors: number[][] = [];
    let tokens = 0;
    for (let i = 0; i < texts.length; i += BATCH) {
      const batch = texts.slice(i, i + BATCH);
      const parsed = responseSchema.safeParse(
        await postToGemini({
          apiKey: this.apiKey,
          fetcher: this.fetcher,
          retryDelay: this.retryDelay,
          path: `${this.model}:batchEmbedContents`,
          body: {
            requests: batch.map((text) => ({
              model: `models/${this.model}`,
              content: { parts: [{ text }] },
              outputDimensionality: DIMENSIONS,
            })),
          },
          signal,
        }),
      );
      if (!parsed.success || parsed.data.embeddings.length !== batch.length) {
        throw new AiProviderError('Gemini returned unusable embeddings', false);
      }
      vectors.push(...parsed.data.embeddings.map((e) => e.values));
      tokens += parsed.data.usageMetadata?.promptTokenCount ?? 0;
    }
    return { vectors, tokens };
  }
}
