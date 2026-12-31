import { INVOICE_STATUSES } from '@kasuwa/shared-types';
import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const id = (ref: string) => ({ type: Schema.Types.ObjectId, ref, required: true }) as const;
const businessId = { ...id('Business'), immutable: true } as const;
const limit = { type: Number, default: null } as const;
const amount = { type: Number, required: true, min: 0, validate: Number.isSafeInteger } as const;

/** Offers of the platform. They belong to no business, and administrators change them. */
const planSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, immutable: true },
    name: { type: String, required: true },
    description: { type: String, default: '' },
    /** Per month in kobo. Null means on request. */
    price: { type: Number, default: null },
    currency: { type: String, required: true, default: 'NGN' },
    limits: {
      type: new Schema(
        { aiAnswers: limit, automationRuns: limit, members: limit, documents: limit },
        { _id: false },
      ),
      required: true,
    },
    aiBudgetUsd: { type: Number, default: null },
    visible: { type: Boolean, default: true },
    position: { type: Number, default: 0 },
  },
  { timestamps: true },
);

/** What cannot be read from the paid invoices. A business without one has made no choice yet. */
const subscriptionSchema = new Schema(
  {
    businessId,
    /** Set by an administrator. Otherwise the length of the trial follows from the settings. */
    trialEndsAt: { type: Date, default: null },
    /** The owner does not want to go on after the time that is paid for. */
    cancelledAt: { type: Date, default: null },
    /** Reminders that were sent, so that each is sent once. */
    notices: { type: [String], default: [] },
    /** Incremented whenever paid time changes, so that two such changes conflict and one repeats. */
    version: { type: Number, default: 0 },
  },
  { timestamps: true },
);
subscriptionSchema.plugin(tenantScoped);
subscriptionSchema.index({ businessId: 1 }, { unique: true });

/** One purchase of time. Paid ones decide which plan a business has, see `access.ts`. */
const invoiceSchema = new Schema(
  {
    businessId,
    number: { type: Number, default: null },
    planId: { ...id('Plan'), immutable: true },
    planName: { type: String, required: true, immutable: true },
    months: { type: Number, required: true, immutable: true },
    amount: { ...amount, immutable: true },
    credit: { ...amount, immutable: true, default: 0 },
    /** The price without the credit, at the time of the purchase. */
    fullPrice: { ...amount, immutable: true },
    /** The paid time on which the credit was based. */
    basis: { type: String, default: '', immutable: true },
    currency: { type: String, required: true, immutable: true },
    source: { type: String, enum: ['paystack', 'manual'], required: true, immutable: true },
    mode: { type: String, enum: ['test', 'live'], required: true, immutable: true },
    reference: { type: String, required: true, immutable: true },
    url: { type: String, default: null },
    status: { type: String, enum: INVOICE_STATUSES, default: 'open' },
    receivedAmount: { type: Number, default: null },
    /** Set when paid. An upgrade ends the time of the earlier plan sooner. */
    from: { type: Date, default: null },
    until: { type: Date, default: null },
    paidAt: { type: Date, default: null },
    createdByName: { type: String, required: true },
    /** Set when the business is deleted. */
    businessName: { type: String, default: null },
    checks: { type: Number, default: 0 },
    nextCheckAt: { type: Date, default: null },
  },
  { timestamps: true },
);
invoiceSchema.plugin(tenantScoped);
invoiceSchema.index({ reference: 1 }, { unique: true });
invoiceSchema.index({ businessId: 1, _id: -1 });
invoiceSchema.index({ status: 1, _id: -1 });
invoiceSchema.index(
  { number: 1 },
  { unique: true, partialFilterExpression: { number: { $type: 'number' } } },
);
invoiceSchema.index(
  { nextCheckAt: 1 },
  { partialFilterExpression: { nextCheckAt: { $type: 'date' } } },
);

type WithId<T> = T & { _id: Types.ObjectId };
export type Plan = WithId<InferSchemaType<typeof planSchema>>;
export type Subscription = WithId<InferSchemaType<typeof subscriptionSchema>>;
export type Invoice = WithId<InferSchemaType<typeof invoiceSchema>>;
export const PlanModel = model('Plan', planSchema);
export const SubscriptionModel = model('Subscription', subscriptionSchema);
export const InvoiceModel = model('Invoice', invoiceSchema);
