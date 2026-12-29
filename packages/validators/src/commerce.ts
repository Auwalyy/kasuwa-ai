import { FULFILMENT_STATUSES, ORDER_VIEWS, PAYMENT_STATUSES } from '@kasuwa/shared-types';
import { z } from 'zod';
import { emailSchema, objectIdSchema, optionalText, pageQuerySchema } from './common.js';

/** All amounts are whole numbers of the currency's minor unit, e.g. kobo. */
export const MAX_AMOUNT = 100_000_000_000;
const amount = z.number().int('Enter a valid amount').min(0).max(MAX_AMOUNT);

export const LANGUAGES = { en: 'English', pcm: 'Nigerian Pidgin', ha: 'Hausa' } as const;
export type LanguageCode = keyof typeof LANGUAGES;
const languageCodes = Object.keys(LANGUAGES) as [LanguageCode, ...LanguageCode[]];

export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'customer', 'lost'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

const customerFields = {
  name: z.string().trim().min(1, 'Enter a name').max(100),
  /** Converted to international format on the server, using the business's country. */
  phone: optionalText(30),
  email: z.preprocess((v) => (v === '' ? null : v), emailSchema.nullable()).optional(),
  location: optionalText(200),
  language: z.enum(languageCodes).optional(),
  leadStatus: z.enum(LEAD_STATUSES).optional(),
  tags: z.array(z.string().trim().toLowerCase().min(1).max(30)).max(20).optional(),
  optedOut: z.boolean().optional(),
};
const notEmpty = (value: object) => Object.keys(value).length > 0;
const NOT_EMPTY = 'Provide at least one field to update';

export const createCustomerSchema = z.object(customerFields);
export const updateCustomerSchema = z.object(customerFields).partial().refine(notEmpty, NOT_EMPTY);
export const customerNoteSchema = z.object({
  text: z.string().trim().min(1, 'Write a note').max(2000),
});
export const customerQuerySchema = pageQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  leadStatus: z.enum(LEAD_STATUSES).optional(),
  tag: z.string().trim().toLowerCase().max(30).optional(),
});

export const MAX_IMPORT_ROWS = 500;
/** Rows are validated one by one on the server, so that one bad row does not reject the rest. */
export const importSchema = z.object({
  rows: z
    .array(z.record(z.string().max(100), z.unknown()))
    .min(1)
    .max(MAX_IMPORT_ROWS),
});

const variantFields = {
  name: z.string().trim().min(1, 'Enter a name').max(100),
  sku: optionalText(60),
  price: amount,
  salePrice: amount.nullable().optional(),
};
const salePriceIsLower = (v: {
  price?: number | undefined;
  salePrice?: number | null | undefined;
}) => v.price == null || v.salePrice == null || v.salePrice < v.price;
const SALE_PRICE = { path: ['salePrice'], message: 'Must be lower than the price' };

export const createVariantSchema = z
  .object({ ...variantFields, quantity: z.number().int().min(0).max(1_000_000) })
  .refine(salePriceIsLower, SALE_PRICE);
export const updateVariantSchema = z
  .object(variantFields)
  .partial()
  .refine(notEmpty, NOT_EMPTY)
  .refine(salePriceIsLower, SALE_PRICE);

const productFields = {
  name: z.string().trim().min(1, 'Enter a name').max(200),
  description: optionalText(5000),
  category: optionalText(100),
  attributes: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(50),
        value: z.string().trim().min(1).max(200),
      }),
    )
    .max(30)
    .optional(),
};
export const createProductSchema = z.object({
  ...productFields,
  variants: z.array(createVariantSchema).min(1, 'Add at least one variant').max(100),
});
export const updateProductSchema = z.object(productFields).partial().refine(notEmpty, NOT_EMPTY);
export const productQuerySchema = pageQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'archived']).default('active'),
});
export const adjustStockSchema = z.object({
  change: z
    .number()
    .int('Enter a whole number')
    .min(-1_000_000)
    .max(1_000_000)
    .refine((n) => n !== 0, 'Enter a number other than 0'),
  reason: z.string().trim().min(2, 'Give a reason').max(200),
});

/** Chosen by the caller, once per intended change. Repeating a request changes nothing. */
const requestKey = z.string().min(16).max(100);
const reason = z.string().trim().min(2, 'Give a reason').max(500);

const deliveryFields = {
  deliveryAddress: optionalText(500),
  /** Only if someone else receives it. */
  deliveryContactName: optionalText(100),
  deliveryContactPhone: optionalText(30),
  deliveryInstructions: optionalText(500),
};
export const createOrderSchema = z.object({
  /** Chosen by the caller, once per intended order. Repeating a request returns the same order. */
  idempotencyKey: requestKey,
  customerId: objectIdSchema,
  items: z
    .array(z.object({ variantId: objectIdSchema, quantity: z.number().int().min(1).max(10_000) }))
    .min(1, 'Add at least one product')
    .max(50)
    .refine((items) => new Set(items.map((i) => i.variantId)).size === items.length, {
      message: 'Each product may appear once. Change its quantity instead.',
    }),
  discount: amount.default(0),
  deliveryFee: amount.default(0),
  ...deliveryFields,
  note: optionalText(1000),
  /** Where the customer asked for it. */
  conversationId: objectIdSchema.optional(),
});

export const ORDER_STATUSES = ['open', 'cancelled'] as const;
export const MANUAL_PAYMENT_METHODS = ['bank_transfer', 'cash', 'pos'] as const;

export const orderQuerySchema = pageQuerySchema.extend({
  number: z.coerce.number().int().positive().optional(),
  customerId: objectIdSchema.optional(),
  status: z.enum(ORDER_STATUSES).optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  fulfilmentStatus: z.enum(FULFILMENT_STATUSES).optional(),
  view: z.enum(ORDER_VIEWS).optional(),
});
/**
 * Without an amount, everything that is open. The order can be completed only once, so repeating
 * that is safe. A part could be recorded twice by accident, which is why it needs a key.
 */
const part = {
  amount: z.number().int('Enter a valid amount').min(1).max(MAX_AMOUNT).optional(),
  idempotencyKey: requestKey.optional(),
};
const partHasKey = (v: { amount?: number | undefined; idempotencyKey?: string | undefined }) =>
  v.amount === undefined || v.idempotencyKey !== undefined;
const PART_KEY = { path: ['idempotencyKey'], message: 'Needed together with an amount' };

export const recordPaymentSchema = z
  .object({
    ...part,
    method: z.enum(MANUAL_PAYMENT_METHODS),
    reference: optionalText(100),
    /** Confirms that one transfer pays for several orders. */
    sharedReference: z.boolean().default(false),
  })
  .refine(partHasKey, PART_KEY);
export const recordRefundSchema = z.object({ ...part, reason }).refine(partHasKey, PART_KEY);
export const orderReasonSchema = z.object({ reason });
export const updateFulfilmentSchema = z
  .object({
    status: z.enum(['processing', 'ready', 'shipped', 'delivery_failed', 'delivered']),
    courier: optionalText(100),
    trackingReference: optionalText(100),
    reason: reason.optional(),
  })
  .refine((v) => v.status !== 'delivery_failed' || v.reason, {
    path: ['reason'],
    message: 'Say why the delivery failed',
  });
export const updateDeliverySchema = z
  .object({ ...deliveryFields, deliveryFee: amount })
  .partial()
  .refine(notEmpty, NOT_EMPTY);
export const returnOrderSchema = z.object({
  idempotencyKey: requestKey,
  reason,
  /** False if the goods cannot be sold again. */
  restock: z.boolean(),
  items: z
    .array(z.object({ variantId: objectIdSchema, quantity: z.number().int().min(1).max(10_000) }))
    .min(1, 'Choose what came back')
    .max(50)
    .refine((items) => new Set(items.map((i) => i.variantId)).size === items.length, {
      message: 'Each product may appear once',
    }),
});

export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
export type CustomerQuery = z.infer<typeof customerQuerySchema>;
export type ImportInput = z.infer<typeof importSchema>;
export type CreateVariantInput = z.infer<typeof createVariantSchema>;
export type UpdateVariantInput = z.infer<typeof updateVariantSchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type ProductQuery = z.infer<typeof productQuerySchema>;
export type AdjustStockInput = z.infer<typeof adjustStockSchema>;
export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type OrderQuery = z.infer<typeof orderQuerySchema>;
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;
export type RecordRefundInput = z.infer<typeof recordRefundSchema>;
export type UpdateFulfilmentInput = z.infer<typeof updateFulfilmentSchema>;
export type UpdateDeliveryInput = z.infer<typeof updateDeliverySchema>;
export type ReturnOrderInput = z.infer<typeof returnOrderSchema>;
