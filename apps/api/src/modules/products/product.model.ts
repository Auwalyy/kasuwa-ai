import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { tenantScoped } from '../../database/tenant-plugin.js';

const businessId = {
  type: Schema.Types.ObjectId,
  ref: 'Business',
  required: true,
  immutable: true,
} as const;

const productSchema = new Schema(
  {
    businessId,
    name: { type: String, required: true },
    description: { type: String, default: null },
    category: { type: String, default: null },
    attributes: {
      type: [
        new Schema(
          { name: { type: String, required: true }, value: { type: String, required: true } },
          { _id: false },
        ),
      ],
      default: [],
    },
    archivedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
productSchema.plugin(tenantScoped);
productSchema.index({ businessId: 1, archivedAt: 1, _id: -1 });

/**
 * The unit that is priced, stocked and sold. Every product has at least one. Variants are separate
 * documents, so stock can be changed atomically and SKUs can be unique within a business.
 */
const variantSchema = new Schema(
  {
    businessId,
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, immutable: true },
    name: { type: String, required: true },
    sku: { type: String, default: null },
    price: { type: Number, required: true, min: 0, validate: Number.isInteger },
    salePrice: { type: Number, default: null },
    quantity: { type: Number, required: true, min: 0, validate: Number.isInteger },
  },
  { timestamps: true },
);
variantSchema.plugin(tenantScoped);
variantSchema.index({ businessId: 1, productId: 1 });
variantSchema.index(
  { businessId: 1, sku: 1 },
  { unique: true, partialFilterExpression: { sku: { $type: 'string' } } },
);

/** Explains every stock change. The changes of a variant add up to its quantity. */
const stockMovementSchema = new Schema(
  {
    businessId,
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId: { type: Schema.Types.ObjectId, ref: 'Variant', required: true },
    change: { type: Number, required: true },
    reason: { type: String, required: true },
    actorName: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
stockMovementSchema.plugin(tenantScoped);
stockMovementSchema.index({ businessId: 1, productId: 1, _id: -1 });

export type Product = InferSchemaType<typeof productSchema> & { _id: Types.ObjectId };
export type Variant = InferSchemaType<typeof variantSchema> & { _id: Types.ObjectId };
export const ProductModel = model('Product', productSchema);
export const VariantModel = model('Variant', variantSchema);
export const StockMovementModel = model('StockMovement', stockMovementSchema);
