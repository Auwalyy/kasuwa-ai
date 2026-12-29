import type {
  ImportResultDto,
  Page,
  ProductDto,
  StockMismatchDto,
  StockMovementDto,
} from '@kasuwa/shared-types';
import {
  createProductSchema,
  type AdjustStockInput,
  type CreateProductInput,
  type CreateVariantInput,
  type ImportInput,
  type ProductQuery,
  type UpdateProductInput,
  type UpdateVariantInput,
} from '@kasuwa/validators';
import { Types, type ClientSession } from 'mongoose';
import { isDuplicateKeyError, withTransaction } from '../../database/connection.js';
import type { Actor, BusinessContext, TenantContext } from '../../middleware/request-types.js';
import { AppError, conflict, notFound } from '../../utils/errors.js';
import { contains, toPage } from '../../utils/query.js';
import { recordAudit, type AuditAction } from '../audit/audit.service.js';
import { startAutomations } from '../automations/start.js';
import type { UserDocument } from '../users/user.model.js';
import {
  ProductModel,
  StockMovementModel,
  VariantModel,
  type Product,
  type Variant,
} from './product.model.js';

/** With this many pieces or fewer, a variant is running out. */
export const LOW_STOCK = 5;

const MAX_VARIANTS = 100;

const toDto = (p: Product, variants: Variant[]): ProductDto => ({
  id: p._id.toString(),
  name: p.name,
  description: p.description ?? null,
  category: p.category ?? null,
  attributes: p.attributes.map(({ name, value }) => ({ name, value })),
  archived: p.archivedAt != null,
  variants: variants
    .filter((v) => v.productId.equals(p._id))
    .map((v) => ({
      id: v._id.toString(),
      name: v.name,
      sku: v.sku ?? null,
      price: v.price,
      salePrice: v.salePrice ?? null,
      quantity: v.quantity,
    })),
  createdAt: p.createdAt.toISOString(),
});

const duplicateSku = (err: unknown) =>
  isDuplicateKeyError(err) ? conflict('Another product already uses this SKU') : err;

export async function listProducts(
  { businessId }: BusinessContext,
  { cursor, limit, search, category, status }: ProductQuery,
): Promise<Page<ProductDto>> {
  const bySku = search
    ? await VariantModel.distinct('productId', { businessId, sku: contains(search) })
    : [];
  const rows = await ProductModel.find({
    businessId,
    archivedAt: status === 'archived' ? { $ne: null } : null,
    ...(cursor && { _id: { $lt: cursor } }),
    ...(category && { category }),
    ...(search && {
      $or: [{ name: contains(search) }, { category: contains(search) }, { _id: { $in: bySku } }],
    }),
  })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const variants = await VariantModel.find({
    businessId,
    productId: { $in: rows.map((p) => p._id) },
  })
    .sort({ _id: 1 })
    .lean();
  return toPage(rows, limit, (p) => toDto(p, variants));
}

export async function getProduct({ businessId }: BusinessContext, id: string): Promise<ProductDto> {
  const product = await ProductModel.findOne({ businessId, _id: id }).lean();
  if (!product) throw notFound('Product');
  const variants = await VariantModel.find({ businessId, productId: id }).sort({ _id: 1 }).lean();
  return toDto(product, variants);
}

interface Movement {
  businessId: Types.ObjectId;
  variant: Pick<Variant, '_id' | 'productId'>;
  change: number;
  reason: string;
  actor: Actor;
}

export async function recordMovement(
  session: ClientSession,
  { businessId, variant, change, reason, actor }: Movement,
) {
  await StockMovementModel.create(
    [
      {
        businessId,
        productId: variant.productId,
        variantId: variant._id,
        change,
        reason,
        actorName: actor.name,
      },
    ],
    { session },
  );
  if (change >= 0) return;
  const left = await VariantModel.findOne({ businessId, _id: variant._id }, null, {
    session,
  }).lean();
  // Only at the moment when it passes the limit, not with every sale after that.
  if (left && left.quantity <= LOW_STOCK && left.quantity - change > LOW_STOCK) {
    await startAutomations(session, 'low_stock', {
      businessId,
      productId: variant.productId,
      key: `stock:${new Types.ObjectId().toString()}`,
    });
  }
}

async function insertVariants(
  session: ClientSession,
  businessId: Types.ObjectId,
  productId: Types.ObjectId,
  inputs: CreateVariantInput[],
  actor: UserDocument,
) {
  for (const input of inputs) {
    const [variant] = await VariantModel.create([{ ...input, businessId, productId }], { session });
    if (variant && input.quantity > 0) {
      const change = input.quantity;
      await recordMovement(session, {
        businessId,
        variant,
        change,
        reason: 'Opening stock',
        actor,
      });
    }
  }
}

const audit = (
  session: ClientSession,
  businessId: Types.ObjectId,
  actor: UserDocument,
  action: AuditAction,
  targetId: Types.ObjectId,
  metadata: Record<string, unknown> = {},
) => recordAudit(session, { businessId, actor, action, targetType: 'product', targetId, metadata });

export async function createProduct(
  tenant: TenantContext,
  actor: UserDocument,
  { variants, ...fields }: CreateProductInput,
): Promise<ProductDto> {
  const { businessId } = tenant;
  try {
    const id = await withTransaction(async (session) => {
      const [product] = await ProductModel.create([{ ...fields, businessId }], { session });
      if (!product) throw new Error('Product was not created');
      await insertVariants(session, businessId, product._id, variants, actor);
      await audit(session, businessId, actor, 'product.created', product._id, {
        name: product.name,
      });
      return product._id;
    });
    return await getProduct(tenant, id.toString());
  } catch (err) {
    throw duplicateSku(err);
  }
}

/** Runs a change on an existing product and records it in the audit log. */
async function changeProduct(
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  action: AuditAction,
  update: object,
  metadata: Record<string, unknown> = {},
  work?: (session: ClientSession, product: Product) => Promise<void>,
): Promise<ProductDto> {
  const { businessId } = tenant;
  try {
    await withTransaction(async (session) => {
      const product = await ProductModel.findOneAndUpdate(
        { businessId, _id: id },
        { ...update, updatedAt: new Date() },
        { session, returnDocument: 'after', runValidators: true },
      ).lean();
      if (!product) throw notFound('Product');
      await work?.(session, product);
      await audit(session, businessId, actor, action, product._id, {
        name: product.name,
        ...metadata,
      });
    });
  } catch (err) {
    throw duplicateSku(err);
  }
  return getProduct(tenant, id);
}

export const updateProduct = (
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  input: UpdateProductInput,
) => changeProduct(tenant, actor, id, 'product.updated', input, { fields: Object.keys(input) });

/** Products are archived, not deleted, because past orders refer to them. */
export const archiveProduct = (tenant: TenantContext, actor: UserDocument, id: string) =>
  changeProduct(tenant, actor, id, 'product.archived', { archivedAt: new Date() });

export const restoreProduct = (tenant: TenantContext, actor: UserDocument, id: string) =>
  changeProduct(tenant, actor, id, 'product.restored', { archivedAt: null });

export const addVariant = (
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  input: CreateVariantInput,
) =>
  changeProduct(
    tenant,
    actor,
    id,
    'product.updated',
    {},
    { variantAdded: input.name },
    async (session, product) => {
      const { businessId } = tenant;
      const count = await VariantModel.countDocuments({ businessId, productId: id }, { session });
      if (count >= MAX_VARIANTS) {
        throw new AppError(409, 'LIMIT_REACHED', `A product can have ${MAX_VARIANTS} variants`);
      }
      await insertVariants(session, businessId, product._id, [input], actor);
    },
  );

export const updateVariant = (
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  variantId: string,
  input: UpdateVariantInput,
) =>
  changeProduct(
    tenant,
    actor,
    id,
    'product.updated',
    {},
    { variantId, ...input },
    async (session) => {
      const variant = await VariantModel.findOneAndUpdate(
        { businessId: tenant.businessId, productId: id, _id: variantId },
        input,
        { session, returnDocument: 'after', runValidators: true },
      ).lean();
      if (!variant) throw notFound('Variant');
      // Checked on the result, because a request may change only one of the two prices.
      if (variant.salePrice != null && variant.salePrice >= variant.price) {
        const message = 'Must be lower than the price';
        throw new AppError(400, 'VALIDATION_ERROR', `Sale price: ${message}`, [
          { path: 'salePrice', message },
        ]);
      }
    },
  );

/** Takes a change rather than a new total, so that sales made in the meantime are not undone. */
export async function adjustStock(
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  variantId: string,
  { change, reason }: AdjustStockInput,
): Promise<ProductDto> {
  const { businessId } = tenant;
  await withTransaction(async (session) => {
    const filter = { businessId, productId: id, _id: variantId };
    const variant = await VariantModel.findOneAndUpdate(
      { ...filter, quantity: { $gte: -change } },
      { $inc: { quantity: change } },
      { session },
    ).lean();
    if (!variant) {
      if (!(await VariantModel.exists(filter).session(session))) throw notFound('Variant');
      throw new AppError(409, 'OUT_OF_STOCK', 'There is less stock than you want to remove');
    }
    await recordMovement(session, { businessId, variant, change, reason, actor });
  });
  return getProduct(tenant, id);
}

export async function listMovements(
  tenant: TenantContext,
  productId: string,
): Promise<StockMovementDto[]> {
  const { businessId } = tenant;
  await getProduct(tenant, productId);
  const rows = await StockMovementModel.find({ businessId, productId })
    .sort({ _id: -1 })
    .limit(50)
    .lean();
  return rows.map((m) => ({
    id: m._id.toString(),
    variantId: m.variantId.toString(),
    change: m.change,
    reason: m.reason,
    actorName: m.actorName,
    createdAt: m.createdAt.toISOString(),
  }));
}

/** Each row becomes a product with one variant. */
export async function importProducts(
  tenant: TenantContext,
  actor: UserDocument,
  { rows }: ImportInput,
): Promise<ImportResultDto> {
  const result: ImportResultDto = { created: 0, errors: [] };
  for (const [index, { name, description, category, ...variant }] of rows.entries()) {
    try {
      const parsed = createProductSchema.safeParse({
        name,
        description,
        category,
        variants: [{ name: 'Default', ...variant }],
      });
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `${issue?.path.at(-1)?.toString()}: ${issue?.message}`,
        );
      }
      await createProduct(tenant, actor, parsed.data);
      result.created++;
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      result.errors.push({ row: index + 1, message: err.message });
    }
  }
  return result;
}

/**
 * Every change of stock is recorded together with the change itself, so the two always agree. A
 * difference means that something else wrote to the database.
 */
export const checkStock = ({ businessId }: TenantContext): Promise<StockMismatchDto[]> =>
  // One snapshot, so that a sale at this moment is not mistaken for a difference.
  withTransaction(async (session) => {
    const sums = await StockMovementModel.aggregate<{ _id: Types.ObjectId; recorded: number }>([
      { $match: { businessId } },
      { $group: { _id: '$variantId', recorded: { $sum: '$change' } } },
    ]).session(session);
    const recorded = new Map(sums.map((s) => [s._id.toString(), s.recorded]));
    const variants = await VariantModel.find({ businessId }, null, { session }).lean();
    const wrong = variants.filter((v) => (recorded.get(v._id.toString()) ?? 0) !== v.quantity);
    const found = await ProductModel.find(
      { businessId, _id: { $in: wrong.map((v) => v.productId) } },
      'name',
      { session },
    ).lean();
    const names = new Map(found.map((p) => [p._id.toString(), p.name]));
    return wrong.map((v) => {
      const name = names.get(v.productId.toString()) ?? 'Unknown product';
      return {
        productId: v.productId.toString(),
        variantId: v._id.toString(),
        name: v.name === 'Default' ? name : `${name}, ${v.name}`,
        quantity: v.quantity,
        recorded: recorded.get(v._id.toString()) ?? 0,
      };
    });
  });
