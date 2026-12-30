import { FULFILMENT_STATUSES, PAYMENT_PROVIDERS, PAYMENT_STATUSES } from '@kasuwa/shared-types';
import { MANUAL_PAYMENT_METHODS, ORDER_STATUSES } from '@kasuwa/validators';
import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const id = (ref: string) => ({ type: Schema.Types.ObjectId, ref, required: true }) as const;
const businessId = { ...id('Business'), immutable: true } as const;
const changingAmount = {
  type: Number,
  required: true,
  min: 0,
  validate: Number.isSafeInteger,
} as const;
const amount = { ...changingAmount, immutable: true } as const;
const text = { type: String, default: null } as const;

/** Names and prices are copied at the time of sale. Later product changes do not affect orders. */
const orderSchema = new Schema(
  {
    businessId,
    number: { type: Number, required: true, immutable: true },
    idempotencyKey: { type: String, required: true, immutable: true },
    /** Detects a key that is reused for a different order. */
    requestHash: { type: String, required: true, immutable: true },
    customer: {
      type: new Schema(
        {
          id: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
          name: { type: String, required: true },
          phone: { type: String, default: null },
        },
        { _id: false, id: false },
      ),
      required: true,
    },
    items: {
      type: [
        new Schema(
          {
            productId: id('Product'),
            variantId: id('Variant'),
            name: { type: String, required: true },
            sku: { type: String, default: null },
            unitPrice: amount,
            quantity: { type: Number, required: true, min: 1 },
            returnedQuantity: { type: Number, default: 0, min: 0 },
            total: amount,
          },
          { _id: false },
        ),
      ],
      required: true,
    },
    currency: { type: String, required: true, immutable: true },
    subtotal: amount,
    discount: amount,
    /** Often agreed after the order, so it can change until the order is paid. */
    deliveryFee: changingAmount,
    total: changingAmount,
    /** Everything received, before refunds. */
    paidAmount: { ...changingAmount, default: 0 },
    refundedAmount: { ...changingAmount, default: 0 },
    status: { type: String, enum: ORDER_STATUSES, default: 'open' },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'unpaid' },
    fulfilmentStatus: { type: String, enum: FULFILMENT_STATUSES, default: 'unfulfilled' },
    paidAt: { type: Date, default: null },
    /** Paid in the provider's test mode. No money was received, so it is not revenue. */
    testPayment: { type: Boolean, default: false },
    deliveryAddress: text,
    deliveryContactName: text,
    deliveryContactPhone: text,
    deliveryInstructions: text,
    /** Entered by the team. No delivery company is connected. */
    courier: text,
    trackingReference: text,
    source: { type: String, enum: ['team', 'agent'], default: 'team', immutable: true },
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', default: null },
    note: { type: String, default: null },
  },
  { timestamps: true },
);
orderSchema.plugin(tenantScoped);
orderSchema.index({ businessId: 1, number: 1 }, { unique: true });
orderSchema.index({ businessId: 1, idempotencyKey: 1 }, { unique: true });
orderSchema.index({ businessId: 1, _id: -1 });
orderSchema.index({ businessId: 1, createdAt: 1 });
orderSchema.index({ businessId: 1, 'customer.id': 1, _id: -1 });
orderSchema.index({ businessId: 1, paymentStatus: 1, paidAt: -1 });
orderSchema.index({ businessId: 1, status: 1, fulfilmentStatus: 1, paymentStatus: 1 });

const orderEventSchema = new Schema(
  {
    businessId,
    orderId: id('Order'),
    type: {
      type: String,
      enum: [
        'created',
        'payment_link',
        'payment_recorded',
        'payment_confirmed',
        'payment_problem',
        'payment_resolved',
        'refund_recorded',
        'processing',
        'ready',
        'shipped',
        'delivery_failed',
        'delivered',
        'returned',
        'delivery_updated',
        'cancelled',
      ],
      required: true,
    },
    actorName: { type: String, required: true },
    detail: { type: String, default: null },
    /** The request that caused it, and what it asked for. A repeated one is recognised here. */
    requestKey: { type: String, default: null },
    requestHash: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
orderEventSchema.plugin(tenantScoped);
orderEventSchema.index({ businessId: 1, orderId: 1, _id: 1 });
// For reports.
orderEventSchema.index({ businessId: 1, createdAt: 1, type: 1 });
orderEventSchema.index(
  { businessId: 1, requestKey: 1 },
  { unique: true, partialFilterExpression: { requestKey: { $type: 'string' } } },
);

/**
 * Money that was credited to an order, or returned from it. `manual` means that a person confirmed
 * it, and `provider` that Paystack or Flutterwave did, so the two can never be confused. Money that
 * did not fit the order, such as a second payment, stays with its `PaymentAttempt`.
 */
const paymentSchema = new Schema(
  {
    businessId,
    orderId: id('Order'),
    kind: { type: String, enum: ['payment', 'refund'], required: true, immutable: true },
    source: { type: String, enum: ['manual', 'provider'], required: true },
    /** Only for `manual`. */
    method: { type: String, enum: [...MANUAL_PAYMENT_METHODS, null], default: null },
    provider: { type: String, enum: [...PAYMENT_PROVIDERS, null], default: null },
    reference: { type: String, default: null },
    amount,
    currency: { type: String, required: true },
    test: { type: Boolean, default: false },
    recordedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);
paymentSchema.plugin(tenantScoped);
paymentSchema.index({ businessId: 1, orderId: 1, _id: 1 });
// A payment at a provider can be credited once.
paymentSchema.index(
  { businessId: 1, provider: 1, reference: 1 },
  { unique: true, partialFilterExpression: { provider: { $type: 'string' } } },
);
paymentSchema.index({ businessId: 1, reference: 1 });
paymentSchema.index({ businessId: 1, _id: -1 });
paymentSchema.index({ businessId: 1, createdAt: 1 });

export type Order = InferSchemaType<typeof orderSchema> & { _id: Types.ObjectId };
export type PaymentEntry = InferSchemaType<typeof paymentSchema>;
export type OrderEventType = InferSchemaType<typeof orderEventSchema>['type'];
export const OrderModel = model('Order', orderSchema);
export const OrderEventModel = model('OrderEvent', orderEventSchema);
export const PaymentModel = model('Payment', paymentSchema);
