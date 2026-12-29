import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const link = (ref: string) => ({ type: Schema.Types.ObjectId, ref, default: null }) as const;

/** Something for a person to do. Erased with the customer that it is about. */
const taskSchema = new Schema(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: 'Business',
      required: true,
      immutable: true,
    },
    title: { type: String, required: true },
    status: { type: String, enum: ['open', 'done'], default: 'open' },
    dueAt: { type: Date, default: null },
    assigneeId: link('User'),
    createdByName: { type: String, required: true },
    customerId: link('Customer'),
    conversationId: link('Conversation'),
    orderId: link('Order'),
    productId: link('Product'),
  },
  { timestamps: true },
);
taskSchema.plugin(tenantScoped);
taskSchema.index({ businessId: 1, status: 1, _id: -1 });
taskSchema.index({ businessId: 1, customerId: 1 });

export type Task = InferSchemaType<typeof taskSchema> & { _id: Types.ObjectId };
export const TaskModel = model('Task', taskSchema);
