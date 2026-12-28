import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const businessId = {
  type: Schema.Types.ObjectId,
  ref: 'Business',
  required: true,
  immutable: true,
} as const;

const sourceSchema = new Schema(
  {
    businessId,
    title: { type: String, required: true },
    kind: { type: String, enum: ['file', 'text'], required: true, immutable: true },
    text: { type: String, required: true },
    /** Prevents the same content from being added twice. */
    textHash: { type: String, required: true },
    status: { type: String, enum: ['processing', 'ready', 'failed'], default: 'processing' },
    error: { type: String, default: null },
    embeddingModel: { type: String, default: null },
    /** Processing is stored here, so that a restart does not lose it. */
    jobId: { type: Schema.Types.ObjectId, default: null },
    lockedUntil: { type: Date, default: null },
    attempts: { type: Number, default: 0 },
  },
  { timestamps: true },
);
sourceSchema.plugin(tenantScoped);
sourceSchema.index({ businessId: 1, _id: -1 });
sourceSchema.index({ businessId: 1, textHash: 1 }, { unique: true });
sourceSchema.index({ status: 1, lockedUntil: 1 });

const chunkSchema = new Schema({
  businessId,
  sourceId: { type: Schema.Types.ObjectId, ref: 'KnowledgeSource', required: true },
  position: { type: Number, required: true },
  text: { type: String, required: true },
  embeddingModel: { type: String, required: true },
  /** A BSON vector of 32-bit floats, a format that Atlas Vector Search can index too. */
  embedding: { type: Schema.Types.Mixed, required: true },
});
chunkSchema.plugin(tenantScoped);
chunkSchema.index({ businessId: 1, sourceId: 1, position: 1 }, { unique: true });

/** Cost of turning text into vectors. Kept when a source is deleted, because it was still spent. */
const chargeSchema = new Schema(
  {
    businessId,
    model: { type: String, required: true },
    tokens: { type: Number, required: true },
    costMicros: { type: Number, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
chargeSchema.plugin(tenantScoped);
chargeSchema.index({ businessId: 1, createdAt: -1 });

export type KnowledgeSource = InferSchemaType<typeof sourceSchema> & { _id: Types.ObjectId };
export const KnowledgeSourceModel = model('KnowledgeSource', sourceSchema);
export const KnowledgeChunkModel = model('KnowledgeChunk', chunkSchema);
export const EmbeddingChargeModel = model('EmbeddingCharge', chargeSchema);
