import { BUYING_TIMES } from '@kasuwa/shared-types';
import { LANGUAGES, LEAD_STATUSES } from '@kasuwa/validators';
import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const businessId = {
  type: Schema.Types.ObjectId,
  ref: 'Business',
  required: true,
  immutable: true,
} as const;

const customerSchema = new Schema(
  {
    businessId,
    name: { type: String, required: true },
    /** International format. With email, this is how duplicates are recognised. */
    phone: { type: String, default: null },
    email: { type: String, default: null },
    location: { type: String, default: null },
    language: { type: String, enum: Object.keys(LANGUAGES), default: 'en' },
    leadStatus: { type: String, enum: LEAD_STATUSES, default: 'new' },
    tags: { type: [String], default: [] },
    /** Does not want automatic messages. */
    optedOut: { type: Boolean, default: false },
    /** What an agent learned about what the customer wants to buy. */
    interest: {
      type: new Schema(
        {
          wants: { type: String, required: true },
          budget: { type: Number, default: null },
          timing: { type: String, enum: BUYING_TIMES, required: true },
          updatedAt: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
  },
  { timestamps: true },
);
customerSchema.plugin(tenantScoped);
customerSchema.index(
  { businessId: 1, phone: 1 },
  { unique: true, partialFilterExpression: { phone: { $type: 'string' } } },
);
customerSchema.index(
  { businessId: 1, email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: 'string' } } },
);
customerSchema.index({ businessId: 1, _id: -1 });

const noteSchema = new Schema(
  {
    businessId,
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    text: { type: String, required: true },
    authorName: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
noteSchema.plugin(tenantScoped);
noteSchema.index({ businessId: 1, customerId: 1, _id: -1 });

export type Customer = InferSchemaType<typeof customerSchema> & { _id: Types.ObjectId };
export const CustomerModel = model('Customer', customerSchema);
export const CustomerNoteModel = model('CustomerNote', noteSchema);
