import { Types } from 'mongoose';
import { AiProviderError } from '../../ai/provider.js';
import type { AppContext } from '../../context.js';
import { withTransaction } from '../../database/connection.js';
import { AppError } from '../../utils/errors.js';
import { isWithinBudget } from '../agents/run.js';
import { toChunks } from './chunk.js';
import { EmbeddingChargeModel, KnowledgeSourceModel } from './knowledge.model.js';
import { mongoVectorStore as store } from './vector-store.js';

const TIMEOUT = 120_000;
/** Longer than processing can take. Afterwards another process may take over. */
const LOCK = 180_000;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY = 30_000;
const MAX_CHUNKS_PER_BUSINESS = 3_000;
const SWEEP_LIMIT = 10;

export async function recordCharge(ctx: AppContext, businessId: Types.ObjectId, tokens: number) {
  if (!ctx.embedder) return;
  const { model, price } = ctx.embedder;
  await EmbeddingChargeModel.create({
    businessId,
    model,
    tokens,
    costMicros: Math.ceil(tokens * price),
  });
}

/** Starts soon. The work is stored in the source, so a restart does not lose it. */
export function scheduleProcessing(
  ctx: AppContext,
  businessId: Types.ObjectId,
  id: Types.ObjectId,
): void {
  ctx.background.run('process knowledge', () => processSource(ctx, businessId, id));
}

/** Resumes interrupted work, and renews sources after a change of the embedding model. */
export async function sweepKnowledge(ctx: AppContext): Promise<void> {
  if (!ctx.embedder) return;
  // crossTenant: only finds work. Each source is then handled within its own business.
  const outdated = await KnowledgeSourceModel.find(
    { status: 'ready', embeddingModel: { $ne: ctx.embedder.model } },
    'businessId',
    { crossTenant: true },
  )
    .limit(SWEEP_LIMIT)
    .lean();
  for (const { businessId, _id } of outdated) {
    await KnowledgeSourceModel.updateOne(
      { businessId, _id, status: 'ready' },
      { status: 'processing', attempts: 0, lockedUntil: null },
    );
  }
  // crossTenant: as above.
  const due = await KnowledgeSourceModel.find(
    {
      status: 'processing',
      $or: [{ lockedUntil: null }, { lockedUntil: { $lt: new Date() } }],
    },
    'businessId',
    { crossTenant: true },
  )
    .sort({ _id: 1 })
    .limit(SWEEP_LIMIT)
    .lean();
  for (const { businessId, _id } of due) await processSource(ctx, businessId, _id);
}

async function processSource(ctx: AppContext, businessId: Types.ObjectId, _id: Types.ObjectId) {
  const { embedder } = ctx;
  if (!embedder) return;
  const jobId = new Types.ObjectId();
  const now = Date.now();
  const source = await KnowledgeSourceModel.findOneAndUpdate(
    {
      businessId,
      _id,
      status: 'processing',
      $or: [{ lockedUntil: null }, { lockedUntil: { $lt: new Date(now) } }],
    },
    { jobId, lockedUntil: new Date(now + LOCK), $inc: { attempts: 1 } },
    { returnDocument: 'after' },
  ).lean();
  if (!source) return;
  // Both fail when the source was changed or deleted in the meantime.
  const mine = { businessId, _id, jobId };

  try {
    if (source.attempts > MAX_ATTEMPTS) throw new Error('Interrupted too often');
    const texts = toChunks(source.text);
    if ((await store.count(businessId, _id)) + texts.length > MAX_CHUNKS_PER_BUSINESS) {
      throw new AppError(409, 'LIMIT_REACHED', 'The knowledge base is full. Delete old sources.');
    }
    if (!(await isWithinBudget(ctx, businessId))) {
      throw new AppError(409, 'LIMIT_REACHED', 'The AI budget for this month is used up');
    }
    const { vectors, tokens } = await embedder.documents(
      source.title,
      texts,
      AbortSignal.timeout(TIMEOUT),
    );
    await recordCharge(ctx, businessId, tokens);
    await withTransaction(async (session) => {
      const updated = await KnowledgeSourceModel.updateOne(
        mine,
        {
          status: 'ready',
          error: null,
          embeddingModel: embedder.model,
          jobId: null,
          lockedUntil: null,
          attempts: 0,
        },
        { session },
      );
      if (updated.matchedCount === 0) return;
      const chunks = texts.map((text, i) => ({ text, vector: vectors[i] ?? [] }));
      await store.replace(session, { businessId, sourceId: _id }, embedder.model, chunks);
    });
  } catch (err) {
    ctx.logger.warn({ err, sourceId: _id.toString() }, 'Knowledge could not be processed');
    const transient = err instanceof AiProviderError && err.transient;
    if (transient && source.attempts < MAX_ATTEMPTS) {
      const lockedUntil = new Date(Date.now() + RETRY_DELAY * source.attempts);
      await KnowledgeSourceModel.updateOne(mine, { jobId: null, lockedUntil });
      return;
    }
    const known = err instanceof AppError || err instanceof AiProviderError;
    await KnowledgeSourceModel.updateOne(mine, {
      status: 'failed',
      error: known ? err.message : 'Something went wrong',
      jobId: null,
      lockedUntil: null,
    });
  }
}
