import { PAYMENT_PROBLEMS, PAYMENT_PROVIDERS } from '@kasuwa/shared-types';
import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const id = (ref: string) => ({ type: Schema.Types.ObjectId, ref, required: true }) as const;
const businessId = { ...id('Business'), immutable: true } as const;
const provider = { type: String, enum: PAYMENT_PROVIDERS, required: true } as const;
const mode = { type: String, enum: ['test', 'live'], required: true } as const;

/** The business's own account at a provider. Money goes there directly, never through KASUWA AI. */
const accountSchema = new Schema(
  {
    businessId,
    provider: { ...provider, immutable: true },
    mode,
    /** Encrypted, see `SecretBox`. */
    secretKey: { type: String, required: true },
    /** Encrypted. Proves that a webhook comes from the provider. */
    webhookSecret: { type: String, default: null },
    /** Latest request that was proven to be from the provider. */
    lastWebhookAt: { type: Date, default: null },
    error: { type: String, default: null },
  },
  { timestamps: true },
);
accountSchema.plugin(tenantScoped);
accountSchema.index({ businessId: 1, provider: 1 }, { unique: true });

/**
 * The address where a customer can pay one order. It stays the same however often they try. The
 * token only lets someone see the amount and pay it, so it is stored as it is, to be shown again.
 */
const linkSchema = new Schema(
  {
    businessId,
    orderId: { ...id('Order'), immutable: true },
    token: { type: String, required: true, immutable: true },
    provider,
    createdByName: { type: String, required: true },
  },
  { timestamps: true },
);
linkSchema.plugin(tenantScoped);
linkSchema.index({ businessId: 1, orderId: 1 }, { unique: true });
linkSchema.index({ token: 1 }, { unique: true });

/** One visit to the provider's payment page. Its ID is part of the reference at the provider. */
const attemptSchema = new Schema(
  {
    businessId,
    orderId: { ...id('Order'), immutable: true },
    provider: { ...provider, immutable: true },
    mode: { ...mode, immutable: true },
    reference: { type: String, required: true, immutable: true },
    /** What was still to be paid. */
    amount: { type: Number, required: true, immutable: true, validate: Number.isSafeInteger },
    currency: { type: String, required: true, immutable: true },
    url: { type: String, default: null },
    /** `paid`: the provider received money, whether or not it settled the order. */
    status: { type: String, enum: ['open', 'failed', 'paid'], default: 'open' },
    receivedAmount: { type: Number, default: null },
    receivedCurrency: { type: String, default: null },
    /** How much of it counts towards the order. */
    creditedAmount: { type: Number, default: 0 },
    problem: { type: String, enum: [...PAYMENT_PROBLEMS, null], default: null },
    problemAt: { type: Date, default: null },
    /** When a person dealt with the problem. */
    resolvedAt: { type: Date, default: null },
    checks: { type: Number, default: 0 },
    checkedAt: { type: Date, default: null },
    /** When the provider is asked again. It is the work queue for missed webhooks. */
    nextCheckAt: { type: Date, default: null },
  },
  { timestamps: true },
);
attemptSchema.plugin(tenantScoped);
attemptSchema.index({ reference: 1 }, { unique: true });
attemptSchema.index({ businessId: 1, orderId: 1, _id: -1 });
attemptSchema.index(
  { businessId: 1, resolvedAt: 1, _id: -1 },
  { partialFilterExpression: { problem: { $type: 'string' } } },
);
// For the sweep over all businesses.
attemptSchema.index(
  { nextCheckAt: 1 },
  { partialFilterExpression: { nextCheckAt: { $type: 'date' } } },
);

type WithId<T> = T & { _id: Types.ObjectId };
export type PaymentAccount = WithId<InferSchemaType<typeof accountSchema>>;
export type PaymentLink = WithId<InferSchemaType<typeof linkSchema>>;
export type PaymentAttempt = WithId<InferSchemaType<typeof attemptSchema>>;
export const PaymentAccountModel = model('PaymentAccount', accountSchema);
export const PaymentLinkModel = model('PaymentLink', linkSchema);
export const PaymentAttemptModel = model('PaymentAttempt', attemptSchema);
