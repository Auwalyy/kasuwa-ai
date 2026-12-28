import { createHash } from 'node:crypto';
import type { Embedder } from '../src/ai/embedder.js';

const SIZE = 256;
const COMMON = new Set(
  'a an and the is are do does you your we our of to in for it i how what'.split(' '),
);

/** Texts that share words are similar. This needs no model and always gives the same result. */
function embed(text: string): number[] {
  const vector = new Array<number>(SIZE).fill(0);
  for (const word of text.toLowerCase().match(/[a-z]{2,}/g) ?? []) {
    if (COMMON.has(word)) continue;
    const slot = createHash('md5').update(word.slice(0, 5)).digest().readUInt16BE() % SIZE;
    vector[slot] = 1;
  }
  // Real models also give unrelated texts a similarity well above zero.
  const length = Math.hypot(...vector) || 1;
  return [Math.sqrt(0.5), ...vector.map((x) => (x / length) * Math.sqrt(0.5))];
}

export const fakeEmbedder = (): Embedder & { failure: Error | null; requests: string[] } => ({
  model: 'fake-embedding',
  price: 0.2,
  failure: null,
  requests: [],
  async documents(_title, texts) {
    this.requests.push(...texts);
    if (this.failure) throw this.failure;
    return { vectors: texts.map(embed), tokens: 100 * texts.length };
  },
  async query(text) {
    this.requests.push(text);
    if (this.failure) throw this.failure;
    return { vectors: [embed(text)], tokens: 10 };
  },
});
