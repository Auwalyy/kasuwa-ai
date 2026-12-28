import { PAYMENT_PROVIDERS } from '@kasuwa/shared-types';
import {
  FULFILMENT_STATUSES,
  MANUAL_PAYMENT_METHODS,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
} from '@kasuwa/validators';
import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const id = (ref: string) => ({ type: Schema.Types.ObjectId, ref, required: true }) as const;
const businessId = { ...id('Business'), immutable: true } as const;
const amount = {
  type: Number,
  required: true,
  min: 0,
  immutable: true,
  validate: Number.isSafeInteger,
} as const;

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
    deliveryFee: amount,
    total: amount,
    status: { type: String, enum: ORDER_STATUSES, default: 'open' },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'unpaid' },
    fulfilmentStatus: { type: String, enum: FULFILMENT_STATUSES, default: 'unfulfilled' },
    paidAt: { type: Date, default: null },
    /** Paid in the provider's test mode. No money was received, so it is not revenue. */
    testPayment: { type: Boolean, default: false },
    deliveryAddress: { type: String, default: null },
    note: { type: String, default: null },
  },
  { timestamps: true },
);
orderSchema.plugin(tenantScoped);
orderSchema.index({ businessId: 1, number: 1 }, { unique: true });
orderSchema.index({ businessId: 1, idempotencyKey: 1 }, { unique: true });
orderSchema.index({ businessId: 1, _id: -1 });
orderSchema.index({ businessId: 1, 'customer.id': 1, _id: -1 });
orderSchema.index({ businessId: 1, paymentStatus: 1, paidAt: -1 });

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
        'shipped',
        'delivered',
        'cancelled',
      ],
      required: true,
    },
    actorName: { type: String, required: true },
    detail: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
orderEventSchema.plugin(tenantScoped);
orderEventSchema.index({ businessId: 1, orderId: 1, _id: 1 });

/**
 * The payment that settled an order. `manual` means that a person confirmed it, and `provider` that
 * Paystack or Flutterwave did, so the two can never be confused. Money that did not settle an order,
 * such as a second payment, stays with its `PaymentAttempt`.
 */
const paymentSchema = new Schema(
  {
    businessId,
    orderId: id('Order'),
    source: { type: String, enum: ['manual', 'provider'], required: true },
    /** Only for `manual`. */
    method: { type: String, enum: [...MANUAL_PAYMENT_METHODS, null], default: null },
    provider: { type: String, enum: [...PAYMENT_PROVIDERS, null], default: null },
    reference: { type: String, default: null },
    amount,
    currency: { type: String, required: true },
    status: { type: String, enum: ['succeeded', 'refunded'], required: true },
    test: { type: Boolean, default: false },
    recordedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);
paymentSchema.plugin(tenantScoped);
// An order can be paid once, even if two people record it at the same moment.
paymentSchema.index({ businessId: 1, orderId: 1 }, { unique: true });
paymentSchema.index({ businessId: 1, _id: -1 });

export type Order = InferSchemaType<typeof orderSchema> & { _id: Types.ObjectId };
export type OrderEventType = InferSchemaType<typeof orderEventSchema>['type'];
export const OrderModel = model('Order', orderSchema);
export const OrderEventModel = model('OrderEvent', orderEventSchema);
export const PaymentModel = model('Payment', paymentSchema);
