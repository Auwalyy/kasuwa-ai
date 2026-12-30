import {
  FULFILMENT_STEPS,
  NOT_SHIPPED,
  ORDER_VIEWS,
  type AutomationTrigger,
  type FulfilmentStatus,
  type OperationsDto,
  type OrderDetailDto,
  type OrderDto,
  type OrderItemDto,
  type OrderView,
  type Page,
  type SalesSummaryDto,
} from '@kasuwa/shared-types';
import type {
  CreateOrderInput,
  OrderQuery,
  RecordPaymentInput,
  RecordRefundInput,
  ReturnOrderInput,
  UpdateDeliveryInput,
  UpdateFulfilmentInput,
} from '@kasuwa/validators';
import { createHash } from 'node:crypto';
import type { ClientSession, Types } from 'mongoose';
import { isDuplicateKeyError, withTransaction } from '../../database/connection.js';
import type { Actor, BusinessContext, TenantContext } from '../../middleware/request-types.js';
import { AppError, notFound } from '../../utils/errors.js';
import { money } from '../../utils/money.js';
import { toPage } from '../../utils/query.js';
import { recordAudit, type AuditAction } from '../audit/audit.service.js';
import { startAutomations } from '../automations/start.js';
import { BusinessModel } from '../businesses/business.model.js';
import { ConversationModel } from '../conversations/conversation.model.js';
import { CustomerModel } from '../customers/customer.model.js';
import { PaymentAttemptModel } from '../payments/payment.model.js';
import { ProductModel, VariantModel } from '../products/product.model.js';
import { recordMovement } from '../products/product.service.js';
import { periodOf } from '../reports/period.js';
import type { UserDocument } from '../users/user.model.js';
import { balanceOf, isPayable } from './balance.js';
import {
  OrderEventModel,
  OrderModel,
  PaymentModel,
  type Order,
  type OrderEventType,
  type PaymentEntry,
} from './order.model.js';

const SUMMARY_DAYS = 30;
/** An unpaid order keeps its goods from other customers, so someone should look at it. */
const OLD_AFTER = 48 * 3_600_000;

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
    returnedQuantity: i.returnedQuantity,
    total: i.total,
  })),
  currency: o.currency,
  subtotal: o.subtotal,
  discount: o.discount,
  deliveryFee: o.deliveryFee,
  total: o.total,
  status: o.status,
  paymentStatus: o.paymentStatus,
  paidAmount: o.paidAmount,
  refundedAmount: o.refundedAmount,
  balance: balanceOf(o),
  testPayment: o.testPayment,
  fulfilmentStatus: o.fulfilmentStatus,
  deliveryAddress: o.deliveryAddress ?? null,
  deliveryContact: { name: o.deliveryContactName ?? null, phone: o.deliveryContactPhone ?? null },
  deliveryInstructions: o.deliveryInstructions ?? null,
  courier: o.courier ?? null,
  trackingReference: o.trackingReference ?? null,
  source: o.source,
  conversationId: o.conversationId?.toString() ?? null,
  note: o.note ?? null,
  createdAt: o.createdAt.toISOString(),
});

const OPEN_PAYMENT = { $in: ['unpaid', 'partially_paid'] as const };
/** The same filters count the orders on the overview and list them, so both always agree. */
const viewFilter = (view: OrderView) => {
  const filters = {
    to_pack: { paymentStatus: 'paid', fulfilmentStatus: { $in: ['unfulfilled', 'processing'] } },
    to_ship: { fulfilmentStatus: 'ready' },
    delivery_failed: { fulfilmentStatus: 'delivery_failed' },
    to_collect: { fulfilmentStatus: 'delivered', paymentStatus: OPEN_PAYMENT },
    part_paid: {
      paymentStatus: 'partially_paid',
      fulfilmentStatus: { $nin: ['delivered', 'returned'] },
    },
    unpaid_old: {
      paymentStatus: 'unpaid',
      fulfilmentStatus: { $in: NOT_SHIPPED },
      createdAt: { $lt: new Date(Date.now() - OLD_AFTER) },
    },
  } as const satisfies Record<OrderView, object>;
  return { status: 'open' as const, ...filters[view] };
};

export async function listOrders(
  { businessId }: BusinessContext,
  { cursor, limit, customerId, view, ...filters }: OrderQuery,
): Promise<Page<OrderDto>> {
  const rows = await OrderModel.find({
    businessId,
    ...filters,
    // Combined, so that a view cannot be widened by another filter.
    ...(view && { $and: [viewFilter(view)] }),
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
  request: { requestKey?: string; requestHash?: string } = {},
) =>
  OrderEventModel.create(
    [{ businessId, orderId, type, actorName: actor.name, detail, ...request }],
    { session },
  );

/** Each of these happens once to an order, so the names make up the key. */
export const announceOrder = (
  session: ClientSession,
  { businessId, _id, customer }: Pick<Order, 'businessId' | '_id' | 'customer'>,
  triggers: AutomationTrigger[],
) =>
  startAutomations(session, triggers, {
    businessId,
    key: `${triggers.join()}:${_id.toString()}`,
    orderId: _id,
    customerId: customer.id,
  });

/** The changes that automations can wait for. */
const TRIGGERS: Partial<Record<OrderEventType, AutomationTrigger>> = {
  shipped: 'order_shipped',
  delivery_failed: 'order_delivery_failed',
  delivered: 'order_delivered',
  cancelled: 'order_cancelled',
};

interface OrderLine extends Omit<OrderItemDto, 'productId' | 'variantId' | 'returnedQuantity'> {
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
  source: Order['source'] = 'team',
): Promise<OrderDetailDto> {
  const { businessId, currency } = tenant;
  const { idempotencyKey, customerId, items, discount, deliveryFee, conversationId, ...details } =
    input;
  const requestHash = createHash('sha256')
    .update(
      JSON.stringify([
        customerId,
        items,
        discount,
        deliveryFee,
        conversationId ?? null,
        details.deliveryAddress ?? null,
        details.deliveryContactName ?? null,
        details.deliveryContactPhone ?? null,
        details.deliveryInstructions ?? null,
        details.note ?? null,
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
      if (
        conversationId &&
        !(await ConversationModel.exists({ businessId, _id: conversationId, customerId }).session(
          session,
        ))
      ) {
        throw notFound('Conversation');
      }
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
            ...details,
            source,
            conversationId,
          },
        ],
        { session },
      );
      if (!order) throw new Error('Order was not created');
      await recordEvent(session, businessId, order._id, 'created', actor);
      await announceOrder(session, order, ['order_created', 'order_unpaid']);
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

const refuse = (message: string) => new AppError(409, 'INVALID_STATE', message);
const invalid = (path: string, message: string) =>
  new AppError(400, 'VALIDATION_ERROR', message, [{ path, message }]);

interface Change {
  event: OrderEventType;
  audit?: AuditAction;
  /** Recognises a repeated request, and refuses the same key for something else. */
  request?: { key: string | undefined; content: unknown };
  /**
   * Checks the state, or throws, and makes the change. Two changes of one order at the same moment
   * conflict in the database. The later one then runs again and sees what the first one did.
   */
  apply: (session: ClientSession, order: Order) => Promise<{ detail?: string | null | undefined }>;
}

async function changeOrder(
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  { event, audit, request, apply }: Change,
): Promise<OrderDetailDto> {
  const { businessId } = tenant;
  const requestKey = request?.key;
  const requestHash = createHash('sha256')
    .update(JSON.stringify([id, event, request?.content ?? null]))
    .digest('hex');
  await withTransaction(async (session) => {
    // Writing first makes a change at the same moment wait or fail, instead of using old data.
    const order = await OrderModel.findOneAndUpdate(
      { businessId, _id: id },
      { updatedAt: new Date() },
      { session },
    ).lean();
    if (!order) throw notFound('Order');
    if (requestKey) {
      const earlier = await OrderEventModel.findOne({ businessId, requestKey }, null, {
        session,
      }).lean();
      if (earlier?.requestHash === requestHash) return;
      if (earlier) {
        throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'This key was used for something else');
      }
    }
    const { detail } = await apply(session, order);
    await recordEvent(session, businessId, order._id, event, actor, detail, {
      ...(requestKey && { requestKey, requestHash }),
    });
    const trigger = TRIGGERS[event];
    if (trigger) await announceOrder(session, order, [trigger]);
    if (audit) {
      await recordAudit(session, {
        businessId,
        actor,
        action: audit,
        targetType: 'order',
        targetId: order._id,
        metadata: { number: order.number, total: order.total, ...(detail && { detail }) },
      });
    }
  });
  return getOrder(tenant, id);
}

type Update = Partial<
  Pick<
    Order,
    | 'status'
    | 'paymentStatus'
    | 'fulfilmentStatus'
    | 'paidAt'
    | 'paidAmount'
    | 'refundedAmount'
    | 'testPayment'
    | 'courier'
    | 'trackingReference'
    | 'deliveryFee'
    | 'total'
  >
>;
const save = (session: ClientSession, { businessId, _id }: Order, set: Update) =>
  OrderModel.findOneAndUpdate({ businessId, _id }, set, { session, returnDocument: 'after' })
    .orFail()
    .lean();

/** What happens once nothing is left to pay, whichever way that came about. */
async function completePayment(session: ClientSession, order: Order) {
  const { businessId, _id } = order;
  await announceOrder(session, order, ['order_paid']);
  // The part that was missing has arrived.
  await PaymentAttemptModel.updateMany(
    { businessId, orderId: _id, problem: 'underpaid', resolvedAt: null },
    { resolvedAt: new Date() },
    { session },
  );
}

/**
 * Credits money to an order. This is the only code that raises the paid amount. The caller has
 * loaded the order in the same transaction, and the amount is not more than its balance.
 */
export async function creditOrder(
  session: ClientSession,
  order: Order,
  amount: number,
  isTest: boolean,
  origin: Pick<PaymentEntry, 'source'> &
    Partial<Pick<PaymentEntry, 'method' | 'provider' | 'reference' | 'recordedBy'>>,
): Promise<Order> {
  const { businessId, _id: orderId, currency, customer } = order;
  if (!isPayable(order) || amount > balanceOf(order))
    throw new Error('This does not fit the order');
  const paidAmount = order.paidAmount + amount;
  const isPaid = paidAmount === order.total;
  const updated = await save(session, order, {
    paidAmount,
    paymentStatus: isPaid ? 'paid' : 'partially_paid',
    ...(isPaid && { paidAt: new Date() }),
    ...(isTest && { testPayment: true }),
  });
  await PaymentModel.create(
    [{ businessId, orderId, kind: 'payment', amount, currency, test: isTest, ...origin }],
    { session },
  );
  if (customer.id && !isTest) {
    await CustomerModel.updateOne(
      { businessId, _id: customer.id },
      { leadStatus: 'customer' },
      { session },
    );
  }
  if (isPaid) await completePayment(session, updated);
  return updated;
}

/** Records money as received, on the word of the person recording it. */
export const recordPayment = (
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  { method, reference, amount, sharedReference, idempotencyKey }: RecordPaymentInput,
) =>
  changeOrder(tenant, actor, id, {
    event: 'payment_recorded',
    audit: 'order.payment_recorded',
    request: { key: idempotencyKey, content: [method, reference ?? null, amount] },
    async apply(session, order) {
      if (!isPayable(order)) throw refuse('Only open, unpaid orders can be marked as paid');
      const balance = balanceOf(order);
      const received = amount ?? balance;
      if (received > balance) {
        throw invalid('amount', `Only ${money(balance, order.currency)} is still to be paid`);
      }
      const known =
        reference &&
        !sharedReference &&
        (await PaymentModel.findOne(
          { businessId: tenant.businessId, reference, kind: 'payment' },
          null,
          { session },
        ).lean());
      if (known) {
        const other = await OrderModel.findOne(
          { businessId: tenant.businessId, _id: known.orderId },
          'number',
          { session },
        ).lean();
        throw new AppError(
          409,
          'DUPLICATE_REFERENCE',
          `This reference is already recorded for order #${other?.number}. The same receipt may have been sent twice.`,
        );
      }
      await creditOrder(session, order, received, false, {
        source: 'manual',
        method,
        reference: reference ?? null,
        recordedBy: actor._id,
      });
      const how = [money(received, order.currency), method.replace('_', ' '), reference];
      return { detail: how.filter(Boolean).join(', ') };
    },
  });

/** Records that money was returned. It does not move money. */
export const recordRefund = (
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  { reason, amount, idempotencyKey }: RecordRefundInput,
) =>
  changeOrder(tenant, actor, id, {
    event: 'refund_recorded',
    audit: 'order.refund_recorded',
    request: { key: idempotencyKey, content: [amount, reason] },
    async apply(session, order) {
      const { businessId, currency } = order;
      const kept = order.paidAmount - order.refundedAmount;
      if (kept === 0) throw refuse('There is no money to refund');
      const returned = amount ?? kept;
      if (returned > kept) {
        throw invalid('amount', `Only ${money(kept, currency)} can be refunded`);
      }
      if (returned < kept && isPayable(order)) {
        throw refuse('Until an order is fully paid, only the whole amount can be refunded');
      }
      await save(session, order, {
        refundedAmount: order.refundedAmount + returned,
        ...(returned === kept && { paymentStatus: 'refunded' }),
      });
      await PaymentModel.create(
        [
          {
            businessId,
            orderId: order._id,
            kind: 'refund',
            source: 'manual',
            amount: returned,
            currency,
            test: order.testPayment,
            recordedBy: actor._id,
          },
        ],
        { session },
      );
      return { detail: `${money(returned, currency)}, ${reason}` };
    },
  });

const STEP_NAMES: Record<FulfilmentStatus, string> = {
  unfulfilled: 'not packed',
  processing: 'being packed',
  ready: 'ready for dispatch',
  shipped: 'shipped',
  delivery_failed: 'not delivered',
  delivered: 'delivered',
  returned: 'returned',
};

export const updateFulfilment = (
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  { status, courier, trackingReference, reason }: UpdateFulfilmentInput,
) =>
  changeOrder(tenant, actor, id, {
    event: status,
    async apply(session, order) {
      const next: readonly FulfilmentStatus[] = FULFILMENT_STEPS[order.fulfilmentStatus];
      if (order.status !== 'open') throw refuse('This order is cancelled');
      if (!next.includes(status)) {
        const now = STEP_NAMES[order.fulfilmentStatus];
        throw refuse(`This order is ${now}, so it cannot be marked as ${STEP_NAMES[status]}`);
      }
      const isShipped = status === 'shipped';
      await save(session, order, {
        fulfilmentStatus: status,
        // A second delivery can be made by someone else.
        ...(isShipped && {
          courier: courier ?? null,
          trackingReference: trackingReference ?? null,
        }),
      });
      const detail = isShipped ? [courier, trackingReference].filter(Boolean).join(', ') : reason;
      return { detail: detail || null };
    },
  });

export const updateDelivery = (
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  { deliveryFee, ...details }: UpdateDeliveryInput,
) =>
  changeOrder(tenant, actor, id, {
    event: 'delivery_updated',
    async apply(session, order) {
      const { businessId, _id, currency } = order;
      const canChange = [...NOT_SHIPPED, 'delivery_failed'].includes(order.fulfilmentStatus);
      if (order.status !== 'open' || !canChange) {
        throw refuse('The delivery can be changed only before the order is shipped');
      }
      await OrderModel.updateOne({ businessId, _id }, details, { session });
      if (deliveryFee === undefined || deliveryFee === order.deliveryFee) return {};
      if (!isPayable(order)) {
        throw refuse('The delivery fee can be changed only until the order is paid');
      }
      const total = order.subtotal - order.discount + deliveryFee;
      if (total < order.paidAmount) {
        throw invalid('deliveryFee', 'The customer has already paid more than the new total');
      }
      const isPaid = order.paidAmount > 0 && total === order.paidAmount;
      const updated = await save(session, order, {
        deliveryFee,
        total,
        ...(isPaid && { paymentStatus: 'paid', paidAt: new Date() }),
      });
      if (isPaid) await completePayment(session, updated);
      // Addresses and names stay out of the history, so that they can be erased.
      const detail = `delivery fee ${money(deliveryFee, currency)} instead of ${money(order.deliveryFee, currency)}`;
      await recordAudit(session, {
        businessId,
        actor,
        action: 'order.delivery_fee_changed',
        targetType: 'order',
        targetId: _id,
        metadata: { number: order.number, before: order.deliveryFee, after: deliveryFee },
      });
      return { detail };
    },
  });

async function restock(
  session: ClientSession,
  { businessId, number }: Order,
  actor: Actor,
  items: { variantId: Types.ObjectId; productId: Types.ObjectId; quantity: number }[],
  why: string,
) {
  for (const { variantId, productId, quantity } of items) {
    await VariantModel.updateOne(
      { businessId, _id: variantId },
      { $inc: { quantity } },
      { session },
    );
    await recordMovement(session, {
      businessId,
      variant: { _id: variantId, productId },
      change: quantity,
      reason: `Order #${number} ${why}`,
      actor,
    });
  }
}

/** Returns the items to stock. */
export const cancelOrder = (
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  reason: string,
) =>
  changeOrder(tenant, actor, id, {
    event: 'cancelled',
    audit: 'order.cancelled',
    async apply(session, order) {
      const holdsMoney = order.paymentStatus === 'paid' || order.paymentStatus === 'partially_paid';
      const isHere = NOT_SHIPPED.includes(order.fulfilmentStatus);
      if (order.status !== 'open' || !isHere || holdsMoney) {
        throw refuse(
          'Only open orders that are not shipped can be cancelled. Refund a paid order first.',
        );
      }
      await save(session, order, { status: 'cancelled' });
      await restock(session, order, actor, order.items, 'cancelled');
      return { detail: reason };
    },
  });

/** Goods came back. Refunding the money is a separate decision. */
export const returnOrder = (
  tenant: TenantContext,
  actor: UserDocument,
  id: string,
  { idempotencyKey, reason, restock: canBeSold, items }: ReturnOrderInput,
) =>
  changeOrder(tenant, actor, id, {
    event: 'returned',
    audit: 'order.returned',
    request: { key: idempotencyKey, content: [items, canBeSold, reason] },
    async apply(session, order) {
      const { businessId, _id, fulfilmentStatus } = order;
      if (fulfilmentStatus !== 'delivered' && fulfilmentStatus !== 'delivery_failed') {
        throw refuse('Only goods that were sent out can come back');
      }
      const back = items.map(({ variantId, quantity }) => {
        const line = order.items.find((i) => i.variantId.toString() === variantId);
        if (!line) throw invalid('items', 'This product is not part of the order');
        const left = line.quantity - line.returnedQuantity;
        if (quantity > left) throw invalid('items', `Only ${left} of ${line.name} can come back`);
        return { variantId: line.variantId, productId: line.productId, quantity, name: line.name };
      });
      const lines = order.items.map((line) => ({
        ...line,
        returnedQuantity:
          line.returnedQuantity +
          (back.find((b) => b.variantId.equals(line.variantId))?.quantity ?? 0),
      }));
      const isAll = lines.every((l) => l.returnedQuantity === l.quantity);
      if (!isAll && fulfilmentStatus === 'delivery_failed') {
        throw invalid('items', 'Nothing was delivered, so everything has to come back');
      }
      await OrderModel.updateOne(
        { businessId, _id },
        { items: lines, ...(isAll && { fulfilmentStatus: 'returned' }) },
        { session },
      );
      if (canBeSold) await restock(session, order, actor, back, 'returned');
      const what = back.map((b) => `${b.quantity} × ${b.name}`).join(', ');
      return { detail: `${what}, ${canBeSold ? 'back in stock' : 'not sellable'}, ${reason}` };
    },
  });

/** Counts the open orders that need someone. */
export async function getOperations({
  businessId,
  currency,
}: BusinessContext): Promise<OperationsDto> {
  const [counts, paymentProblems, open] = await Promise.all([
    Promise.all(
      ORDER_VIEWS.map((view) => OrderModel.countDocuments({ businessId, ...viewFilter(view) })),
    ),
    PaymentAttemptModel.countDocuments({
      businessId,
      problem: { $type: 'string' },
      resolvedAt: null,
    }),
    OrderModel.aggregate<{ amount: number }>([
      {
        $match: {
          businessId,
          status: 'open',
          paymentStatus: OPEN_PAYMENT,
          fulfilmentStatus: { $ne: 'returned' },
        },
      },
      { $group: { _id: null, amount: { $sum: { $subtract: ['$total', '$paidAmount'] } } } },
    ]),
  ]);
  return {
    currency,
    views: Object.fromEntries(ORDER_VIEWS.map((view, i) => [view, counts[i] ?? 0])) as Record<
      OrderView,
      number
    >,
    paymentProblems,
    outstanding: open[0]?.amount ?? 0,
  };
}

/** Orders that count as revenue, for the overview and for reports. */
export const paidBetween = (businessId: Types.ObjectId, start: Date, end?: Date) => ({
  businessId,
  paymentStatus: 'paid' as const,
  paidAt: { $gte: start, ...(end && { $lt: end }) },
  testPayment: { $ne: true },
});

export async function getSalesSummary({
  businessId,
  currency,
}: BusinessContext): Promise<SalesSummaryDto> {
  const { timezone } = await BusinessModel.findById(businessId).orFail().lean();
  const { start: since } = periodOf(SUMMARY_DAYS, timezone);
  const [orders, paid, unpaidOrders, newCustomers, openConversations, unreadConversations] =
    await Promise.all([
      OrderModel.countDocuments({
        businessId,
        status: 'open',
        testPayment: { $ne: true },
        createdAt: { $gte: since },
      }),
      OrderModel.aggregate<{ revenue: number }>([
        { $match: paidBetween(businessId, since) },
        {
          $group: { _id: null, revenue: { $sum: { $subtract: ['$total', '$refundedAmount'] } } },
        },
      ]),
      OrderModel.countDocuments({
        businessId,
        status: 'open',
        paymentStatus: OPEN_PAYMENT,
        fulfilmentStatus: { $ne: 'returned' },
      }),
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
