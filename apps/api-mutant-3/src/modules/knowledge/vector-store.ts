import type { ClientSession, Types } from 'mongoose';
import { mongo } from 'mongoose';
import { KnowledgeChunkModel } from './knowledge.model.js';

export interface VectorQuery {
  businessId: Types.ObjectId;
  sourceIds: Types.ObjectId[];
  model: string;
  vector: number[];
  limit: number;
}
export interface VectorMatch {
  sourceId: Types.ObjectId;
  text: string;
  score: number;
}
interface VectorSource {
  businessId: Types.ObjectId;
  sourceId: Types.ObjectId;
}

/** The only code that knows how vectors are stored and compared. Replace it to change the store. */
export interface VectorStore {
  replace(
    session: ClientSession,
    source: VectorSource,
    model: string,
    chunks: { text: string; vector: number[] }[],
  ): Promise<void>;
  remove(session: ClientSession, source: VectorSource): Promise<void>;
  count(businessId: Types.ObjectId, except: Types.ObjectId): Promise<number>;
  search(query: VectorQuery): Promise<VectorMatch[]>;
}

const { Binary } = mongo;

/**
 * Compares the question with every chunk of the chosen sources. This is exact, works on any
 * MongoDB, and is fast enough because the number of chunks per business is limited.
 */
export const mongoVectorStore: VectorStore = {
  async replace(session, source, model, chunks) {
    await mongoVectorStore.remove(session, source);
    await KnowledgeChunkModel.insertMany(
      chunks.map(({ text, vector }, position) => ({
        ...source,
        position,
        text,
        embeddingModel: model,
        embedding: Binary.fromFloat32Array(Float32Array.from(vector)),
      })),
      { session },
    );
  },
  async remove(session, { businessId, sourceId }) {
    await KnowledgeChunkModel.deleteMany({ businessId, sourceId }, { session });
  },
  count: (businessId, except) =>
    KnowledgeChunkModel.countDocuments({ businessId, sourceId: { $ne: except } }),
  async search({ businessId, sourceIds, model, vector, limit }) {
    const best: VectorMatch[] = [];
    const rows = KnowledgeChunkModel.find(
      { businessId, sourceId: { $in: sourceIds }, embeddingModel: model },
      'sourceId text embedding',
    )
      .lean()
      .cursor({ batchSize: 500 });
    for await (const { sourceId, text, embedding } of rows) {
      const values = (embedding as InstanceType<typeof Binary>).toFloat32Array();
      let score = 0;
      for (let i = 0; i < vector.length; i++) score += (vector[i] ?? 0) * (values[i] ?? 0);
      best.push({ sourceId, text, score });
      if (best.length > 50) best.sort((a, b) => b.score - a.score).splice(limit);
    }
    return best.sort((a, b) => b.score - a.score).slice(0, limit);
  },
};
