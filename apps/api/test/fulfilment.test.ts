import type {
  NotificationsDto,
  OperationsDto,
  OrderDetailDto,
  OrderPaymentsDto,
  PaymentDto,
  PayPageDto,
  StockMismatchDto,
} from '@kasuwa/shared-types';
import { randomBytes, randomUUID } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';
import { upgradeData } from '../src/database/upgrade.js';
import { sweepAutomations } from '../src/modules/automations/engine.js';
import { OrderModel, PaymentModel } from '../src/modules/orders/order.model.js';
import { confirmAttempt } from '../src/modules/payments/confirm.js';
import { flutterwave } from '../src/modules/payments/flutterwave.js';
import { PaymentAttemptModel } from '../src/modules/payments/payment.model.js';
import { paystack } from '../src/modules/payments/paystack.js';
import { VariantModel } from '../src/modules/products/product.model.js';
import { SecretBox } from '../src/utils/secret-box.js';
import { FakePay, PAYSTACK_KEY } from './fake-pay.js';
import {
  WEB_ORIGIN,
  addMember,
  api,
  createBusiness,
  createCustomer,
  createProduct,
  ctx,
  signUp,
} from './harness.js';

afterEach(() => {
  ctx.payments = null;
});
/** Two dresses. */
const TOTAL = 3_000_000;

async function setup() {
  const owner = await signUp('owner@example.com', 'Owner');
  const id = await createBusiness(owner);
  const base = `/businesses/${id}`;
  const product = await createProduct(owner, id);
  const customer = await createCustomer(owner, id);
  const variantId = product.variants[0]?.id ?? '';
  const place = async (extra: object = {}, quantity = 2) => {
    const res = await owner
      .post(`${base}/orders`, {
        idempotencyKey: randomUUID(),
        customerId: customer.id,
        items: [{ variantId, quantity }],
        ...extra,
      })
      .expect(201);
    const { id: orderId } = res.body.data as OrderDetailDto;
    const path = `${base}/orders/${orderId}`;
    const post = (action: string, body: object = {}) => owner.post(`${path}/${action}`, body);
    return {
      id: orderId,
      path,
      post,
      get: async () => (await owner.get(path).expect(200)).body.data as OrderDetailDto,
      mark: (status: string, body: object = {}) => post('fulfilment', { status, ...body }),
      part: (amount: number, body: object = {}) =>
        post('payment', { method: 'bank_transfer', amount, idempotencyKey: randomUUID(), ...body }),
      back: (quantity: number, body: object = {}) =>
        post('return', {
          idempotencyKey: randomUUID(),
          reason: 'Too small',
          restock: true,
          items: [{ variantId, quantity }],
          ...body,
        }),
    };
  };
  const stock = async () =>
    (await VariantModel.findOne({ businessId: id, _id: variantId }).lean())?.quantity;
  const operations = async () =>
    (await owner.get(`${base}/operations`).expect(200)).body.data as OperationsDto;
  const view = async (name: string) =>
    (
      (await owner.get(`${base}/orders?view=${name}`).expect(200)).body.data.items as {
        id: string;
      }[]
    ).length;
  const payments = async () =>
    (await owner.get(`${base}/payments`).expect(200)).body.data.items as PaymentDto[];
  return { owner, id, base, customer, variantId, place, stock, operations, view, payments };
}

describe('part payments', () => {
  it('add up, and complete the order exactly', async () => {
    const { place, operations, payments } = await setup();
    const order = await place();
    await order.part(1_000_000).expect(200);
    expect(await order.get()).toMatchObject({
      paymentStatus: 'partially_paid',
      paidAmount: 1_000_000,
      balance: 2_000_000,
    });
    expect((await operations()).outstanding).toBe(2_000_000);
    const tooMuch = await order.part(2_000_001).expect(400);
    expect(tooMuch.body.error.details[0].path).toBe('amount');
    // Without an amount, the rest.
    await order.post('payment', { method: 'cash' }).expect(200);
    expect(await order.get()).toMatchObject({
      paymentStatus: 'paid',
      paidAmount: TOTAL,
      balance: 0,
    });
    expect((await payments()).map((p) => p.amount)).toEqual([2_000_000, 1_000_000]);
  });

  it('are not needed for an order that a discount covers', async () => {
    const { place } = await setup();
    const order = await place({ discount: TOTAL });
    expect(await order.get()).toMatchObject({ total: 0, balance: 0, paymentStatus: 'unpaid' });
    await order.post('payment', { method: 'cash', idempotencyKey: randomUUID() }).expect(200);
    expect(await order.get()).toMatchObject({ paymentStatus: 'paid', paidAmount: 0 });
  });

  it('are recorded once when a request is repeated, and need a key', async () => {
    const { id, place } = await setup();
    const order = await place();
    await order.post('payment', { method: 'cash', amount: 5 }).expect(400);
    const request = { idempotencyKey: randomUUID() };
    const all = await Promise.all([1, 2, 3].map(() => order.part(1_000_000, request)));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect((await order.get()).paidAmount).toBe(1_000_000);
    expect(await PaymentModel.countDocuments({ businessId: id })).toBe(1);
    const other = await order.part(2_000_000, request).expect(409);
    expect(other.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('never exceed the total, also at the same moment', async () => {
    const { place } = await setup();
    const order = await place();
    const all = await Promise.all([1, 2, 3].map(() => order.part(1_400_000)));
    expect(all.map((r) => r.status).sort()).toEqual([200, 200, 400]);
    expect((await order.get()).balance).toBe(200_000);
  });

  it('do not count as revenue until the order is paid', async () => {
    const { owner, base, place } = await setup();
    const order = await place();
    const revenue = async () =>
      (await owner.get(`${base}/sales-summary`).expect(200)).body.data.revenue as number;
    await order.part(1_000_000).expect(200);
    expect(await revenue()).toBe(0);
    await order.post('payment', { method: 'cash' }).expect(200);
    const refund = { reason: 'Stain', amount: 500_000, idempotencyKey: randomUUID() };
    await order.post('refund', refund).expect(200);
    await order.post('refund', refund).expect(200);
    expect(await order.get()).toMatchObject({ paymentStatus: 'paid', refundedAmount: 500_000 });
    expect(await revenue()).toBe(TOTAL - 500_000);
    const more = { ...refund, amount: TOTAL, idempotencyKey: randomUUID() };
    await order.post('refund', more).expect(400);
    await order.post('refund', { reason: 'All of it' }).expect(200);
    expect(await order.get()).toMatchObject({ paymentStatus: 'refunded', refundedAmount: TOTAL });
    expect(await revenue()).toBe(0);
  });

  it('must be refunded before the order is cancelled', async () => {
    const { place, stock } = await setup();
    const order = await place();
    await order.part(1_000_000).expect(200);
    await order.post('cancel', { reason: 'Changed mind' }).expect(409);
    const some = { reason: 'Half', amount: 500_000, idempotencyKey: randomUUID() };
    await order.post('refund', some).expect(409);
    await order.post('refund', { reason: 'Changed mind' }).expect(200);
    await order.post('cancel', { reason: 'Changed mind' }).expect(200);
    expect(await stock()).toBe(10);
  });

  it('with the reference of another payment are refused, unless someone confirms it', async () => {
    const { place } = await setup();
    const [first, second] = [await place(), await place()];
    const transfer = { method: 'bank_transfer', reference: 'GTB-778812' };
    await first.post('payment', transfer).expect(200);
    const res = await second.post('payment', transfer).expect(409);
    expect(res.body).toMatchObject({
      message: /already recorded for order #1/,
      error: { code: 'DUPLICATE_REFERENCE' },
    });
    expect((await second.get()).paymentStatus).toBe('unpaid');
    await second.post('payment', { ...transfer, sharedReference: true }).expect(200);
  });
});

describe('online payments of a part', () => {
  async function online() {
    const base = await setup();
    const pay = new FakePay();
    ctx.payments = {
      providers: { paystack: paystack(pay.fetch), flutterwave: flutterwave(pay.fetch) },
      secrets: new SecretBox(randomBytes(32).toString('base64')),
    };
    await base.owner
      .post(`${base.base}/payment-accounts`, { provider: 'paystack', secretKey: PAYSTACK_KEY })
      .expect(200);
    const order = await base.place();
    const res = await order.post('payment-link').expect(200);
    const { link } = res.body.data as OrderPaymentsDto;
    const page = `/api/v1${new URL(link?.url ?? '').pathname}`;
    const post = (action: string, body: object = {}) =>
      api.post(`${page}/${action}`).set('Origin', WEB_ORIGIN).send(body);
    const checkout = () => post('checkout', { email: 'z@example.com' });
    const check = async () => {
      await PaymentAttemptModel.updateMany({ businessId: base.id }, { checkedAt: new Date(0) });
      return (await post('check').expect(200)).body.data as PayPageDto;
    };
    const problems = async () =>
      ((await base.owner.get(`${order.path}/payments`).expect(200)).body.data as OrderPaymentsDto)
        .problems;
    return { ...base, pay, order, checkout, check, problems };
  }

  it('ask for the rest only', async () => {
    const { order, checkout, check, problems, pay } = await online();
    await checkout().expect(200);
    await order.part(1_000_000).expect(200);
    await checkout().expect(200);
    expect(pay.transactions.map((t) => t.amount)).toEqual([TOTAL, 2_000_000]);
    expect(await check()).toMatchObject({ amount: 2_000_000, alreadyPaid: 1_000_000 });
    // The rest, and a fee of the provider that the customer had to pay.
    pay.pay({ amount: 2_030_000 }, 1);
    expect(await check()).toMatchObject({ status: 'paid', amount: TOTAL, alreadyPaid: 0 });
    expect(await order.get()).toMatchObject({ paymentStatus: 'paid', paidAmount: TOTAL });
    expect(await problems()).toEqual([]);
  });

  it('count what arrived if it was too little, until the rest arrives', async () => {
    const { order, checkout, check, problems, pay } = await online();
    await checkout().expect(200);
    pay.pay({ amount: 1_000_000 });
    expect((await check()).status).toBe('payable');
    expect(await order.get()).toMatchObject({
      paymentStatus: 'partially_paid',
      balance: 2_000_000,
    });
    expect(await problems()).toMatchObject([{ problem: 'underpaid', amount: 1_000_000 }]);
    await order.post('payment', { method: 'cash' }).expect(200);
    expect(await problems()).toEqual([]);
  });

  it('report the part that has to be returned if too much arrived', async () => {
    const { id, order, checkout, check, problems, pay } = await online();
    await checkout().expect(200);
    await order.part(1_000_000).expect(200);
    pay.pay();
    expect((await check()).status).toBe('paid');
    expect(await order.get()).toMatchObject({ paymentStatus: 'paid', paidAmount: TOTAL });
    expect(await problems()).toMatchObject([{ problem: 'overpaid', amount: 1_000_000 }]);
    // Then Paystack takes all of it back, also the part that counted.
    pay.pay({ status: 'reversed' });
    const attempt = await PaymentAttemptModel.findOne({ businessId: id }).lean();
    if (attempt) await confirmAttempt(ctx, attempt);
    expect(await problems()).toMatchObject([{ problem: 'reversed', amount: TOTAL }]);
  });

  it('for returned goods are reported and not credited', async () => {
    const { order, checkout, check, problems, pay } = await online();
    await checkout().expect(200);
    await order.mark('delivered').expect(200);
    await order.back(2).expect(200);
    pay.pay();
    expect((await check()).status).toBe('closed');
    expect((await order.get()).paidAmount).toBe(0);
    expect(await problems()).toMatchObject([{ problem: 'order_cancelled', amount: TOTAL }]);
  });
});

describe('packing and delivery', () => {
  it('follow the allowed steps, with courier and tracking', async () => {
    const { place } = await setup();
    const order = await place();
    await order.mark('delivery_failed', { reason: 'No' }).expect(409);
    await order.mark('returned').expect(400);
    await order.mark('processing').expect(200);
    await order.mark('ready').expect(200);
    await order.mark('processing').expect(409);
    await order.mark('shipped', { courier: 'GIG', trackingReference: 'GIG-1' }).expect(200);
    expect(await order.get()).toMatchObject({ courier: 'GIG', trackingReference: 'GIG-1' });
    await order.post('cancel', { reason: 'Too late' }).expect(409);
    await order.mark('delivery_failed').expect(400);
    await order.mark('delivery_failed', { reason: 'Nobody at home' }).expect(200);
    await order.mark('shipped', { courier: 'Own rider' }).expect(200);
    expect(await order.get()).toMatchObject({ courier: 'Own rider', trackingReference: null });
    await order.mark('delivered').expect(200);
    await order.mark('shipped').expect(409);
    expect((await order.get()).events.map((e) => e.detail)).toContain('Nobody at home');
  });

  it('are not possible for a cancelled order', async () => {
    const { place } = await setup();
    const order = await place();
    await order.post('cancel', { reason: 'Changed her mind' }).expect(200);
    await order.mark('shipped').expect(409);
    expect(await order.get()).toMatchObject({
      status: 'cancelled',
      fulfilmentStatus: 'unfulfilled',
    });
  });

  it('take each step once at the same moment', async () => {
    const { place } = await setup();
    const order = await place();
    const all = await Promise.all([order.mark('shipped'), order.mark('shipped')]);
    expect(all.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('allow a new fee until the order is paid, and new details until it is shipped', async () => {
    const { owner, place } = await setup();
    const order = await place({ discount: 100_000 });
    const change = (body: object) => owner.patch(`${order.path}/delivery`, body);
    await change({}).expect(400);
    await change({
      deliveryFee: 250_000,
      deliveryAddress: '5 Admiralty Way, Lekki',
      deliveryContactName: 'Tunde',
      deliveryContactPhone: '08030000009',
      deliveryInstructions: 'Call at the gate',
    }).expect(200);
    const changed = await order.get();
    expect(changed).toMatchObject({
      total: TOTAL - 100_000 + 250_000,
      deliveryContact: { name: 'Tunde', phone: '08030000009' },
      deliveryInstructions: 'Call at the gate',
    });
    expect(JSON.stringify(changed.events)).not.toMatch(/Tunde|Admiralty/);
    await order.part(TOTAL - 100_000).expect(200);
    await change({ deliveryFee: 0 }).expect(200);
    // Nothing is left to pay.
    expect(await order.get()).toMatchObject({ paymentStatus: 'paid', balance: 0 });
    await change({ deliveryFee: 100 }).expect(409);
    await change({ deliveryAddress: '6 Admiralty Way' }).expect(200);
    await order.mark('shipped').expect(200);
    await change({ deliveryAddress: '7 Admiralty Way' }).expect(409);
  });

  it('do not lower the total below what was paid', async () => {
    const { owner, place } = await setup();
    const order = await place({ deliveryFee: 500_000 });
    await order.part(TOTAL + 100_000).expect(200);
    await owner.patch(`${order.path}/delivery`, { deliveryFee: 0 }).expect(400);
  });
});

describe('returns', () => {
  it('put goods back in stock once, and only if they can be sold', async () => {
    const { place, stock } = await setup();
    const order = await place({}, 3);
    await order.back(1).expect(409);
    await order.post('payment', { method: 'cash' }).expect(200);
    await order.mark('delivered').expect(200);
    const request = { idempotencyKey: randomUUID() };
    await Promise.all([order.back(1, request), order.back(1, request)]);
    expect(await stock()).toBe(8);
    expect(await order.get()).toMatchObject({
      fulfilmentStatus: 'delivered',
      items: [{ quantity: 3, returnedQuantity: 1, unitPrice: 1_500_000 }],
    });
    await order.back(3).expect(400);
    await order.back(1, { items: [{ variantId: order.id, quantity: 1 }] }).expect(400);
    await order.back(2, { restock: false, reason: 'Torn' }).expect(200);
    expect(await stock()).toBe(8);
    // The money is a separate decision.
    expect(await order.get()).toMatchObject({
      fulfilmentStatus: 'returned',
      paymentStatus: 'paid',
    });
    await order.back(1).expect(409);
  });

  it('of a failed delivery are complete, and end the expectation of money', async () => {
    const { place, operations, stock } = await setup();
    const order = await place();
    await order.mark('shipped').expect(200);
    await order.mark('delivery_failed', { reason: 'Refused' }).expect(200);
    expect((await operations()).views.delivery_failed).toBe(1);
    await order.back(1).expect(400);
    await order.back(2).expect(200);
    expect(await stock()).toBe(10);
    expect(await order.get()).toMatchObject({ fulfilmentStatus: 'returned', balance: 0 });
    expect(await operations()).toMatchObject({ outstanding: 0, views: { delivery_failed: 0 } });
    await order.post('payment', { method: 'cash' }).expect(409);
  });
});

describe('what needs attention', () => {
  it('is counted and listed by the same rules', async () => {
    const { place, operations, view } = await setup();
    const [toPack, toShip, toCollect, partPaid, old] = [
      await place({}, 1),
      await place({}, 1),
      await place({}, 1),
      await place({}, 1),
      await place({}, 1),
    ];
    await toPack.post('payment', { method: 'cash' }).expect(200);
    await toShip.mark('ready').expect(200);
    await toCollect.mark('delivered').expect(200);
    await partPaid.part(100).expect(200);
    const past = new Date(Date.now() - 49 * 3_600_000);
    await OrderModel.collection.updateOne(
      { _id: new Types.ObjectId(old.id) },
      { $set: { createdAt: past } },
    );
    const { views, outstanding } = await operations();
    expect(views).toEqual({
      to_pack: 1,
      to_ship: 1,
      delivery_failed: 0,
      to_collect: 1,
      part_paid: 1,
      unpaid_old: 1,
    });
    expect(outstanding).toBe(4 * 1_500_000 - 100);
    for (const [name, count] of Object.entries(views)) expect(await view(name)).toBe(count);
  });

  it('includes stock that something else has changed', async () => {
    const { owner, id, base, variantId, place } = await setup();
    await place();
    const check = async () =>
      (await owner.get(`${base}/stock-check`).expect(200)).body.data as StockMismatchDto[];
    expect(await check()).toEqual([]);
    await VariantModel.updateOne({ businessId: id, _id: variantId }, { quantity: 3 });
    expect(await check()).toMatchObject([{ name: 'Ankara dress', quantity: 3, recorded: 8 }]);
  });

  it('can start an automation when a delivery fails', async () => {
    const { owner, base, place } = await setup();
    const made = await owner
      .post(`${base}/automations`, {
        name: 'Failed',
        trigger: 'order_delivery_failed',
        delayMinutes: 0,
        conditions: [],
        actions: [{ type: 'notify', to: 'team', text: '{{order_number}}: {{order_balance}} open' }],
      })
      .expect(201);
    await owner.post(`${base}/automations/${made.body.data.id}/activate`).expect(200);
    const order = await place();
    await order.part(1_000_000).expect(200);
    await order.mark('shipped').expect(200);
    await order.mark('delivery_failed', { reason: 'Wrong address' }).expect(200);
    await sweepAutomations(ctx);
    const res = await owner.get(`${base}/notifications`).expect(200);
    expect((res.body.data as NotificationsDto).items[0]?.text).toBe('#1: NGN 20,000 open');
  });
});

describe('orders and conversations', () => {
  it('are linked only if they belong to the same customer', async () => {
    const { owner, base, customer, variantId, place } = await setup();
    const write = (phone: string) =>
      owner.post(`${base}/simulated-messages`, { phone, name: 'Someone', text: 'Hi' }).expect(200);
    await write('08039999999');
    const list = await owner.get(`${base}/conversations`).expect(200);
    const strange = list.body.data.items[0] as { id: string; customer: { id: string } };
    const body = {
      idempotencyKey: randomUUID(),
      customerId: customer.id,
      items: [{ variantId, quantity: 1 }],
    };
    await owner.post(`${base}/orders`, { ...body, conversationId: strange.id }).expect(404);
    const own = await place({ customerId: strange.customer.id, conversationId: strange.id });
    expect(await own.get()).toMatchObject({ conversationId: strange.id, source: 'team' });
    await owner.delete(`${base}/customers/${strange.customer.id}`).expect(200);
    expect((await own.get()).conversationId).toBeNull();
  });
});

describe('access', () => {
  it('is separate for each business, and money needs its own permission', async () => {
    const { owner, id, base, place, variantId } = await setup();
    const order = await place();
    const { client: seller } = await addMember(owner, id, 'seller@example.com', 'sales_agent');
    const part = { method: 'cash', amount: 5, idempotencyKey: randomUUID() };
    await seller.post(`${order.path}/payment`, part).expect(403);
    await seller.patch(`${order.path}/delivery`, { deliveryFee: 5 }).expect(200);
    const thief = await signUp('thief@example.com');
    const own = await createBusiness(thief, 'Thief Ltd');
    const back = {
      idempotencyKey: randomUUID(),
      reason: 'Theft',
      restock: true,
      items: [{ variantId, quantity: 1 }],
    };
    for (const path of [order.path, order.path.replace(id, own)]) {
      expect((await thief.patch(`${path}/delivery`, { deliveryFee: 0 })).status).toBe(404);
      expect((await thief.post(`${path}/return`, back)).status).toBe(404);
      expect((await thief.post(`${path}/payment`, part)).status).toBe(404);
    }
    expect((await thief.get(`${base}/operations`)).status).toBe(404);
    expect((await thief.get(`${base}/stock-check`)).status).toBe(404);
  });
});

describe('orders of earlier versions', () => {
  it('are brought up to date once', async () => {
    const { owner, id, base, place, payments } = await setup();
    const [paid, refunded, unpaid] = [await place(), await place(), await place()];
    await paid.post('payment', { method: 'cash' }).expect(200);
    await refunded.post('payment', { method: 'cash' }).expect(200);
    const { db } = mongoose.connection;
    if (!db) throw new Error('Not connected');
    const businessId = new Types.ObjectId(id);
    // As they were stored before.
    await db.collection('orders').updateMany(
      { businessId },
      {
        $unset: {
          paidAmount: '',
          refundedAmount: '',
          source: '',
          'items.$[].returnedQuantity': '',
        },
      },
    );
    await db
      .collection('orders')
      .updateOne({ _id: new Types.ObjectId(refunded.id) }, { $set: { paymentStatus: 'refunded' } });
    await db
      .collection('payments')
      .updateMany({ businessId }, { $unset: { kind: '' }, $set: { status: 'succeeded' } });
    await db
      .collection('payments')
      .updateOne({ orderId: new Types.ObjectId(refunded.id) }, { $set: { status: 'refunded' } });
    await db
      .collection('payments')
      .createIndex({ businessId: 1, orderId: 1 }, { unique: true, name: 'businessId_1_orderId_1' });
    await upgradeData(ctx.logger);
    await upgradeData(ctx.logger);
    expect(await paid.get()).toMatchObject({ paidAmount: TOTAL, balance: 0, source: 'team' });
    expect(await refunded.get()).toMatchObject({ paidAmount: TOTAL, refundedAmount: TOTAL });
    expect(await unpaid.get()).toMatchObject({ balance: TOTAL, items: [{ returnedQuantity: 0 }] });
    expect((await payments()).map((p) => p.kind).sort()).toEqual(['payment', 'payment', 'refund']);
    // Several payments for one order are possible now.
    await unpaid.part(5).expect(200);
    await unpaid.part(5).expect(200);
    const res = await owner.get(`${base}/sales-summary`).expect(200);
    expect(res.body.data.revenue).toBe(TOTAL);
  });
});
