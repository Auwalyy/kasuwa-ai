import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const link = (ref: string) => ({ type: Schema.Types.ObjectId, ref, default: null }) as const;
const id = (ref: string) => ({ type: Schema.Types.ObjectId, ref, required: true }) as const;

/** One per person, so that everyone reads their own. Erased with the customer it is about. */
const notificationSchema = new Schema({
  businessId: { ...id('Business'), immutable: true },
  userId: { ...id('User'), immutable: true },
  text: { type: String, required: true },
  source: { type: String, required: true },
  readAt: { type: Date, default: null },
  customerId: link('Customer'),
  conversationId: link('Conversation'),
  orderId: link('Order'),
  productId: link('Product'),
  automationId: link('Automation'),
  createdAt: { type: Date, default: Date.now, immutable: true, expires: 90 * 86_400 },
});
notificationSchema.plugin(tenantScoped);
notificationSchema.index({ businessId: 1, userId: 1, readAt: 1, _id: -1 });
notificationSchema.index({ businessId: 1, customerId: 1 });

export type Notification = InferSchemaType<typeof notificationSchema> & { _id: Types.ObjectId };
export const NotificationModel = model('Notification', notificationSchema);
