import type {
  OrderDetailDto,
  OrderDto,
  OrderItemDto,
  Page,
  SalesSummaryDto,
} from '@kasuwa/shared-types';
import type { CreateOrderInput, OrderQuery, RecordPaymentInput } from '@kasuwa/validators';
import { createHash } from 'node:crypto';
import type { ClientSession, Types } from 'mongoose';
import { isDuplicateKeyError, withTransaction } from '../../database/connection.js';
import type { Actor, BusinessContext, TenantContext } from '../../middleware/request-types.js';
import { AppError, notFound } from '../../utils/errors.js';
import { toPage } from '../../utils/query.js';
import { recordAudit, type AuditAction } from '../audit/audit.service.js';
import { BusinessModel } from '../businesses/business.model.js';
import { ConversationModel } from '../conversations/conversation.model.js';
import { CustomerModel } from '../customers/customer.model.js';
import { ProductModel, VariantModel } from '../products/product.model.js';
import { recordMovement } from '../products/product.service.js';
import type { UserDocument } from '../users/user.model.js';
import {
  OrderEventModel,
  OrderModel,
  PaymentModel,
  type Order,
  type OrderEventType,
} from './order.model.js';

const SUMMARY_DAYS = 30;

const toDto = (o: Order): OrderDto => ({
  id: o._id.toString(),
  number: o.number,
  customer: {
    id: o.customer.id?.toString() ?? null,
    name: o.customer.name,
    phone: o.customer.phone ?? null,
  },
  items: o.items.map((i) => ({
    productId: i.productId.toString(),
    variantId: i.variantId.toString(),
    name: i.name,
    sku: i.sku ?? null,
    unitPrice: i.unitPrice,
    quantity: i.quantity,
    total: i.total,
  })),
  currency: o.currency,
  subtotal: o.subtotal,
  discount: o.discount,
  deliveryFee: o.deliveryFee,
  total: o.total,
  status: o.status,
  paymentStatus: o.paymentStatus,
  testPayment: o.testPayment,
  fulfilmentStatus: o.fulfilmentStatus,
  deliveryAddress: o.deliveryAddress ?? null,
  note: o.note ?? null,
  createdAt: o.createdAt.toISOString(),
});

export async function listOrders(
  { businessId }: BusinessContext,
  { cursor, limit, customerId, ...filters }: OrderQuery,
): Promise<Page<OrderDto>> {
  const rows = await OrderModel.find({
    businessId,
    ...filters,
    ...(customerId && { 'customer.id': customerId }),
    ...(cursor && { _id: { $lt: cursor } }),
  })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  return toPage(rows, limit, toDto);
}

export async function getOrder(
  { businessId }: BusinessContext,
  id: string,
): Promise<OrderDetailDto> {
  const order = await OrderModel.findOne({ businessId, _id: id }).lean();
  if (!order) throw notFound('Order');
  const events = await OrderEventModel.find({ businessId, orderId: id }).sort({ _id: 1 }).lean();
  return {
    ...toDto(order),
    events: events.map((e) => ({
      id: e._id.toString(),
      type: e.type,
      actorName: e.actorName,
      detail: e.detail ?? null,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}

export const recordEvent = (
  session: ClientSession,
  businessId: Types.ObjectId,
  orderId: Types.ObjectId,
  type: OrderEventType,
  actor: Actor,
  detail: string | null = null,
) =>
  OrderEventModel.create([{ businessId, orderId, type, actorName: actor.name, detail }], {
    session,
  });

interface OrderLine extends Omit<OrderItemDto, 'productId' | 'variantId'> {
  productId: Types.ObjectId;
  variantId: Types.ObjectId;
}

/** Takes the items out of stock and returns order lines with the current names and prices. */
async function reserveItems(
  session: ClientSession,
  { businessId }: BusinessContext,
  actor: Actor,
  items: CreateOrderInput['items'],
  orderNumber: number,
) {
  const lines: OrderLine[] = [];
  for (const { variantId, quantity } of items) {
    const variant = await VariantModel.findOne({ businessId, _id: variantId }, null, {
      session,
    }).lean();
    const product =
      variant &&
      (await ProductModel.findOne({ businessId, _id: variant.productId, archivedAt: null }, null, {
        session,
      }).lean());
    if (!variant || !product) throw notFound('Product');
    const name = variant.name === 'Default' ? product.name : `${product.name}, ${variant.name}`;

    // The stock check and the change are one atomic operation, so stock cannot go below zero.
    const reserved = await VariantModel.updateOne(
      { businessId, _id: variant._id, quantity: { $gte: quantity } },
      { $inc: { quantity: -quantity } },
      { session },
    );
    if (reserved.modifiedCount === 0) {
      throw new AppError(409, 'OUT_OF_STOCK', `Only ${variant.quantity} of ${name} left in stock`);
    }
    await recordMovement(session, {
      businessId,
      variant,
      change: -quantity,
      reason: `Order #${orderNumber}`,
      actor,
    });
    const unitPrice = variant.salePrice ?? variant.price;
    lines.push({
      productId: product._id,
      variantId: variant._id,
      name,
      sku: variant.sku ?? null,
      unitPrice,
      quantity,
      total: unitPrice * quantity,
    });
  }
  return lines;
}

/** Returns the order made earlier with this key, if the request is the same. */
async function findRepeated(businessId: Types.ObjectId, key: string, requestHash: string) {
  const existing = await OrderModel.findOne({ businessId, idempotencyKey: key }).lean();
  if (existing && existing.requestHash !== requestHash) {
    throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'This key was used for a different order');
  }
  return existing;
}

export async function createOrder(
  tenant: BusinessContext,
  actor: Actor,
  input: CreateOrderInput,
): Promise<OrderDetailDto> {
  const { businessId, currency } = tenant;
  const { idempotencyKey, customerId, items, discount, deliveryFee, deliveryAddress, note } = input;
  const requestHash = createHash('sha256')
    .update(
      JSON.stringify([
        customerId,
        items,
        discount,
        deliveryFee,
        deliveryAddress ?? null,
        note ?? null,
      ]),
    )
    .digest('hex');

  const repeated = await findRepeated(businessId, idempotencyKey, requestHash);
  if (repeated) return getOrder(tenant, repeated._id.toString());

  try {
    const orderId = await withTransaction(async (session) => {
      // Writing to the customer makes a simultaneous deletion conflict instead of missing the order.
      const customer = await CustomerModel.findOneAndUpdate(
        { businessId, _id: customerId },
        { updatedAt: new Date() },
        { session },
      ).lean();
      if (!customer) throw notFound('Customer');
      const business = await BusinessModel.findByIdAndUpdate(
        businessId,
        { $inc: { lastOrderNumber: 1 } },
        { session, returnDocument: 'after' },
      ).orFail();
      const number = business.lastOrderNumber;

      const lines = await reserveItems(session, tenant, actor, items, number);
      const subtotal = lines.reduce((sum, line) => sum + line.total, 0);
      if (discount > subtotal) {
        const message = 'The discount is larger than the order';
        throw new AppError(400, 'VALIDATION_ERROR', message, [{ path: 'discount', message }]);
      }
      const [order] = await OrderModel.create(
        [
          {
            businessId,
            number,
            idempotencyKey,
            requestHash,
            customer: { id: customer._id, name: customer.name, phone: customer.phone },
            items: lines,
            currency,
            subtotal,
            discount,
            deliveryFee,
            total: subtotal - discount + deliveryFee,
            deliveryAddress,
            note,
          },
        ],
        { session },
      );
      if (!order) throw new Error('Order was not created');
      await recordEvent(session, businessId, order._id, 'created', actor);
      return order._id;
    });
    return await getOrder(tenant, orderId.toString());
  } catch (err) {
    // The same request arrived twice at once. The other one succeeded, so return its order. It may
    // also have taken the last stock or conflicted in other ways, hence the check on any failure.
    if (isDuplicateKeyError(err) || (err instanceof AppError && err.code === 'OUT_OF_STOCK')) {
      const winner = await findRepeated(businessId, idempotencyKey, requestHash);
      if (winner) return getOrder(tenant, winner._id.toString());
    }
    throw err;
  }
}

interface Transition {
  /** The state the order must be in. It is part of the update, so concurrent changes cannot both win. */
  from: {
    status?: Order['status'];
    paymentStatus?: Order['paymentStatus'] | { $ne: Order['paymentStatus'] };
    fulfilmentStatus?: Order['fulfilmentStatus'] | { $ne: Order['fulfilmentStatus'] };
  };
  set: Partial<Pick<Order, 'status' | 'paymentStatus' | 'fulfilmentStatus' | 'paidAt'>>;
  event: OrderEventType;
  detail?: string | null;
  audit?: AuditAction;
  refusal: string;
  work?: (session: ClientSession, order: Order) => Promise<void>;
}

async function transition(
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  { from, set, event, detail, audit, refusal, work }: Transition,
): Promise<OrderDetailDto> {
  const { businessId } = tenant;
  await withTransaction(async (session) => {
    const order = await OrderModel.findOneAndUpdate({ businessId, _id: id, ...from }, set, {
      session,
      returnDocument: 'after',
    }).lean();
    if (!order) {
      if (!(await OrderModel.exists({ businessId, _id: id }).session(session))) {
        throw notFound('Order');
      }
      throw new AppError(409, 'INVALID_STATE', refusal);
    }
    await work?.(session, order);
    await recordEvent(session, businessId, order._id, event, actor, detail);
    if (audit) {
      await recordAudit(session, {
        businessId,
        actor,
        action: audit,
        targetType: 'order',
        targetId: order._id,
        metadata: { number: order.number, total: order.total },
      });
    }
  });
  return getOrder(tenant, id);
}

/** Records the full amount as received, on the word of the person recording it. */
export const recordPayment = (
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  { method, reference }: RecordPaymentInput,
) =>
  transition(tenant, actor, id, {
    from: { status: 'open', paymentStatus: 'unpaid' },
    set: { paymentStatus: 'paid', paidAt: new Date() },
    event: 'payment_recorded',
    detail: [method.replace('_', ' '), reference].filter(Boolean).join(', '),
    audit: 'order.payment_recorded',
    refusal: 'Only open, unpaid orders can be marked as paid',
    work: async (session, order) => {
      const { businessId } = tenant;
      if (order.customer.id) {
        await CustomerModel.updateOne(
          { businessId, _id: order.customer.id },
          { leadStatus: 'customer' },
          { session },
        );
      }
      await PaymentModel.create(
        [
          {
            businessId: tenant.businessId,
            orderId: order._id,
            source: 'manual',
            method,
            reference,
            amount: order.total,
            currency: order.currency,
            status: 'succeeded',
            recordedBy: actor._id,
          },
        ],
        { session },
      );
    },
  });

/** Records that the money was returned. It does not move money. */
export const recordRefund = (
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  reason: string,
) =>
  transition(tenant, actor, id, {
    from: { paymentStatus: 'paid' },
    set: { paymentStatus: 'refunded' },
    event: 'refund_recorded',
    detail: reason,
    audit: 'order.refund_recorded',
    refusal: 'Only paid orders can be refunded',
    work: async (session, order) => {
      await PaymentModel.updateOne(
        { businessId: tenant.businessId, orderId: order._id },
        { status: 'refunded' },
        { session },
      );
    },
  });

export const updateFulfilment = (
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  status: 'shipped' | 'delivered',
) =>
  transition(tenant, actor, id, {
    from: {
      status: 'open',
      fulfilmentStatus: status === 'shipped' ? 'unfulfilled' : { $ne: 'delivered' },
    },
    set: { fulfilmentStatus: status },
    event: status,
    refusal: `This order cannot be marked as ${status}`,
  });

/** Returns the items to stock. */
export const cancelOrder = (
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  reason: string,
) =>
  transition(tenant, actor, id, {
    from: { status: 'open', fulfilmentStatus: 'unfulfilled', paymentStatus: { $ne: 'paid' } },
    set: { status: 'cancelled' },
    event: 'cancelled',
    detail: reason,
    audit: 'order.cancelled',
    refusal: 'Only open orders that are not shipped can be cancelled. Refund a paid order first.',
    work: async (session, order) => {
      const { businessId } = tenant;
      for (const { variantId, productId, quantity } of order.items) {
        await VariantModel.updateOne(
          { businessId, _id: variantId },
          { $inc: { quantity } },
          { session },
        );
        await recordMovement(session, {
          businessId,
          variant: { _id: variantId, productId },
          change: quantity,
          reason: `Order #${order.number} cancelled`,
          actor,
        });
      }
    },
  });

export async function getSalesSummary({
  businessId,
  currency,
}: BusinessContext): Promise<SalesSummaryDto> {
  const since = new Date(Date.now() - SUMMARY_DAYS * 86_400_000);
  const [orders, paid, unpaidOrders, newCustomers, openConversations, unreadConversations] =
    await Promise.all([
      OrderModel.countDocuments({ businessId, status: 'open', createdAt: { $gte: since } }),
      OrderModel.aggregate<{ revenue: number }>([
        {
          $match: {
            businessId,
            paymentStatus: 'paid',
            paidAt: { $gte: since },
            testPayment: { $ne: true },
          },
        },
        { $group: { _id: null, revenue: { $sum: '$total' } } },
      ]),
      OrderModel.countDocuments({ businessId, status: 'open', paymentStatus: 'unpaid' }),
      CustomerModel.countDocuments({ businessId, createdAt: { $gte: since } }),
      ConversationModel.countDocuments({ businessId, status: 'open' }),
      ConversationModel.countDocuments({ businessId, status: 'open', unreadCount: { $gt: 0 } }),
    ]);
  return {
    days: SUMMARY_DAYS,
    currency,
    orders,
    revenue: paid[0]?.revenue ?? 0,
    unpaidOrders,
    newCustomers,
    openConversations,
    unreadConversations,
  };
}
