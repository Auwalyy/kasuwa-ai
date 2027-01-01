import type { AgentDto, ReportDto } from '@kasuwa/shared-types';
import { Types } from 'mongoose';
import { beforeEach, expect, test } from 'vitest';
import {
  DEMO_BUSINESS_ID,
  DEMO_PEOPLE,
  createDemo,
  hasDemo,
  removeDemo,
} from '../scripts/demo-data.js';
import { BusinessModel } from '../src/modules/businesses/business.model.js';
import { ConversationModel } from '../src/modules/conversations/conversation.model.js';
import { CustomerModel } from '../src/modules/customers/customer.model.js';
import { OrderEventModel, OrderModel, PaymentModel } from '../src/modules/orders/order.model.js';
import { StockMovementModel, VariantModel } from '../src/modules/products/product.model.js';
import { tenantModels } from '../src/modules/privacy/deletion.js';
import { UserModel } from '../src/modules/users/user.model.js';
import { api, createBusiness, createCustomer, createProduct, signIn, signUp } from './harness.js';

const businessId = DEMO_BUSINESS_ID;
const base = `/businesses/${businessId.toString()}`;
const options = { password: 'demo password 1', now: Date.now(), model: 'm', hasEmbedder: true };

beforeEach(async () => {
  await createDemo({ ...options, now: Date.now() });
});

test('the demo people can sign in, each with their role', async () => {
  for (const { email, role } of DEMO_PEOPLE) {
    const client = await signIn(email, options.password);
    expect(client.state.businesses).toMatchObject([
      { role, business: { id: businessId.toString() } },
    ]);
  }
});

test('stock, payments and orders add up', async () => {
  const variants = await VariantModel.find({ businessId }).lean();
  for (const { _id, quantity } of variants) {
    const movements = await StockMovementModel.find({ businessId, variantId: _id }).sort({
      _id: 1,
    });
    let stock = 0;
    for (const { change } of movements) {
      stock += change;
      expect(stock).toBeGreaterThanOrEqual(0);
    }
    expect(stock).toBe(quantity);
  }
  const orders = await OrderModel.find({ businessId }).lean();
  expect(new Set(orders.map((o) => o.fulfilmentStatus)).size).toBe(7);
  expect(new Set(orders.map((o) => o.paymentStatus)).size).toBe(4);
  for (const order of orders) {
    const entries = await PaymentModel.find({ businessId, orderId: order._id }).lean();
    const sum = (kind: string) =>
      entries.filter((e) => e.kind === kind).reduce((total, e) => total + e.amount, 0);
    expect(order.total).toBe(order.subtotal - order.discount + order.deliveryFee);
    expect([sum('payment'), sum('refund')]).toEqual([order.paidAmount, order.refundedAmount]);
    expect(order.paidAt !== null).toBe(order.paidAmount === order.total);
  }
  const business = await BusinessModel.findById(businessId).orFail();
  expect(business.lastOrderNumber).toBe(Math.max(...orders.map((o) => o.number)));
});

test('nothing lies in the future, and events follow each other', async () => {
  const events = await OrderEventModel.find({ businessId }).sort({ _id: 1 }).lean();
  const latest = new Map<string, number>();
  for (const { orderId, type, createdAt } of events) {
    const at = createdAt.getTime();
    expect(at).toBeLessThanOrEqual(Date.now());
    expect(at).toBeGreaterThanOrEqual(latest.get(orderId.toString()) ?? 0);
    if (!latest.has(orderId.toString())) expect(type).toBe('created');
    latest.set(orderId.toString(), at);
  }
});

test('the app shows it, and can work with it', async () => {
  const owner = await signIn('owner@demo.example.com', options.password);
  const report = (await owner.get(`${base}/reports?days=30`).expect(200)).body.data as ReportDto;
  expect(report.revenue).toBeGreaterThan(0);
  expect(report.stockMismatches).toBe(0);
  expect(report.funnel.paid).toBeGreaterThan(0);

  // The agent may use the documents, but a person has to switch it on.
  const agents = (await owner.get(`${base}/agents`).expect(200)).body.data as AgentDto[];
  expect(agents).toMatchObject([{ status: 'draft' }]);
  expect(agents[0]?.knowledge).toHaveLength(3);

  // The next order continues the numbers.
  const customer = await CustomerModel.findOne({ businessId }).orFail();
  const variant = await VariantModel.findOne({ businessId, quantity: { $gt: 5 } }).orFail();
  const last = (await BusinessModel.findById(businessId).orFail()).lastOrderNumber;
  const order = await owner
    .post(`${base}/orders`, {
      idempotencyKey: 'an-order-after-the-demo',
      customerId: customer.id,
      items: [{ variantId: variant.id, quantity: 1 }],
    })
    .expect(201);
  expect(order.body.data.number).toBe(last + 1);
});

test('no demo customer can be reached', async () => {
  const customers = await CustomerModel.find({ businessId }).lean();
  // No mobile network in Nigeria has numbers that start with 0800 000.
  for (const { phone, email } of customers) {
    expect(phone).toMatch(/^\+2348000000\d{3}$/);
    expect(email).toBeNull();
  }
  expect(await ConversationModel.distinct('channel', { businessId })).toEqual(['simulator']);
});

test('a reset removes the demo shop only', async () => {
  const other = await signUp('real@example.com');
  const otherId = await createBusiness(other);
  await createProduct(other, otherId);
  await createCustomer(other, otherId);

  await removeDemo();
  expect(await hasDemo()).toBe(false);
  for (const model of tenantModels()) expect(await model.countDocuments({ businessId })).toBe(0);
  const mine = { businessId: new Types.ObjectId(otherId) };
  expect(await CustomerModel.countDocuments(mine)).toBe(1);
  expect(await VariantModel.countDocuments(mine)).toBe(1);
  expect(await UserModel.countDocuments({ email: 'real@example.com' })).toBe(1);

  await createDemo({ ...options, password: 'demo password 2', now: Date.now() });
  await signIn('owner@demo.example.com', 'demo password 2');
  await api
    .post('/api/v1/auth/login')
    .send({ email: 'owner@demo.example.com', password: options.password })
    .expect(401);
});
