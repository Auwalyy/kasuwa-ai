import type { Env } from '../config/env.js';
import { GeminiEmbedder } from './gemini-embedder.js';

export interface Embeddings {
  /** One vector of length 1 for each text, in the same order. */
  vectors: number[][];
  tokens: number;
}

/** Turns text into vectors whose similarity reflects the meaning. */
export interface Embedder {
  /** Vectors of different models cannot be compared, so this is stored with each of them. */
  readonly model: string;
  /** US dollars per million tokens. */
  readonly price: number;
  documents(title: string, texts: string[], signal: AbortSignal): Promise<Embeddings>;
  query(text: string, signal: AbortSignal): Promise<Embeddings>;
}

/** Null without a key. Anthropic has no embeddings. Another provider only needs this interface. */
export const createEmbedder = (env: Env): Embedder | null =>
  env.GEMINI_API_KEY ? new GeminiEmbedder(env.GEMINI_API_KEY) : null;
