import type { KnowledgePassageDto } from '@kasuwa/shared-types';
import type { Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { AppError } from '../../utils/errors.js';
import { KnowledgeSourceModel } from './knowledge.model.js';
import { recordCharge } from './processing.js';
import { mongoVectorStore } from './vector-store.js';

const MAX_PASSAGES = 4;
const TIMEOUT = 15_000;
/**
 * In `npm run eval:search`, right answers scored 0.70 or more and unrelated text up to 0.64. This is
 * lower on purpose: the agent can ignore a passage too many, but not see one that is missing.
 */
export const MIN_SCORE = 0.6;

/** Finds the passages that best answer a question. Without `only`, it searches every source. */
export async function searchKnowledge(
  ctx: AppContext,
  businessId: Types.ObjectId,
  query: string,
  only?: Types.ObjectId[],
): Promise<KnowledgePassageDto[]> {
  const { embedder } = ctx;
  if (!embedder) throw new AppError(503, 'AI_UNAVAILABLE', 'Knowledge search is not set up');
  const sources = await KnowledgeSourceModel.find(
    { businessId, ...(only && { _id: { $in: only } }) },
    'title',
  ).lean();
  if (sources.length === 0) return [];
  const { vectors, tokens } = await embedder.query(query, AbortSignal.timeout(TIMEOUT));
  await recordCharge(ctx, businessId, tokens);
  const titles = new Map(sources.map((s) => [s._id.toString(), s.title]));
  const matches = await mongoVectorStore.search({
    businessId,
    sourceIds: sources.map((s) => s._id),
    model: embedder.model,
    vector: vectors[0] ?? [],
    limit: MAX_PASSAGES,
  });
  return matches
    .filter(({ score }) => score >= MIN_SCORE)
    .map(({ sourceId, text, score }) => ({
      sourceId: sourceId.toString(),
      title: titles.get(sourceId.toString()) ?? '',
      text,
      score: Math.round(score * 100) / 100,
    }));
}
