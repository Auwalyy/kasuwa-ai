import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import { INDUSTRIES } from '@kasuwa/validators';

/** The tenant root: its _id is the businessId stored on every tenant-owned document. */
const businessSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    industry: { type: String, enum: INDUSTRIES, required: true },
    country: { type: String, required: true },
    city: { type: String, default: null },
    phone: { type: String, default: null },
    website: { type: String, default: null },
    description: { type: String, default: null },
    currency: { type: String, required: true },
    timezone: { type: String, required: true },
    onboardingCompletedAt: { type: Date, default: null },
    suspendedAt: { type: Date, default: null },
    suspendedReason: { type: String, default: null },
    /** Until then, the support of KASUWA AI may see technical details. Set by the business. */
    supportAccessUntil: { type: Date, default: null },
    /** An owner asked for the deletion. `sweepPrivacy` does it at this time. */
    deletionAt: { type: Date, default: null },
    messageMonths: { type: Number, default: null },
    lastOrderNumber: { type: Number, default: 0 },
    /** Incremented by every membership change so that concurrent changes conflict and retry. */
    membershipVersion: { type: Number, default: 0 },
  },
  { timestamps: true },
);
// For the sweep that deletes.
businessSchema.index(
  { deletionAt: 1 },
  { partialFilterExpression: { deletionAt: { $type: 'date' } } },
);

export type Business = InferSchemaType<typeof businessSchema>;
export type BusinessDocument = HydratedDocument<Business>;
export const BusinessModel = model('Business', businessSchema);
