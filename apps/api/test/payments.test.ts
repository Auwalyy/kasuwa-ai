import type {
  OrderDetailDto,
  OrderPaymentsDto,
  PaymentAccountDto,
  PayPageDto,
} from '@kasuwa/shared-types';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditLogModel } from '../src/modules/audit/audit.model.js';
import { BusinessModel } from '../src/modules/businesses/business.model.js';
import { CustomerModel } from '../src/modules/customers/customer.model.js';
import { PaymentModel } from '../src/modules/orders/order.model.js';
import { sweepPayments } from '../src/modules/payments/confirm.js';
import { flutterwave } from '../src/modules/payments/flutterwave.js';
import { PaymentAccountModel, PaymentAttemptModel } from '../src/modules/payments/payment.model.js';
import { paystack } from '../src/modules/payments/paystack.js';
import { SecretBox } from '../src/utils/secret-box.js';
import {
  FLUTTERWAVE_KEY,
  FakePay,
  PAYSTACK_KEY,
  SIGNING_SECRET,
  legacySignature,
  signature,
} from './fake-pay.js';
import {
  addMember,
  api,
  createBusiness,
  createCustomer,
  createProduct,
  ctx,
  signUp,
  type Client,
} from './harness.js';

let pay: FakePay;
beforeEach(() => {
  pay = new FakePay();
  ctx.payments = {
    providers: { paystack: paystack(pay.fetch), flutterwave: flutterwave(pay.fetch) },
    secrets: new SecretBox(randomBytes(32).toString('base64')),
  };
});
afterEach(() => {
  vi.useRealTimers();
  ctx.payments = null;
});

const connect = async (client: Client, id: string, provider = 'paystack', secretKey?: string) =>
  (
    await client
      .post(`/businesses/${id}/payment-accounts`, {
        provider,
        secretKey: secretKey ?? (provider === 'paystack' ? PAYSTACK_KEY : FLUTTERWAVE_KEY),
      })
      .expect(200)
  ).body.data as PaymentAccountDto;

async function setup(provider = 'paystack') {
  const owner = await signUp('owner@example.com', 'Owner');
  const id = await createBusiness(owner);
  const account = await connect(owner, id, provider);
  const product = await createProduct(owner, id);
  const customer = await createCustomer(owner, id, { email: 'zainab@example.com' });
  const base = `/businesses/${id}`;
  const placed = await owner
    .post(`${base}/orders`, {
      idempotencyKey: randomUUID(),
      customerId: customer.id,
      items: [{ variantId: product.variants[0]?.id, quantity: 2 }],
      deliveryFee: 50,
    })
    .expect(201);
  const orderPath = `${base}/orders/${(placed.body.data as OrderDetailDto).id}`;
  const order = async () => (await owner.get(orderPath).expect(200)).body.data as OrderDetailDto;
  const payments = async () =>
    (await owner.get(`${orderPath}/payments`).expect(200)).body.data as OrderPaymentsDto;
  const linked = await owner.post(`${orderPath}/payment-link`, {}).expect(200);
  const link = (linked.body.data as OrderPaymentsDto).link?.url ?? '';
  const page = `/api/v1${new URL(link).pathname}`;
  const checkout = (body: object = {}) =>
    api.post(`${page}/checkout`).set('Origin', 'http://localhost:3000').send(body);
  const check = async () =>
    (await api.post(`${page}/check`).set('Origin', 'http://localhost:3000').expect(200)).body
      .data as PayPageDto;
  const hook = (content: object, headers?: object, target = account) => {
    const body = JSON.stringify(content);
    return api
      .post(new URL(target.webhookUrl).pathname)
      .set('Content-Type', 'application/json')
      .set({ ...legacySignature(body), ...headers })
      .send(body);
  };
  const event = (at = -1) => ({
    event: 'charge.success',
    data: { reference: pay.transactions.at(at)?.reference, status: 'success', amount: 1 },
  });
  /** Waiting between checks is part of the protection, but would slow the tests down. */
  const later = () => PaymentAttemptModel.updateMany({ businessId: id }, { checkedAt: null });
  return {
    owner,
    id,
    base,
    account,
    customer,
    orderPath,
    order,
    payments,
    link,
    page,
    checkout,
    check,
    hook,
    event,
    later,
  };
}
const TOTAL = 3_000_050;

describe('connecting an account', () => {
  it('checks the key, stores it encrypted and never returns it', async () => {
    const { owner, id, base, account } = await setup();
    expect(account).toMatchObject({
      provider: 'paystack',
      mode: 'test',
      error: null,
      webhookReady: true,
      secretHash: null,
    });
    const stored = await PaymentAccountModel.findOne({ businessId: id }).lean();
    expect(stored?.secretKey).toMatch(/^v1\./);
    const listed = await owner.get(`${base}/payment-accounts`).expect(200);
    for (const text of [JSON.stringify(stored), JSON.stringify(listed.body)]) {
      expect(text).not.toContain(PAYSTACK_KEY);
    }
    const [entry] = await AuditLogModel.find({
      businessId: id,
      action: 'payment_account.connected',
    }).lean();
    expect(entry?.metadata).toEqual({ provider: 'paystack', mode: 'test' });
  });

  it('refuses a wrong key, a public key and an outage without storing anything', async () => {
    const owner = await signUp('owner@example.com', 'Owner');
    const id = await createBusiness(owner);
    const path = `/businesses/${id}/payment-accounts`;
    const attempt = (secretKey: string, provider = 'paystack') =>
      owner.post(path, { provider, secretKey });
    await attempt('pk_test_0123456789abcdef').expect(400);
    await attempt(PAYSTACK_KEY, 'flutterwave').expect(400);
    const wrong = await attempt('sk_test_ffffffffffffffffffff').expect(400);
    expect(wrong.body.message).toBe('Paystack did not accept this key');
    pay.failures = [null];
    const outage = await attempt(PAYSTACK_KEY).expect(400);
    expect(outage.body.message).toContain('could not be reached');
    expect(await PaymentAccountModel.countDocuments({ businessId: id })).toBe(0);
  });

  it('is for owners only, and says when the server is not set up', async () => {
    const { owner, id, base } = await setup();
    for (const role of ['admin', 'manager'] as const) {
      const { client } = await addMember(owner, id, `${role}@example.com`, role);
      await client.get(`${base}/payment-accounts`).expect(403);
      await client
        .post(`${base}/payment-accounts`, { provider: 'paystack', secretKey: PAYSTACK_KEY })
        .expect(403);
      await client.delete(`${base}/payment-accounts/paystack`).expect(403);
    }
    ctx.payments = null;
    await owner.get(`${base}/payment-accounts`).expect(503);
  });
});

describe('paying an order', () => {
  it.each(['paystack', 'flutterwave'])('is confirmed by asking %s', async (provider) => {
    const { owner, id, base, order, check, checkout, page, customer, payments, later } =
      await setup(provider);
    const before = (await api.get(page).expect(200)).body.data as PayPageDto;
    expect(before).toEqual({
      businessName: 'Kano Textiles',
      orderNumber: 1,
      amount: TOTAL,
      alreadyPaid: 0,
      currency: 'NGN',
      status: 'payable',
      provider,
      test: true,
      needsEmail: false,
    });
    const opened = await checkout().expect(200);
    expect(opened.body.data.url).toContain(`https://checkout.${provider}.com/`);
    // Paystack counts in kobo and Flutterwave in naira.
    expect(pay.transactions).toMatchObject([
      { amount: provider === 'paystack' ? TOTAL : TOTAL / 100, email: 'zainab@example.com' },
    ]);
    expect((await check()).status).toBe('payable');
    expect((await order()).paymentStatus).toBe('unpaid');

    pay.pay();
    await later();
    expect((await check()).status).toBe('paid');
    const paid = await order();
    expect(paid).toMatchObject({ paymentStatus: 'paid', testPayment: true });
    expect(paid.events.map((e) => e.type)).toEqual([
      'created',
      'payment_link',
      'payment_confirmed',
    ]);
    expect(await PaymentModel.find({ businessId: id }).lean()).toMatchObject([
      { source: 'provider', provider, amount: TOTAL, test: true, kind: 'payment' },
    ]);
    expect((await payments()).problems).toEqual([]);
    const listed = await owner.get(`${base}/payments`).expect(200);
    expect(listed.body.data.items).toMatchObject([{ orderNumber: 1, provider, test: true }]);
    // No money was moved, so it is neither revenue nor a new customer.
    const summary = await owner.get(`${base}/sales-summary`).expect(200);
    expect(summary.body.data.revenue).toBe(0);
    const stored = await CustomerModel.findOne({ businessId: id, _id: customer.id }).lean();
    expect(stored?.leadStatus).toBe('new');
    await checkout().expect(409);
  });

  it('counts a live payment as revenue', async () => {
    const live = 'sk_live_0123456789abcdef';
    pay.keys.add(live);
    pay.domain = 'live';
    const { owner, id, base, order, check, checkout, customer } = await setup();
    await connect(owner, id, 'paystack', live);
    await checkout().expect(200);
    pay.pay();
    await check();
    expect(await order()).toMatchObject({ paymentStatus: 'paid', testPayment: false });
    const summary = await owner.get(`${base}/sales-summary`).expect(200);
    expect(summary.body.data.revenue).toBe(TOTAL);
    const stored = await CustomerModel.findOne({ businessId: id, _id: customer.id }).lean();
    expect(stored?.leadStatus).toBe('customer');
  });

  it('asks for an email address only when none is known, and does not keep it', async () => {
    const { id, page, checkout, customer } = await setup();
    await CustomerModel.updateOne({ businessId: id, _id: customer.id }, { email: null });
    expect((await api.get(page).expect(200)).body.data.needsEmail).toBe(true);
    const refused = await checkout().expect(400);
    expect(refused.body.error.details[0].path).toBe('email');
    await checkout({ email: 'payer@example.com' }).expect(200);
    expect(pay.transactions[0]?.email).toBe('payer@example.com');
    const stored = await CustomerModel.findOne({ businessId: id, _id: customer.id }).lean();
    expect(stored?.email).toBeNull();
  });

  it('opens the same payment page again, and never takes an amount from the browser', async () => {
    const { checkout } = await setup();
    const first = await checkout({ amount: 100 }).expect(200);
    const second = await checkout().expect(200);
    expect(second.body.data.url).toBe(first.body.data.url);
    expect(pay.transactions.map((t) => t.amount)).toEqual([TOTAL]);
  });

  it('opens a new page after the key was replaced, because the old account keeps the old one', async () => {
    const other = 'sk_test_another0123456789';
    pay.keys.add(other);
    const { owner, id, checkout } = await setup();
    await checkout().expect(200);
    await connect(owner, id, 'paystack', other);
    await checkout().expect(200);
    expect(pay.transactions).toHaveLength(2);
  });

  it('notices an earlier payment before it opens another page', async () => {
    const { checkout, order, later } = await setup();
    await checkout().expect(200);
    pay.pay();
    await later();
    await checkout().expect(409);
    expect(pay.transactions).toHaveLength(1);
    expect((await order()).paymentStatus).toBe('paid');
  });

  it('explains an outage, and reports a key that stopped working to the owner', async () => {
    const { owner, base, page, checkout } = await setup();
    pay.failures = [500];
    await checkout().expect(503);
    expect(await PaymentAttemptModel.find({ status: 'open' }, null, { crossTenant: true })).toEqual(
      [],
    );
    pay.keys.clear();
    const res = await checkout().expect(503);
    expect(res.body.message).toContain('ask the business');
    expect((await api.get(page).expect(200)).body.data.status).toBe('unavailable');
    const [account] = (await owner.get(`${base}/payment-accounts`).expect(200)).body.data;
    expect(account.error).toContain('no longer accepts the key');
  });

  it('gives no link for cancelled or paid orders, and closes an existing one', async () => {
    const { owner, orderPath, page, checkout } = await setup();
    await owner.post(`${orderPath}/cancel`, { reason: 'Changed mind' }).expect(200);
    expect((await api.get(page).expect(200)).body.data.status).toBe('closed');
    await checkout().expect(409);
    await owner.post(`${orderPath}/payment-link`, {}).expect(409);
    expect(pay.transactions).toEqual([]);
  });

  it('is not possible at a suspended business, and viewers cannot make links', async () => {
    const { owner, id, orderPath, page, checkout } = await setup();
    const { client } = await addMember(owner, id, 'viewer@example.com', 'viewer');
    await client.post(`${orderPath}/payment-link`, {}).expect(403);
    await client.post(`${orderPath}/check-payment`).expect(403);
    await BusinessModel.updateOne({ _id: id }, { suspendedAt: new Date() });
    await api.get(page).expect(404);
    await checkout().expect(404);
    expect(pay.transactions).toEqual([]);
  });

  it('does not trust strange answers of a provider', async () => {
    const { checkout, page, later, order } = await setup();
    const answer = (data: object) => {
      const fetcher = async () => Response.json({ status: true, message: 'OK', data });
      if (ctx.payments) ctx.payments.providers.paystack = paystack(fetcher);
    };
    const usual = ctx.payments?.providers.paystack;
    await checkout().expect(200);
    pay.pay();
    await later();
    answer({ status: 'success' });
    await api.post(`${page}/check`).set('Origin', 'http://localhost:3000').expect(503);
    expect((await order()).paymentStatus).toBe('unpaid');
    for (const url of ['http://checkout.paystack.com/x', 'javascript:alert(1)', 'x']) {
      answer({ authorization_url: url });
      const open = ctx.payments?.providers.paystack.createCheckout(PAYSTACK_KEY, {
        reference: 'x',
        amount: 100,
        currency: 'NGN',
        email: 'x@example.com',
        businessName: 'x',
        orderNumber: 1,
        returnUrl: 'https://example.com',
      });
      await expect(open).rejects.toMatchObject({ kind: 'refused' });
    }
    if (ctx.payments && usual) ctx.payments.providers.paystack = usual;
  });

  it('is not asked about with the key of the other mode', async () => {
    const live = 'sk_live_0123456789abcdef';
    pay.keys.add(live);
    const { owner, id, checkout, check, later, order } = await setup();
    await checkout().expect(200);
    pay.pay();
    await connect(owner, id, 'paystack', live);
    await later();
    pay.requests = [];
    await check();
    expect(pay.requests).toEqual([]);
    expect((await order()).paymentStatus).toBe('unpaid');
  });

  it('shows nothing for a wrong or malformed token', async () => {
    const { page } = await setup();
    await api.get(`${page.slice(0, -1)}${page.endsWith('A') ? 'B' : 'A'}`).expect(404);
    await api.get('/api/v1/pay/short').expect(404);
  });
});

describe('webhooks', () => {
  it('only cause a question: the provider decides, not the request', async () => {
    const { checkout, hook, event, order, owner, base } = await setup();
    await checkout().expect(200);
    // Properly signed, and it claims success. Paystack says that nothing was paid.
    await hook(event()).expect(200);
    expect((await order()).paymentStatus).toBe('unpaid');
    pay.pay();
    await hook(event()).expect(200);
    expect((await order()).paymentStatus).toBe('paid');
    const [account] = (await owner.get(`${base}/payment-accounts`).expect(200)).body.data;
    expect(account.lastWebhookAt).not.toBeNull();
  });

  it('settle an order once, however often they arrive', async () => {
    const { id, checkout, hook, event, order } = await setup();
    await checkout().expect(200);
    pay.pay();
    const all = await Promise.all([1, 2, 3, 4].map(() => hook(event())));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    await hook(event()).expect(200);
    const events = (await order()).events.filter((e) => e.type.startsWith('payment_'));
    expect(events.map((e) => e.type)).toEqual(['payment_link', 'payment_confirmed']);
    expect(await PaymentModel.countDocuments({ businessId: id })).toBe(1);
  });

  it('are refused without a valid signature', async () => {
    const { checkout, hook, event, account } = await setup();
    await checkout().expect(200);
    pay.pay();
    pay.requests = [];
    await hook(event(), { 'X-Paystack-Signature': '' }).expect(403);
    await hook(event(), legacySignature('{}')).expect(403);
    await hook(event(), legacySignature(JSON.stringify(event()), 'sk_test_other')).expect(403);
    await hook(
      event(),
      {},
      { ...account, webhookUrl: 'http://x/api/v1/webhooks/payments/1' },
    ).expect(404);
    expect(pay.requests).toEqual([]);
  });

  it('need the signing secret once it is stored', async () => {
    const { owner, base, checkout, hook, event, order } = await setup();
    const path = `${base}/payment-accounts/paystack/signing-secret`;
    await owner.post(path, { signingSecret: 'nonsense' }).expect(400);
    const saved = await owner.post(path, { signingSecret: SIGNING_SECRET }).expect(200);
    expect(saved.body.data.hasSigningSecret).toBe(true);
    expect(JSON.stringify(saved.body)).not.toContain(SIGNING_SECRET);
    await checkout().expect(200);
    pay.pay();
    const body = JSON.stringify(event());
    // The older signature, which only needs the key, does not count any more.
    await hook(event()).expect(403);
    await hook(event(), signature(body, 'whsec_other')).expect(403);
    const old = Math.floor(Date.now() / 1000) - 400;
    await hook(event(), signature(body, SIGNING_SECRET, old)).expect(403);
    await hook(event(), signature(body)).expect(200);
    expect((await order()).paymentStatus).toBe('paid');
  });

  it('from Flutterwave need the secret hash', async () => {
    const { checkout, hook, order, account } = await setup('flutterwave');
    await checkout().expect(200);
    const { id, reference } = pay.pay();
    const event = { event: 'charge.completed', data: { id, tx_ref: reference.slice(4) } };
    await hook(event).expect(403);
    await hook(event, { 'verif-hash': 'wrong' }).expect(403);
    await hook(event, { 'verif-hash': account.secretHash ?? '' }).expect(200);
    expect((await order()).paymentStatus).toBe('paid');
    expect(pay.requests.at(-1)).toBe(`GET /v3/transactions/${id}/verify`);
  });

  it('with the ID of another payment change nothing', async () => {
    const { checkout, hook, order, account } = await setup('flutterwave');
    await checkout().expect(200);
    const { reference } = pay.pay({ status: 'pending' });
    pay.transactions.push({ ...pay.pay({ status: 'pending' }), id: 7, reference: 'flw:other' });
    pay.pay();
    const event = { data: { id: 7, tx_ref: reference.slice(4) } };
    await hook(event, { 'verif-hash': account.secretHash ?? '' }).expect(200);
    expect((await order()).paymentStatus).toBe('unpaid');
  });

  it('are repeated by the provider if we could not ask, and ignored if they are not ours', async () => {
    const { checkout, hook, event, order } = await setup();
    await hook({ event: 'transfer.success', data: { reference: 'something' } }).expect(200);
    await hook({ event: 'other' }).expect(200);
    await checkout().expect(200);
    pay.pay();
    pay.failures = [502];
    await hook(event()).expect(503);
    expect((await order()).paymentStatus).toBe('unpaid');
    await hook(event()).expect(200);
    expect((await order()).paymentStatus).toBe('paid');
  });
});

describe('money that does not fit', () => {
  it('counts an underpaid amount, but never as paid in full', async () => {
    const { checkout, check, order, payments } = await setup();
    await checkout().expect(200);
    pay.pay({ amount: TOTAL - 1 });
    expect(await check()).toMatchObject({ status: 'payable', amount: 1, alreadyPaid: TOTAL - 1 });
    expect((await order()).paymentStatus).toBe('partially_paid');
    expect((await payments()).problems).toMatchObject([
      { problem: 'underpaid', amount: TOTAL - 1, orderNumber: 1 },
    ]);
  });

  it('does not accept another currency, another payment or the other mode', async () => {
    const { checkout, check, order, later } = await setup();
    await checkout().expect(200);
    pay.pay();
    pay.domain = 'live';
    await check();
    expect((await order()).paymentStatus).toBe('unpaid');
    pay.domain = 'test';
    pay.pay({ currency: 'KES' });
    await later();
    await check();
    expect((await order()).paymentStatus).toBe('unpaid');
  });

  it('accepts more than the price, because customers may pay the fee', async () => {
    const { checkout, check, id } = await setup();
    await checkout().expect(200);
    pay.pay({ amount: TOTAL + 45_000 });
    expect((await check()).status).toBe('paid');
    const payment = await PaymentModel.findOne({ businessId: id }).lean();
    expect(payment?.amount).toBe(TOTAL);
  });

  it('reports a second payment and one for a cancelled order, until a person solves it', async () => {
    const { owner, id, base, orderPath, checkout, hook, event, payments, order } = await setup();
    await checkout().expect(200);
    await owner.post(`${orderPath}/payment`, { method: 'cash' }).expect(200);
    pay.pay();
    await hook(event()).expect(200);
    await hook(event()).expect(200);
    const [problem] = (await payments()).problems;
    expect(problem).toMatchObject({ problem: 'already_paid', amount: TOTAL });
    expect(await PaymentModel.countDocuments({ businessId: id })).toBe(1);

    const { client: seller } = await addMember(owner, id, 'seller@example.com', 'sales_agent');
    const resolve = `${base}/payment-problems/${problem?.id}/resolve`;
    await seller.post(resolve, { reason: 'Returned' }).expect(403);
    await owner.post(resolve, { reason: 'Returned at Paystack' }).expect(200);
    await owner.post(resolve, { reason: 'Again' }).expect(404);
    expect((await owner.get(`${base}/payment-problems`).expect(200)).body.data).toEqual([]);
    expect((await order()).events.at(-1)).toMatchObject({
      type: 'payment_resolved',
      detail: 'Returned at Paystack',
    });
  });

  it('never reopens a cancelled order', async () => {
    const { owner, orderPath, checkout, hook, event, order, base } = await setup();
    await checkout().expect(200);
    await owner.post(`${orderPath}/cancel`, { reason: 'Changed mind' }).expect(200);
    pay.pay();
    await hook(event()).expect(200);
    expect(await order()).toMatchObject({ status: 'cancelled', paymentStatus: 'unpaid' });
    const listed = await owner.get(`${base}/payment-problems`).expect(200);
    expect(listed.body.data).toMatchObject([{ problem: 'order_cancelled' }]);
  });

  it('settles once when a person records the payment at the same moment', async () => {
    const { owner, id, orderPath, checkout, hook, event } = await setup();
    await checkout().expect(200);
    pay.pay();
    await Promise.all([hook(event()), owner.post(`${orderPath}/payment`, { method: 'cash' })]);
    await hook(event()).expect(200);
    expect(await PaymentModel.countDocuments({ businessId: id })).toBe(1);
    expect(await PaymentAttemptModel.countDocuments({ businessId: id, status: 'paid' })).toBe(1);
  });

  it('reports a payment that Paystack took back, but not a refund that was recorded', async () => {
    const { owner, orderPath, checkout, hook, event, payments, order } = await setup();
    await checkout().expect(200);
    const { reference } = pay.pay();
    await hook(event()).expect(200);
    pay.pay({ status: 'reversed' });
    const refund = { event: 'refund.processed', data: { transaction_reference: reference } };
    await hook(refund).expect(200);
    await hook(refund).expect(200);
    expect((await payments()).problems).toMatchObject([{ problem: 'reversed' }]);
    // A person decides what this means for the order.
    expect((await order()).paymentStatus).toBe('paid');
    await owner.post(`${orderPath}/refund`, { reason: 'Refunded at Paystack' }).expect(200);
  });
});

describe('missed webhooks', () => {
  it('are made up for by asking again, less and less often', async () => {
    const { id, checkout, order } = await setup();
    await checkout().expect(200);
    pay.requests = [];
    await sweepPayments(ctx);
    expect(pay.requests).toEqual([]);
    const makeDue = () =>
      PaymentAttemptModel.updateOne({ businessId: id }, { nextCheckAt: new Date(0) });
    await makeDue();
    pay.failures = [null];
    // Two servers look at the same time. Only one asks.
    await Promise.all([sweepPayments(ctx), sweepPayments(ctx)]);
    expect(pay.requests).toHaveLength(1);
    const next = await PaymentAttemptModel.findOne({ businessId: id }).lean();
    expect(next?.nextCheckAt?.getTime()).toBeGreaterThan(Date.now() + 50_000);
    pay.pay();
    await makeDue();
    await sweepPayments(ctx);
    expect((await order()).paymentStatus).toBe('paid');
    expect((await PaymentAttemptModel.findOne({ businessId: id }).lean())?.nextCheckAt).toBeNull();
  });
});

describe('other businesses', () => {
  it('cannot see or change accounts, links and payments', async () => {
    const { id, orderPath, base, checkout, account } = await setup();
    await checkout().expect(200);
    const thief = await signUp('thief@example.com');
    const own = await createBusiness(thief, 'Thief Ltd');
    const stolen = orderPath.replace(id, own);
    for (const attempt of [
      thief.get(`${base}/payment-accounts`),
      thief.get(`${base}/payments`),
      thief.get(`${base}/payment-problems`),
      thief.get(`${orderPath}/payments`),
      thief.get(`${stolen}/payments`),
      thief.post(`${orderPath}/payment-link`, {}),
      thief.post(`${orderPath}/check-payment`),
    ]) {
      expect((await attempt).status).toBe(404);
    }
    await connect(thief, own);
    await thief.post(`${stolen}/payment-link`, {}).expect(404);
    // Signed with the thief's own valid key, for the order of someone else.
    const mine = (await thief.get(`/businesses/${own}/payment-accounts`)).body.data[0];
    expect(mine.webhookUrl).not.toBe(account.webhookUrl);
    pay.pay();
    pay.requests = [];
    const body = JSON.stringify({ data: { reference: pay.transactions[0]?.reference } });
    await api
      .post(new URL(mine.webhookUrl as string).pathname)
      .set('Content-Type', 'application/json')
      .set(legacySignature(body))
      .send(body)
      .expect(200);
    expect(pay.requests).toEqual([]);
  });
});

/** From the tests of Paystack's own WooCommerce plugin, so both sides cannot share one mistake. */
describe('signatures computed by Paystack', () => {
  const body = Buffer.from(
    '{"event":"charge.success","data":{"reference":"123_1730000000","amount":500000,"currency":"NGN","domain":"test"}}',
  );
  const T = 1793894400;
  const secret = (letter: string) => `whsec_${letter.repeat(64)}`;
  const A =
    '6e77742cdfba46b095cd0abab9b2b6531c7729010a1a6312cc155850aaa790a6e0bfc11c4d6139539639606184c5f0e4fc2df4296c5f2d8afa0ec375bbb616de';
  const B =
    '0df9a5a38ecd42e03c8ddbe18314fc4075117a1e7901870a46adf0275cd901b358989be7e2eca3809d5aaeda8f655084da2f9f9d6d4dc83ff84a1e78758e63e4';
  const legacy =
    '63dabf32a3e7dcaa497075bc5cf0fe5e39aa2b844c01972c533670b1880c5a1f11fa508f9c6d4e27a54e961a53e1943a19c84c89545533440acad09898fb23d8';
  const c = 'c'.repeat(40);
  const check = (headers: object, webhookSecret: string | null, secretKey = `rk_test_${c}`) =>
    paystack().isAuthentic({ headers: { ...headers }, body, secretKey, webhookSecret });

  it('are accepted, and only then', () => {
    vi.useFakeTimers({ now: T * 1000, toFake: ['Date'] });
    const one = { 'paystack-signature': `t=${T},v1=whk_0a1b2c3d:${A}` };
    const two = { 'paystack-signature': `t=${T},v1=whk_0a1b2c3d:${A},v1=whk_9f8e7d6c:${B}` };
    expect(check(one, secret('a'))).toBe(true);
    expect(check(two, secret('b'))).toBe(true);
    expect(check(one, secret('b'))).toBe(false);
    expect(check({ 'paystack-signature': `t=${T + 1},v1=x:${A}` }, secret('a'))).toBe(false);
    vi.setSystemTime((T + 301) * 1000);
    expect(check(one, secret('a'))).toBe(false);
    const old = { 'x-paystack-signature': legacy };
    expect(check(old, null, `sk_test_${c}`)).toBe(true);
    expect(check(old, null)).toBe(false);
    const restricted = createHmac('sha512', `rk_test_${c}`).update(body).digest('hex');
    expect(check({ 'x-paystack-signature': restricted }, null)).toBe(false);
    expect(check(old, secret('a'), `sk_test_${c}`)).toBe(false);
  });
});
