import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const id = (ref: string) => ({ type: Schema.Types.ObjectId, ref, required: true }) as const;

/** A promise to write to a customer at a certain time. Erased with the customer. */
const followUpSchema = new Schema(
  {
    businessId: { ...id('Business'), immutable: true },
    conversationId: { ...id('Conversation'), immutable: true },
    customerId: { ...id('Customer'), immutable: true },
    note: { type: String, required: true },
    dueAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ['scheduled', 'due', 'done', 'cancelled'],
      default: 'scheduled',
    },
    createdByName: { type: String, required: true },
    /** An agent may keep its own promises. Those of people are always left to people. */
    byAgent: { type: Boolean, required: true },
    /** Made by an automation. It then starts no other automation when it is due. */
    byAutomation: { type: Boolean, default: false },
  },
  { timestamps: true },
);
followUpSchema.plugin(tenantScoped);
followUpSchema.index({ businessId: 1, conversationId: 1, status: 1, dueAt: 1 });
followUpSchema.index({ businessId: 1, customerId: 1 });
followUpSchema.index({ businessId: 1, dueAt: 1 });
// For the sweep over all businesses.
followUpSchema.index({ dueAt: 1 }, { partialFilterExpression: { status: 'scheduled' } });

export type FollowUp = InferSchemaType<typeof followUpSchema> & { _id: Types.ObjectId };
export const FollowUpModel = model('FollowUp', followUpSchema);
