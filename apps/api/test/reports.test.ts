import type { OrderDetailDto, ReportDto, SalesSummaryDto } from '@kasuwa/shared-types';
import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { AgentRunModel } from '../src/modules/agents/agent.model.js';
import { MessageModel } from '../src/modules/conversations/conversation.model.js';
import { FollowUpModel } from '../src/modules/follow-ups/follow-up.model.js';
import { OrderEventModel, OrderModel, PaymentModel } from '../src/modules/orders/order.model.js';
import { PaymentAttemptModel } from '../src/modules/payments/payment.model.js';
import { VariantModel } from '../src/modules/products/product.model.js';
import { periodOf } from '../src/modules/reports/period.js';
import { addMember, createBusiness, createCustomer, createProduct, signUp } from './harness.js';

const DAY = 86_400_000;
const PRICE = 1_500_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
/** Mongoose does not let `createdAt` be moved otherwise. */
const RAW = { timestamps: false, strict: false } as const;

async function setup() {
  const owner = await signUp('owner@example.com', 'Owner');
  const id = await createBusiness(owner);
  const base = `/businesses/${id}`;
  const product = await createProduct(owner, id, {
    variants: [{ name: 'Default', sku: 'ANK-1', price: PRICE, quantity: 100 }],
  });
  const customer = await createCustomer(owner, id);
  const variantId = product.variants[0]?.id ?? '';
  const place = async (quantity = 1, extra: object = {}) => {
    const res = await owner
      .post(`${base}/orders`, {
        idempotencyKey: randomUUID(),
        customerId: customer.id,
        items: [{ variantId, quantity }],
        ...extra,
      })
      .expect(201);
    const { id: orderId } = res.body.data as OrderDetailDto;
    const post = (action: string, body: object = {}) =>
      owner.post(`${base}/orders/${orderId}/${action}`, body).expect(200);
    const pay = (amount?: number) =>
      post('payment', {
        method: 'bank_transfer',
        ...(amount && { amount }),
        idempotencyKey: randomUUID(),
      });
    return {
      id: orderId,
      post,
      pay,
      update: (set: object) =>
        OrderModel.updateOne({ businessId: id, _id: orderId }, { $set: set }, RAW),
    };
  };
  const report = async (days = 30) =>
    (await owner.get(`${base}/reports?days=${days}`).expect(200)).body.data as ReportDto;
  const write = async (phone: string, name: string) => {
    await owner.post(`${base}/simulated-messages`, { phone, name, text: 'Hello' }).expect(200);
    const list = await owner.get(`${base}/conversations`).expect(200);
    const all = list.body.data.items as { id: string; customer: { id: string; name: string } }[];
    const found = all.find((c) => c.customer.name === name);
    if (!found) throw new Error('No conversation');
    return found;
  };
  return { owner, id, base, customer, variantId, place, report, write };
}

describe('the period', () => {
  it('starts at midnight where the business is, and is compared up to the same time', () => {
    // 23:30 UTC is already the next day in Lagos.
    const p = periodOf(7, 'Africa/Lagos', new Date('2026-03-10T23:30:00Z'));
    expect(p.dates).toHaveLength(7);
    expect([p.dates[0], p.dates[6]]).toEqual(['2026-03-05', '2026-03-11']);
    expect(p.start.toISOString()).toBe('2026-03-04T23:00:00.000Z');
    expect(p.previous.start.toISOString()).toBe('2026-02-25T23:00:00.000Z');
    expect(p.previous.end.toISOString()).toBe('2026-03-03T23:30:00.000Z');
  });

  it('keeps whole days when the clocks change', () => {
    const p = periodOf(7, 'Europe/London', new Date('2026-03-31T12:00:00Z'));
    expect(p.start.toISOString()).toBe('2026-03-25T00:00:00.000Z');
    expect(p.previous.end.toISOString()).toBe('2026-03-24T13:00:00.000Z');
  });
});

describe('revenue', () => {
  it('counts orders paid in full, minus refunds, and never deposits, links or tests', async () => {
    const { owner, base, place, report } = await setup();
    await (await place(2)).pay();
    const refunded = await place(1);
    await refunded.pay();
    await refunded.post('refund', {
      amount: 500_000,
      reason: 'Late',
      idempotencyKey: randomUUID(),
    });
    await (await place(3)).pay(PRICE);
    await place(1);
    const test = await place(4);
    await test.pay();
    await test.update({ testPayment: true });
    const gone = await place(1);
    await gone.pay();
    await gone.post('refund', { reason: 'Broken' });

    const r = await report();
    expect(r).toMatchObject({ revenue: 3 * PRICE - 500_000, paidOrders: 2 });
    expect(r.daily).toHaveLength(30);
    expect(r.daily.at(-1)).toMatchObject({ revenue: r.revenue, paidOrders: 2 });
    expect(r.orders.created).toBe(5);
    expect(r.products).toMatchObject([{ name: 'Ankara dress', sold: 3, sales: 3 * PRICE }]);
    const summary = (await owner.get(`${base}/sales-summary`).expect(200)).body
      .data as SalesSummaryDto;
    expect(summary).toMatchObject({ revenue: r.revenue, orders: 5 });
  });

  it('belongs to the day of payment, and the days before are compared', async () => {
    const { owner, base, place, report } = await setup();
    const now = await place(1);
    await now.pay();
    const before = await place(2);
    await before.pay();
    await before.update({ paidAt: daysAgo(8) });
    const old = await place(4);
    await old.pay();
    await old.update({ paidAt: daysAgo(15) });
    const older = await place(8);
    await older.pay();
    await older.update({ paidAt: daysAgo(35), createdAt: daysAgo(35) });
    expect(await report(7)).toMatchObject({
      revenue: PRICE,
      paidOrders: 1,
      previousRevenue: 2 * PRICE,
      previousPaidOrders: 1,
    });
    const month = await report(30);
    expect(month).toMatchObject({ revenue: 7 * PRICE, previousRevenue: 8 * PRICE });
    const summary = await owner.get(`${base}/sales-summary`).expect(200);
    expect(summary.body.data).toMatchObject({ revenue: 7 * PRICE, orders: 3 });
    expect(month.daily.filter((d) => d.revenue > 0)).toHaveLength(3);
  });

  it('by product leaves out what came back', async () => {
    const { place, report, variantId } = await setup();
    const order = await place(3);
    await order.pay();
    await order.post('fulfilment', { status: 'delivered' });
    await order.post('return', {
      idempotencyKey: randomUUID(),
      reason: 'Too small',
      restock: true,
      items: [{ variantId, quantity: 1 }],
    });
    expect((await report()).products).toMatchObject([{ sold: 2, sales: 2 * PRICE }]);
  });
});

describe('enquiries', () => {
  it('are followed to orders and payment, by channel', async () => {
    const { owner, id, base, place, report, write } = await setup();
    const link = (c: { id: string; customer: { id: string } }) => ({
      customerId: c.customer.id,
      conversationId: c.id,
    });
    const buyer = await write('08030000001', 'Buyer');
    const waiting = await write('08030000002', 'Waiting');
    const lead = await write('08030000003', 'Lead');
    const quitter = await write('08030000004', 'Quitter');
    const silent = await write('08030000005', 'Silent');
    await (await place(1, link(buyer))).pay();
    // A second order is not a second enquiry.
    await place(1, link(buyer));
    await place(1, link(waiting));
    await (await place(1, link(quitter))).post('cancel', { reason: 'No' });
    await owner
      .patch(`${base}/customers/${lead.customer.id}`, { leadStatus: 'qualified' })
      .expect(200);
    await (await place(1)).pay();
    // Wrote long ago only.
    await MessageModel.updateMany(
      { businessId: id, conversationId: silent.id },
      { $set: { createdAt: daysAgo(40) } },
      RAW,
    );
    // The team wrote today, which is no enquiry.
    await owner.post(`${base}/conversations/${silent.id}/notes`, { text: 'Call her' }).expect(201);
    const r = await report();
    expect(r.funnel).toEqual({ enquiries: 4, qualified: 3, ordered: 2, paid: 1 });
    expect(r.channels).toEqual([
      { channel: 'simulator', enquiries: 4, ordered: 2, orders: 3, revenue: PRICE },
      { channel: null, enquiries: 0, ordered: 0, orders: 1, revenue: PRICE },
    ]);
  });
});

describe('orders and money', () => {
  it('measure the first shipment, and count what happened in the period', async () => {
    const { id, place, report } = await setup();
    const ship = async (hours: number) => {
      const order = await place();
      await order.post('fulfilment', { status: 'shipped' });
      await order.update({ createdAt: new Date(Date.now() - hours * 3_600_000) });
      return order;
    };
    const again = await ship(10);
    await again.post('fulfilment', { status: 'delivery_failed', reason: 'Nobody home' });
    await again.post('fulfilment', { status: 'shipped' });
    await ship(20);
    await (await ship(1)).update({ testPayment: true });
    await ship(90);
    // First sent before the period, so the second time does not count.
    const old = await ship(1000);
    await OrderEventModel.collection.updateOne(
      { orderId: new Types.ObjectId(old.id), type: 'shipped' },
      { $set: { createdAt: daysAgo(35) } },
    );
    await old.post('fulfilment', { status: 'delivery_failed', reason: 'Closed' });
    await old.post('fulfilment', { status: 'shipped' });
    await (await place()).post('cancel', { reason: 'No' });
    await OrderModel.updateOne(
      { businessId: id, number: 1 },
      { $set: { source: 'agent' } },
      { ...RAW, overwriteImmutable: true },
    );
    const { orders } = await report();
    expect(orders).toMatchObject({
      created: 4,
      createdByAgents: 1,
      shipped: 3,
      deliveryFailed: 2,
      cancelled: 1,
      returned: 0,
    });
    expect(orders.medianHoursToShip).toBeCloseTo(20, 1);
  });

  it('show what was received, returned and is still missing', async () => {
    const { id, place, report } = await setup();
    const order = await place(2);
    await order.pay(PRICE);
    await order.post('payment', { method: 'cash' });
    await order.post('refund', { amount: 200_000, reason: 'Late', idempotencyKey: randomUUID() });
    await (await place(1)).pay(400_000);
    await PaymentModel.create({
      businessId: id,
      orderId: order.id,
      kind: 'payment',
      source: 'provider',
      provider: 'paystack',
      reference: 'test',
      amount: 1,
      currency: 'NGN',
      test: true,
    });
    const attempt = (over: object) => ({
      businessId: id,
      orderId: order.id,
      provider: 'paystack' as const,
      mode: 'live' as const,
      reference: randomUUID(),
      amount: 1,
      currency: 'NGN',
      status: 'paid' as const,
      problem: 'overpaid' as const,
      problemAt: new Date(),
      ...over,
    });
    await PaymentAttemptModel.create([
      attempt({}),
      attempt({ resolvedAt: new Date() }),
      attempt({ mode: 'test' }),
      attempt({ problemAt: daysAgo(40) }),
      attempt({ problem: null, problemAt: null }),
    ]);
    expect((await report()).money).toEqual({
      received: [
        { method: 'bank_transfer', amount: PRICE + 400_000, count: 2 },
        { method: 'cash', amount: PRICE, count: 1 },
      ],
      refunded: 200_000,
      refunds: 1,
      problems: 2,
      problemsOpen: 1,
      outstanding: PRICE - 400_000,
    });
  });

  it('include follow-ups, agents and stock', async () => {
    const { id, report, variantId } = await setup();
    const ids = { conversationId: new Types.ObjectId(), customerId: new Types.ObjectId() };
    const promise = (status: 'done' | 'due' | 'cancelled' | 'scheduled', dueAt: Date) => ({
      businessId: id,
      ...ids,
      note: 'Call',
      createdByName: 'Owner',
      byAgent: false,
      status,
      dueAt,
    });
    await FollowUpModel.create([
      promise('done', daysAgo(1)),
      promise('due', daysAgo(1)),
      promise('cancelled', daysAgo(1)),
      promise('scheduled', daysAgo(-1)),
      promise('done', daysAgo(40)),
    ]);
    const run = (kind: 'conversation' | 'chat', status: 'completed' | 'handed_off' | 'failed') => ({
      businessId: id,
      agentId: new Types.ObjectId(),
      kind,
      status,
      model: 'x',
      costMicros: 10,
    });
    await AgentRunModel.create([
      run('conversation', 'completed'),
      run('conversation', 'handed_off'),
      run('conversation', 'failed'),
      run('chat', 'completed'),
    ]);
    await VariantModel.updateOne({ businessId: id, _id: variantId }, { quantity: 7 });
    expect(await report()).toMatchObject({
      followUps: { due: 2, done: 1 },
      ai: { answered: 1, handedOff: 1, failed: 1, costMicros: 40 },
      stockMismatches: 1,
    });
  });
});

describe('a report', () => {
  it('of a new business is empty', async () => {
    const owner = await signUp('new@example.com', 'New');
    const id = await createBusiness(owner);
    const res = await owner.get(`/businesses/${id}/reports`).expect(200);
    expect(res.body.data).toMatchObject({
      days: 30,
      timezone: 'Africa/Lagos',
      revenue: 0,
      channels: [],
      products: [],
      orders: { medianHoursToShip: null },
    });
    await owner.get(`/businesses/${id}/reports?days=31`).expect(400);
  });

  it('needs its permission, and is separate for each business', async () => {
    const { owner, id, base, place } = await setup();
    await (await place(1)).pay();
    const { client: manager } = await addMember(owner, id, 'manager@example.com', 'manager');
    await manager.get(`${base}/reports`).expect(200);
    const { client: seller } = await addMember(owner, id, 'seller@example.com', 'sales_agent');
    await seller.get(`${base}/reports`).expect(403);
    const other = await signUp('other@example.com', 'Other');
    const otherId = await createBusiness(other);
    await other.get(`${base}/reports`).expect(404);
    const res = await other.get(`/businesses/${otherId}/reports`).expect(200);
    expect(res.body.data).toMatchObject({ revenue: 0, orders: { created: 0 } });
  });
});
