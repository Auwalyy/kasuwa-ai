import type { OrderDetailDto } from '@kasuwa/shared-types';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CustomerModel } from '../src/modules/customers/customer.model.js';
import { OrderModel, PaymentModel } from '../src/modules/orders/order.model.js';
import { StockMovementModel, VariantModel } from '../src/modules/products/product.model.js';
import {
  addMember,
  createBusiness,
  createCustomer,
  createProduct,
  signUp,
  type Client,
} from './harness.js';

async function setup() {
  const owner = await signUp('owner@example.com', 'Owner');
  const id = await createBusiness(owner);
  const product = await createProduct(owner, id);
  const customer = await createCustomer(owner, id);
  const variantId = product.variants[0]?.id ?? '';
  const base = `/businesses/${id}/orders`;
  const body = (quantity = 2, extra: object = {}) => ({
    idempotencyKey: randomUUID(),
    customerId: customer.id,
    items: [{ variantId, quantity }],
    ...extra,
  });
  const place = async (quantity?: number, extra?: object) =>
    (await owner.post(base, body(quantity, extra)).expect(201)).body.data as OrderDetailDto;
  const stock = async () =>
    (await VariantModel.findOne({ businessId: id, _id: variantId }).lean())?.quantity;
  return { owner, id, base, product, customer, variantId, body, place, stock };
}
const pay = (client: Client, path: string) => client.post(`${path}/payment`, { method: 'cash' });

describe('creating orders', () => {
  it('calculates totals from stored prices and reserves stock', async () => {
    const { owner, id, base, product, variantId, body, stock } = await setup();
    await owner
      .patch(`/businesses/${id}/products/${product.id}/variants/${variantId}`, {
        salePrice: 1_200_000,
      })
      .expect(200);
    const forged = { ...body(2), total: 1, items: [{ variantId, quantity: 2, unitPrice: 1 }] };
    const res = await owner
      .post(base, { ...forged, discount: 100_000, deliveryFee: 250_000 })
      .expect(201);
    expect(res.body.data).toMatchObject({
      number: 1,
      currency: 'NGN',
      items: [{ name: 'Ankara dress', unitPrice: 1_200_000, quantity: 2, total: 2_400_000 }],
      subtotal: 2_400_000,
      discount: 100_000,
      deliveryFee: 250_000,
      total: 2_550_000,
      status: 'open',
      paymentStatus: 'unpaid',
      events: [{ type: 'created', actorName: 'Owner' }],
    });
    expect(await stock()).toBe(8);
  });

  it('returns the same order when a request is repeated, even at the same moment', async () => {
    const { owner, id, base, body, stock } = await setup();
    const request = body(6); // Two separate orders of 6 would not fit in the stock of 10.
    const responses = await Promise.all([1, 2, 3, 4].map(() => owner.post(base, request)));
    responses.push(await owner.post(base, request));
    expect(responses.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(responses.map((r) => r.body.data.id)).size).toBe(1);
    expect(await stock()).toBe(4);
    expect(await OrderModel.countDocuments({ businessId: id })).toBe(1);

    const reused = await owner.post(base, { ...request, discount: 5 }).expect(409);
    expect(reused.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('never oversells, and numbers orders without gaps or repeats', async () => {
    const { owner, id, base, body, stock } = await setup();
    const responses = await Promise.all([1, 2, 3, 4, 5].map(() => owner.post(base, body(3))));
    expect(responses.map((r) => r.status).sort()).toEqual([201, 201, 201, 409, 409]);
    expect(await stock()).toBe(1);
    const orders = await OrderModel.find({ businessId: id }).sort({ number: 1 }).lean();
    expect(orders.map((o) => o.number)).toEqual([1, 2, 3]);
  });

  it('changes nothing when any part of the order fails', async () => {
    const { owner, id, base, variantId, body, stock } = await setup();
    const other = await createProduct(owner, id, {
      name: 'Bag',
      variants: [{ name: 'Default', price: 100, quantity: 1 }],
    });
    const items = [
      { variantId, quantity: 1 },
      { variantId: other.variants[0]?.id, quantity: 2 },
    ];
    const res = await owner.post(base, { ...body(), items }).expect(409);
    expect(res.body.message).toBe('Only 1 of Bag left in stock');
    await owner.post(base, body(1, { discount: 1_500_001 })).expect(400);
    await owner.post(base, body(1, { customerId: other.id })).expect(404);
    expect(await stock()).toBe(10);
    expect(await StockMovementModel.countDocuments({ businessId: id })).toBe(2);
    expect(await OrderModel.countDocuments({ businessId: id })).toBe(0);
  });

  it('rejects archived products, repeated lines and odd quantities', async () => {
    const { owner, id, base, product, variantId, body } = await setup();
    await owner.post(base, body(0)).expect(400);
    await owner.post(base, body(1.5)).expect(400);
    const line = { variantId, quantity: 1 };
    await owner.post(base, { ...body(), items: [line, line] }).expect(400);
    await owner.post(`/businesses/${id}/products/${product.id}/archive`).expect(200);
    await owner.post(base, body()).expect(404);
  });
});

describe('order lifecycle', () => {
  it('records payment once, then a refund, then allows cancellation', async () => {
    const { owner, id, base, customer, place, stock } = await setup();
    const order = await place(2);
    const path = `${base}/${order.id}`;
    const attempts = await Promise.all([pay(owner, path), pay(owner, path)]);
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await PaymentModel.find({ businessId: id }).lean()).toMatchObject([
      { source: 'manual', amount: order.total, status: 'succeeded' },
    ]);
    const stored = await CustomerModel.findOne({ businessId: id, _id: customer.id }).lean();
    expect(stored?.leadStatus).toBe('customer');

    await owner.post(`${path}/cancel`, { reason: 'Changed mind' }).expect(409);
    await owner.post(`${path}/refund`, { reason: 'Changed mind' }).expect(200);
    await owner.post(`${path}/refund`, { reason: 'Again' }).expect(409);
    await owner.post(`${path}/cancel`, { reason: 'Changed mind' }).expect(200);
    expect(await stock()).toBe(10);
    const res = await owner.get(path).expect(200);
    expect((res.body.data.events as { type: string }[]).map((e) => e.type)).toEqual([
      'created',
      'payment_recorded',
      'refund_recorded',
      'cancelled',
    ]);
  });

  it('returns stock once when cancelled twice at the same moment', async () => {
    const { owner, base, place, stock } = await setup();
    const path = `${base}/${(await place(4)).id}`;
    const cancel = () => owner.post(`${path}/cancel`, { reason: 'Duplicate' });
    const results = await Promise.all([cancel(), cancel()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await stock()).toBe(10);
    await pay(owner, path).expect(409);
  });

  it('moves fulfilment forwards only', async () => {
    const { owner, base, place } = await setup();
    const path = `${base}/${(await place()).id}`;
    const mark = (status: string) => owner.post(`${path}/fulfilment`, { status });
    await mark('shipped').expect(200);
    await owner.post(`${path}/cancel`, { reason: 'Too late' }).expect(409);
    await mark('delivered').expect(200);
    await mark('shipped').expect(409);
    await mark('unfulfilled').expect(400);
  });

  it('lets sales agents sell, but not declare orders paid', async () => {
    const { owner, id, base, body } = await setup();
    const { client: agent } = await addMember(owner, id, 'agent@example.com', 'sales_agent');
    const { client: support } = await addMember(owner, id, 'help@example.com', 'support_agent');
    const res = await agent.post(base, body()).expect(201);
    const path = `${base}/${res.body.data.id}`;
    await pay(agent, path).expect(403);
    await agent.post(`${path}/refund`, { reason: 'No' }).expect(403);
    await support.get(path).expect(200);
    await support.post(base, body()).expect(403);
  });

  it('removes personal details from orders when the customer is deleted', async () => {
    const { owner, id, base, customer, place } = await setup();
    const order = await place(1, { deliveryAddress: '1 Zoo Road, Kano', note: 'Call Zainab' });
    await owner.delete(`/businesses/${id}/customers/${customer.id}`).expect(200);
    const res = await owner.get(`${base}/${order.id}`).expect(200);
    expect(res.body.data).toMatchObject({
      customer: { id: null, name: 'Deleted customer', phone: null },
      deliveryAddress: null,
      note: null,
      total: order.total,
    });
  });
});

describe('sales summary and filters', () => {
  it('counts only money that was received and kept', async () => {
    const { owner, id, base, place } = await setup();
    const [paid, refunded, cancelled] = [await place(1), await place(2), await place(3)];
    await place(1);
    await pay(owner, `${base}/${paid.id}`).expect(200);
    await pay(owner, `${base}/${refunded.id}`).expect(200);
    await owner.post(`${base}/${refunded.id}/refund`, { reason: 'Faulty' }).expect(200);
    await owner.post(`${base}/${cancelled.id}/cancel`, { reason: 'Mistake' }).expect(200);
    const res = await owner.get(`/businesses/${id}/sales-summary`).expect(200);
    expect(res.body.data).toMatchObject({
      orders: 3,
      revenue: paid.total,
      unpaidOrders: 1,
      newCustomers: 1,
    });
    const count = async (query: string) =>
      ((await owner.get(`${base}?${query}`).expect(200)).body.data.items as unknown[]).length;
    expect(await count('paymentStatus=paid')).toBe(1);
    expect(await count('status=cancelled')).toBe(1);
    expect(await count('number=2')).toBe(1);
    await owner.get(`${base}?status=nonsense`).expect(400);
  });
});

describe('tenant isolation', () => {
  it('hides customers, products and orders, and never mixes tenants in an order', async () => {
    const { id, base, product, customer, variantId, body, place, stock } = await setup();
    const order = await place(1);
    const thief = await signUp('thief@example.com');
    const own = await createBusiness(thief, 'Thief Ltd');
    const ownProduct = await createProduct(thief, own);
    const ownCustomer = await createCustomer(thief, own);
    const reason = { reason: 'Theft' };

    // Each path is tried in the victim's business, and with the victim's IDs in the thief's own.
    for (const business of [id, own]) {
      const root = `/businesses/${business}`;
      const p = `${root}/products/${product.id}`;
      const c = `${root}/customers/${customer.id}`;
      const o = `${root}/orders/${order.id}`;
      const attempts = [
        thief.get(c),
        thief.patch(c, { name: 'X' }),
        thief.delete(c),
        thief.get(`${c}/notes`),
        thief.post(`${c}/notes`, { text: 'X' }),
        thief.get(p),
        thief.patch(p, { name: 'X' }),
        thief.post(`${p}/archive`),
        thief.post(`${p}/restore`),
        thief.post(`${p}/variants`, { name: 'X', price: 1, quantity: 1 }),
        thief.patch(`${p}/variants/${variantId}`, { price: 1 }),
        thief.post(`${p}/variants/${variantId}/stock`, { change: -1, reason: 'Theft' }),
        thief.get(`${p}/stock-movements`),
        thief.get(o),
        thief.post(`${o}/payment`, { method: 'cash' }),
        thief.post(`${o}/refund`, reason),
        thief.post(`${o}/cancel`, reason),
        thief.post(`${o}/fulfilment`, { status: 'shipped' }),
      ];
      for (const attempt of attempts) expect((await attempt).status).toBe(404);
    }
    const root = `/businesses/${id}`;
    const collections = [
      thief.get(`${root}/customers`),
      thief.post(`${root}/customers`, { name: 'X' }),
      thief.post(`${root}/customers/import`, { rows: [{ name: 'X' }] }),
      thief.post(`${root}/customers/export`),
      thief.get(`${root}/products`),
      thief.post(`${root}/products/import`, { rows: [{ name: 'X' }] }),
      thief.get(base),
      thief.post(base, body()),
      thief.get(`${root}/sales-summary`),
      // The thief's own product under a variant path mixed with the victim's variant.
      thief.patch(`/businesses/${own}/products/${ownProduct.id}/variants/${variantId}`, {
        price: 1,
      }),
      thief.post(`/businesses/${own}/orders`, body()),
      thief.post(`/businesses/${own}/orders`, { ...body(), customerId: ownCustomer.id }),
    ];
    for (const attempt of collections) expect((await attempt).status).toBe(404);

    expect(await stock()).toBe(9);
    for (const path of ['customers', 'products']) {
      const list = await thief.get(`/businesses/${own}/${path}`).expect(200);
      expect(list.body.data.items).toHaveLength(1);
    }
    expect((await thief.get(`/businesses/${own}/orders`)).body.data.items).toHaveLength(0);
  });
});
