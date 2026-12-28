import type { ProductDto } from '@kasuwa/shared-types';
import { Types } from 'mongoose';
import type { BusinessContext } from '../../middleware/request-types.js';
import { contains } from '../../utils/query.js';
import { OrderModel } from '../orders/order.model.js';
import { ProductModel, VariantModel } from './product.model.js';
import { getProduct } from './product.service.js';

const PERIOD = 90 * 86_400_000;
const MAX_CANDIDATES = 200;
const MAX_WORDS = 6;

interface Wish {
  /** Plain words, such as "red dress". */
  wants: string | null;
  /** Highest price of one piece, in the minor unit. */
  maxPrice: number | null;
  /** Looks for what other customers bought together with this product. */
  withProductId: string | null;
  limit: number;
}
export interface Recommendation {
  product: ProductDto;
  reason: 'bought together' | 'popular' | 'fits the request' | 'available';
}

/** How often each product was ordered lately, also together with a certain product. */
async function countSales(businessId: Types.ObjectId, withProductId: string | null) {
  const rows = await OrderModel.aggregate<{ _id: Types.ObjectId; orders: number }>([
    {
      $match: {
        businessId,
        status: 'open',
        createdAt: { $gte: new Date(Date.now() - PERIOD) },
        ...(withProductId && { 'items.productId': new Types.ObjectId(withProductId) }),
      },
    },
    { $project: { products: { $setUnion: ['$items.productId'] } } },
    { $unwind: '$products' },
    { $group: { _id: '$products', orders: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [r._id.toString(), r.orders]));
}

/**
 * Suggests products that are in stock and within the budget. The order follows how well they match
 * the words, then what customers really bought. Nothing here is guessed by a model.
 */
export async function recommend(
  tenant: BusinessContext,
  { wants, maxPrice, withProductId, limit }: Wish,
): Promise<Recommendation[]> {
  const { businessId } = tenant;
  const words = [...new Set((wants ?? '').toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [])]
    .slice(0, MAX_WORDS)
    // "dresses" should find "dress".
    .map((word) => contains(word.length > 4 ? word.replace(/(?:es|s)$/, '') : word));
  const [together, sales, affordable] = await Promise.all([
    withProductId ? countSales(businessId, withProductId) : new Map<string, number>(),
    countSales(businessId, null),
    VariantModel.distinct('productId', {
      businessId,
      quantity: { $gt: 0 },
      ...(maxPrice !== null && {
        $expr: { $lte: [{ $ifNull: ['$salePrice', '$price'] }, maxPrice] },
      }),
    }),
  ]);
  const products = await ProductModel.find({
    businessId,
    archivedAt: null,
    _id: { $in: affordable },
    ...(words.length > 0 && {
      $or: words.flatMap((word) => [
        { name: word },
        { category: word },
        { description: word },
        { 'attributes.value': word },
      ]),
    }),
  })
    .sort({ _id: -1 })
    .limit(MAX_CANDIDATES)
    .lean();
  const ranked = products
    .filter((p) => p._id.toString() !== withProductId)
    .map((p) => {
      const id = p._id.toString();
      const text = [p.name, p.category, p.description, ...p.attributes.map((a) => a.value)].join(
        '\n',
      );
      return {
        id,
        matches: words.filter((word) => word.test(text)).length,
        together: together.get(id) ?? 0,
        sales: sales.get(id) ?? 0,
      };
    })
    .toSorted((a, b) => b.together - a.together || b.matches - a.matches || b.sales - a.sales)
    .slice(0, limit);
  return Promise.all(
    ranked.map(async ({ id, ...score }) => {
      const product = await getProduct(tenant, id);
      const variants = product.variants.filter(
        (v) => v.quantity > 0 && (maxPrice === null || (v.salePrice ?? v.price) <= maxPrice),
      );
      const reason =
        score.together > 0
          ? 'bought together'
          : score.matches > 0
            ? 'fits the request'
            : score.sales > 0
              ? 'popular'
              : 'available';
      return { product: { ...product, variants }, reason };
    }),
  );
}
