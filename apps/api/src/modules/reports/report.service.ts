import type { Channel, ReportDays, ReportDto } from '@kasuwa/shared-types';
import type { PipelineStage, Types } from 'mongoose';
import type { TenantContext } from '../../middleware/request-types.js';
import { AgentRunModel } from '../agents/agent.model.js';
import { BusinessModel } from '../businesses/business.model.js';
import { ConversationModel, MessageModel } from '../conversations/conversation.model.js';
import { CustomerModel } from '../customers/customer.model.js';
import { FollowUpModel } from '../follow-ups/follow-up.model.js';
import { OrderEventModel, OrderModel, PaymentModel } from '../orders/order.model.js';
import { getOperations, paidBetween } from '../orders/order.service.js';
import { PaymentAttemptModel } from '../payments/payment.model.js';
import { checkStock } from '../products/product.service.js';
import { periodOf } from './period.js';

type Id = Types.ObjectId;
const TOP_PRODUCTS = 10;
const HOUR = 3_600_000;
const REAL = { testPayment: { $ne: true } };
const KEPT = { $subtract: ['$total', '$refundedAmount'] };
const KEPT_IF_PAID = { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, KEPT, 0] };
const countIf = (condition: object) => ({ $sum: { $cond: [condition, 1, 0] } });

function median(values: number[]): number | null {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  const low = sorted[Math.ceil(middle) - 1];
  const high = sorted[Math.floor(middle)];
  return low === undefined || high === undefined ? null : (low + high) / 2;
}

async function getSales(businessId: Id, timezone: string, days: ReportDays) {
  const { dates, start, previous } = periodOf(days, timezone);
  const total: PipelineStage.Group['$group'] = {
    _id: null,
    revenue: { $sum: KEPT },
    count: { $sum: 1 },
  };
  const [byDay, before, products] = await Promise.all([
    OrderModel.aggregate<{ _id: string; revenue: number; count: number }>([
      { $match: paidBetween(businessId, start) },
      {
        $group: {
          ...total,
          _id: { $dateToString: { date: '$paidAt', format: '%Y-%m-%d', timezone } },
        },
      },
    ]),
    OrderModel.aggregate<{ revenue: number; count: number }>([
      { $match: paidBetween(businessId, previous.start, previous.end) },
      { $group: total },
    ]),
    OrderModel.aggregate<{ _id: Id; productId: Id; name: string; sold: number; sales: number }>([
      { $match: paidBetween(businessId, start) },
      { $sort: { paidAt: 1 } },
      { $unwind: '$items' },
      { $set: { left: { $subtract: ['$items.quantity', '$items.returnedQuantity'] } } },
      { $match: { left: { $gt: 0 } } },
      {
        $group: {
          _id: '$items.variantId',
          productId: { $last: '$items.productId' },
          name: { $last: '$items.name' },
          sold: { $sum: '$left' },
          sales: { $sum: { $multiply: ['$left', '$items.unitPrice'] } },
        },
      },
      { $sort: { sales: -1, sold: -1, _id: 1 } },
      { $limit: TOP_PRODUCTS },
    ]),
  ]);
  const found = new Map(byDay.map((d) => [d._id, d]));
  const daily = dates.map((date) => ({
    date,
    revenue: found.get(date)?.revenue ?? 0,
    paidOrders: found.get(date)?.count ?? 0,
  }));
  return {
    // From the same query as the days, so that they always add up.
    revenue: byDay.reduce((sum, d) => sum + d.revenue, 0),
    paidOrders: byDay.reduce((sum, d) => sum + d.count, 0),
    previousRevenue: before[0]?.revenue ?? 0,
    previousPaidOrders: before[0]?.count ?? 0,
    daily,
    products: products.map(({ _id, productId, ...rest }) => ({
      variantId: _id.toString(),
      productId: productId.toString(),
      ...rest,
    })),
  };
}

async function getChannels(businessId: Id, start: Date) {
  const [written, sold] = await Promise.all([
    MessageModel.aggregate<{ _id: Id; customerId: Id }>([
      { $match: { businessId, kind: 'inbound', createdAt: { $gte: start } } },
      { $group: { _id: '$conversationId', customerId: { $first: '$customerId' } } },
    ]),
    OrderModel.aggregate<{ _id: Id | null; orders: number; paid: number; revenue: number }>([
      { $match: { businessId, status: 'open', createdAt: { $gte: start }, ...REAL } },
      {
        $group: {
          _id: '$conversationId',
          orders: { $sum: 1 },
          paid: countIf({ $eq: ['$paymentStatus', 'paid'] }),
          revenue: { $sum: KEPT_IF_PAID },
        },
      },
    ]),
  ]);
  const used = [...written.map((w) => w._id), ...sold.flatMap((s) => s._id ?? [])];
  const [conversations, leads] = await Promise.all([
    ConversationModel.find({ businessId, _id: { $in: used } }, 'channel').lean(),
    CustomerModel.find(
      {
        businessId,
        _id: { $in: written.map((w) => w.customerId) },
        leadStatus: { $in: ['qualified', 'customer'] },
      },
      '_id',
    ).lean(),
  ]);
  const channelOf = new Map(conversations.map((c) => [c._id.toString(), c.channel]));
  const isLead = new Set(leads.map((c) => c._id.toString()));
  const salesOf = new Map(sold.map((s) => [s._id?.toString(), s]));

  const funnel = { enquiries: 0, qualified: 0, ordered: 0, paid: 0 };
  const rows = new Map<Channel | null, ReportDto['channels'][number]>();
  const rowOf = (channel: Channel | null) => {
    const row = rows.get(channel) ?? { channel, enquiries: 0, ordered: 0, orders: 0, revenue: 0 };
    rows.set(channel, row);
    return row;
  };
  for (const { _id, customerId } of written) {
    const channel = channelOf.get(_id.toString());
    // Erased between the two queries.
    if (!channel) continue;
    const sales = salesOf.get(_id.toString());
    const row = rowOf(channel);
    row.enquiries++;
    funnel.enquiries++;
    if (sales || isLead.has(customerId.toString())) funnel.qualified++;
    if (!sales) continue;
    row.ordered++;
    funnel.ordered++;
    if (sales.paid > 0) funnel.paid++;
  }
  for (const { _id, orders, revenue } of sold) {
    const row = rowOf((_id && channelOf.get(_id.toString())) ?? null);
    row.orders += orders;
    row.revenue += revenue;
  }
  const channels = [...rows.values()].sort(
    (a, b) =>
      Number(a.channel === null) - Number(b.channel === null) ||
      b.revenue - a.revenue ||
      b.enquiries - a.enquiries,
  );
  return { funnel, channels };
}

async function getOrders(businessId: Id, start: Date): Promise<ReportDto['orders']> {
  const [created, happened] = await Promise.all([
    OrderModel.aggregate<{ count: number; byAgents: number }>([
      { $match: { businessId, createdAt: { $gte: start }, ...REAL } },
      {
        $group: {
          _id: null,
          count: { $sum: 1 },
          byAgents: countIf({ $eq: ['$source', 'agent'] }),
        },
      },
    ]),
    OrderEventModel.aggregate<{ _id: string; orders: Id[] }>([
      {
        $match: {
          businessId,
          createdAt: { $gte: start },
          type: { $in: ['cancelled', 'returned', 'delivery_failed', 'shipped', 'delivered'] },
        },
      },
      { $group: { _id: '$type', orders: { $addToSet: '$orderId' } } },
    ]),
  ]);
  const real = await OrderModel.find(
    { businessId, _id: { $in: happened.flatMap((h) => h.orders) }, ...REAL },
    'createdAt',
  ).lean();
  const createdAt = new Map(real.map((o) => [o._id.toString(), o.createdAt]));
  const idsOf = (...types: string[]) =>
    happened.flatMap((h) => (types.includes(h._id) ? h.orders : []));
  const count = (type: string) => idsOf(type).filter((id) => createdAt.has(id.toString())).length;

  // An order can be sent again after a failed delivery. Only the first time counts.
  const first = await OrderEventModel.aggregate<{ _id: Id; at: Date }>([
    {
      $match: {
        businessId,
        orderId: { $in: idsOf('shipped', 'delivered') },
        type: { $in: ['shipped', 'delivered'] },
      },
    },
    { $group: { _id: '$orderId', at: { $min: '$createdAt' } } },
    { $match: { at: { $gte: start } } },
  ]);
  const hours = first.flatMap(({ _id, at }) => {
    const from = createdAt.get(_id.toString());
    return from ? [(at.getTime() - from.getTime()) / HOUR] : [];
  });
  return {
    created: created[0]?.count ?? 0,
    createdByAgents: created[0]?.byAgents ?? 0,
    cancelled: count('cancelled'),
    returned: count('returned'),
    deliveryFailed: count('delivery_failed'),
    medianHoursToShip: median(hours),
    shipped: hours.length,
  };
}

async function getMoney(businessId: Id, start: Date) {
  const problems = {
    businessId,
    mode: 'live' as const,
    problem: { $type: 'string' as const },
    problemAt: { $gte: start },
  };
  const [entries, count, open] = await Promise.all([
    PaymentModel.aggregate<{
      _id: { kind: string; method: string };
      amount: number;
      count: number;
    }>([
      {
        $match: { businessId, createdAt: { $gte: start }, test: { $ne: true }, amount: { $gt: 0 } },
      },
      {
        $group: {
          _id: { kind: '$kind', method: { $ifNull: ['$provider', '$method'] } },
          amount: { $sum: '$amount' },
          count: { $sum: 1 },
        },
      },
      { $sort: { amount: -1 } },
    ]),
    PaymentAttemptModel.countDocuments(problems),
    PaymentAttemptModel.countDocuments({ ...problems, resolvedAt: null }),
  ]);
  const refunds = entries.filter((e) => e._id.kind === 'refund');
  return {
    received: entries
      .filter((e) => e._id.kind === 'payment')
      .map((e) => ({ method: e._id.method, amount: e.amount, count: e.count })),
    refunded: refunds.reduce((sum, r) => sum + r.amount, 0),
    refunds: refunds.reduce((sum, r) => sum + r.count, 0),
    problems: count,
    problemsOpen: open,
  };
}

async function getAi(businessId: Id, start: Date): Promise<ReportDto['ai']> {
  const isAnswer = (status: string) =>
    countIf({ $and: [{ $eq: ['$kind', 'conversation'] }, { $eq: ['$status', status] }] });
  const [found] = await AgentRunModel.aggregate<ReportDto['ai']>([
    { $match: { businessId, createdAt: { $gte: start } } },
    {
      $group: {
        _id: null,
        answered: isAnswer('completed'),
        handedOff: isAnswer('handed_off'),
        failed: isAnswer('failed'),
        costMicros: { $sum: '$costMicros' },
      },
    },
    { $project: { _id: 0 } },
  ]);
  return found ?? { answered: 0, handedOff: 0, failed: 0, costMicros: 0 };
}

export async function getReport(tenant: TenantContext, days: ReportDays): Promise<ReportDto> {
  const { businessId, currency } = tenant;
  const { timezone } = await BusinessModel.findById(businessId).orFail().lean();
  const { start } = periodOf(days, timezone);
  const due = {
    businessId,
    dueAt: { $gte: start, $lte: new Date() },
    status: { $ne: 'cancelled' as const },
  };
  const [sales, enquiries, orders, money, operations, dueCount, done, ai, mismatches] =
    await Promise.all([
      getSales(businessId, timezone, days),
      getChannels(businessId, start),
      getOrders(businessId, start),
      getMoney(businessId, start),
      getOperations(tenant),
      FollowUpModel.countDocuments(due),
      FollowUpModel.countDocuments({ ...due, status: 'done' }),
      getAi(businessId, start),
      checkStock(tenant),
    ]);
  return {
    days,
    currency,
    timezone,
    ...sales,
    ...enquiries,
    orders,
    money: { ...money, outstanding: operations.outstanding },
    followUps: { due: dueCount, done },
    ai,
    stockMismatches: mismatches.length,
  };
}
