import type { AgentDto, ConversationDto, FollowUpDto, MessageDto } from '@kasuwa/shared-types';
import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentActionModel } from '../src/modules/agents/agent.model.js';
import { fromLocalTime } from '../src/modules/agents/hours.js';
import { ConversationModel } from '../src/modules/conversations/conversation.model.js';
import { receiveMessage } from '../src/modules/conversations/receive-message.js';
import { FollowUpModel } from '../src/modules/follow-ups/follow-up.model.js';
import { sweepFollowUps } from '../src/modules/follow-ups/follow-up.service.js';
import { flutterwave } from '../src/modules/payments/flutterwave.js';
import { PaymentAttemptModel, PaymentLinkModel } from '../src/modules/payments/payment.model.js';
import { paystack } from '../src/modules/payments/paystack.js';
import { SecretBox } from '../src/utils/secret-box.js';
import { FakePay, PAYSTACK_KEY } from './fake-pay.js';
import {
  addMember,
  ai,
  api,
  background,
  calls,
  channel,
  createBusiness,
  createCustomer,
  createProduct,
  ctx,
  says,
  signUp,
} from './harness.js';

const PHONE = '+2348031234567';
let pay: FakePay;
beforeEach(() => {
  pay = new FakePay();
  ctx.payments = {
    providers: { paystack: paystack(pay.fetch), flutterwave: flutterwave(pay.fetch) },
    secrets: new SecretBox(randomBytes(32).toString('base64')),
  };
});
afterEach(() => {
  ctx.payments = null;
});

async function setup(channelName: 'simulator' | 'whatsapp' = 'simulator', settings: object = {}) {
  const owner = await signUp('owner@example.com', 'Owner');
  const id = await createBusiness(owner);
  const base = `/businesses/${id}`;
  const created = await owner.post(`${base}/agents`, { type: 'sales', name: 'Zara' }).expect(201);
  const agentPath = `${base}/agents/${(created.body.data as AgentDto).id}`;
  await owner
    .patch(agentPath, { channels: [channelName], approvalTools: [], ...settings })
    .expect(200);
  ai.script = [says('Hello')];
  const hi = { messages: [{ role: 'user', text: 'Hi' }] };
  await owner.post(`${agentPath}/chat`, hi).expect(200);
  await owner.post(`${agentPath}/activate`).expect(200);
  ai.requests = [];
  const product = await createProduct(owner, id);
  const variantId = product.variants[0]?.id ?? '';

  const writes = async (text: string) => {
    await receiveMessage(ctx, {
      businessId: new Types.ObjectId(id),
      channel: channelName,
      externalId: randomUUID(),
      contact: { id: PHONE, name: 'Zainab', phone: PHONE },
      text,
    });
    await background.drain();
  };
  const conversation = async () => {
    const res = await owner.get(`${base}/conversations`).expect(200);
    const [first] = res.body.data.items as ConversationDto[];
    if (!first) throw new Error('No conversation');
    return { ...first, path: `${base}/conversations/${first.id}` };
  };
  const events = async () => {
    const res = await owner.get(`${(await conversation()).path}/messages`).expect(200);
    return (res.body.data.items as MessageDto[])
      .filter((m) => m.kind === 'event')
      .map((m) => `${m.authorName} ${m.text}`)
      .reverse();
  };
  const connect = (secretKey = PAYSTACK_KEY) =>
    owner.post(`${base}/payment-accounts`, { provider: 'paystack', secretKey }).expect(200);
  const orders = calls([
    'createOrder',
    { items: [{ variantId, quantity: 1 }], deliveryAddress: null, customerConfirmed: true },
  ]);
  return { owner, id, base, agentPath, product, writes, conversation, events, connect, orders };
}
const lastResult = () => ai.requests.at(-1)?.turns.at(-1)?.results[0];
const link = calls(['generatePaymentLink', { orderNumber: 1 }]);
/** Sends the link that the tool returned. */
const sendsLink: (typeof ai.script)[number] = (request) => {
  const output = request.turns.at(-1)?.results[0]?.output as { url?: string };
  return says(`Pay here: ${output.url}`)(request);
};

describe('payment links from an agent', () => {
  it('lead to the order of this customer, and are found again later', async () => {
    const { id, connect, writes, orders, base, owner } = await setup();
    await connect();
    ai.script = [orders, link, sendsLink];
    await writes('One dress please, how can I pay?');
    const url = /http\S+/.exec(channel.sent.at(-1)?.text ?? '')?.[0] ?? '';
    const page = await api.get(`/api/v1${new URL(url).pathname}`).expect(200);
    expect(page.body.data).toMatchObject({ orderNumber: 1, amount: 1_500_000, status: 'payable' });

    // Much later, the link comes from what the agent did before.
    await AgentActionModel.collection.updateMany({}, { $set: { createdAt: new Date(0) } });
    ai.script = [says(`Here it is again: ${url}`)];
    await writes('Send the link again');
    expect(ai.requests.at(-1)?.system).toContain(`done (order 1, NGN 15,000), link ${url}`);
    expect(channel.sent.at(-1)?.text).toContain(url);

    const other = await createCustomer(owner, id, { name: 'Musa', phone: '08039999999' });
    await owner
      .post(`${base}/orders`, {
        idempotencyKey: randomUUID(),
        customerId: other.id,
        items: [{ variantId: (await firstVariant(owner, base)).id, quantity: 1 }],
      })
      .expect(201);
    ai.script = [calls(['generatePaymentLink', { orderNumber: 2 }]), says('Sorry')];
    await writes('And order 2?');
    expect(lastResult()).toMatchObject({ isError: true, output: { error: 'Order not found' } });
    expect(await PaymentLinkModel.countDocuments({ businessId: id })).toBe(1);
  });

  it('are never invented', async () => {
    const { connect, writes } = await setup();
    await connect();
    ai.script = [
      says('Pay at https://paystack.com/pay/kano-textiles'),
      says('The team will explain how to pay.'),
    ];
    await writes('How can I pay?');
    expect(channel.sent.map((m) => m.text)).toEqual(['The team will explain how to pay.']);
  });

  it('are not sent to real customers in test mode, or without an account', async () => {
    const { connect, writes, orders, id } = await setup('whatsapp');
    ai.script = [orders, link, says('The team will explain how to pay.')];
    await writes('One dress please');
    expect(lastResult()?.output).toEqual({ error: 'Online payment is not connected' });
    await connect();
    ai.script = [link, says('The team will explain how to pay.')];
    await writes('How can I pay?');
    expect(lastResult()?.output).toEqual({ error: 'Online payment is not connected' });
    const live = 'sk_live_0123456789abcdef';
    pay.keys.add(live);
    await connect(live);
    ai.script = [link, sendsLink];
    await writes('How can I pay?');
    expect(channel.sent.at(-1)?.text).toContain('/pay/');
    expect(await PaymentLinkModel.countDocuments({ businessId: id })).toBe(1);
  });

  it('wait for approval if the owner wants that', async () => {
    const { owner, base, connect, writes, orders, id } = await setup('simulator', {
      approvalTools: ['generatePaymentLink'],
    });
    await connect();
    ai.script = [orders, link, says('The team will confirm.')];
    await writes('One dress please');
    expect(await PaymentLinkModel.countDocuments({ businessId: id })).toBe(0);
    const pending = await owner.get(`${base}/agent-actions?status=pending`).expect(200);
    const [action] = pending.body.data.items;
    expect(action.summary).toBe('Payment link for order #1');
    ai.script = [
      (request) => {
        const url = /, link (\S+)/.exec(request.system)?.[1];
        return says(`Pay here: ${url}`)(request);
      },
    ];
    await owner.post(`${base}/agent-actions/${action.id}/approve`).expect(200);
    await background.drain();
    expect(channel.sent.at(-1)?.text).toMatch(/^Pay here: http.*\/pay\/[\w-]{43}$/);
  });
});

describe('payments in a conversation', () => {
  it('may be confirmed only after the provider said so', async () => {
    const { connect, writes, orders, events, id } = await setup();
    await connect();
    ai.script = [orders, link, sendsLink];
    await writes('One dress please');
    const path = new URL(channel.sent[0]?.text.split(': ')[1] ?? '').pathname;
    await api
      .post(`/api/v1${path}/checkout`)
      .set('Origin', 'http://localhost:3000')
      .send({ email: 'z@example.com' })
      .expect(200);

    const verify = calls(['verifyPaymentStatus', { orderNumber: 1 }]);
    ai.script = [verify, says('Payment received, thank you!'), says('I cannot see it yet.')];
    await writes('I have paid, see my screenshot');
    expect(channel.sent.at(-1)?.text).toBe('I cannot see it yet.');

    pay.pay();
    await PaymentAttemptModel.updateMany({ businessId: id }, { checkedAt: null });
    ai.script = [verify, says('Payment received, thank you!')];
    await writes('Check again');
    expect(channel.sent.at(-1)?.text).toBe('Payment received, thank you!');
    expect(await events()).toContain('Paystack confirmed the payment of order #1');
  });

  it('ask for a person when money does not fit', async () => {
    const { owner, base, connect, writes, orders, conversation } = await setup();
    await connect();
    ai.script = [orders, link, sendsLink];
    await writes('One dress please');
    const path = new URL(channel.sent[0]?.text.split(': ')[1] ?? '').pathname;
    const send = (action: string) =>
      api
        .post(`/api/v1${path}/${action}`)
        .set('Origin', 'http://localhost:3000')
        .send({ email: 'z@example.com' });
    await send('checkout').expect(200);
    pay.pay({ amount: 100 });
    await send('check').expect(200);
    expect(await conversation()).toMatchObject({
      priority: 'high',
      handoffReason: 'Paystack received too little for order #1',
    });
    const list = await owner.get(`${base}/conversations?handoff=true`).expect(200);
    expect(list.body.data.items).toHaveLength(1);
  });
});

describe('recommendations', () => {
  const names = () =>
    (lastResult()?.output as { products: { name: string; why: string }[] }).products.map(
      (p) => `${p.name}: ${p.why}`,
    );

  it('fit the words and the budget, are in stock and follow real sales', async () => {
    const { owner, id, base, writes, product } = await setup();
    const add = async (name: string, price: number, quantity = 5, more: object = {}) =>
      createProduct(owner, id, {
        name,
        category: 'Other',
        variants: [{ name: 'Default', price, quantity }],
        ...more,
      });
    const shoes = await add('Red shoes', 900_000);
    await add('Lace dress', 4_000_000);
    await add('Silk dress', 1_000_000, 0);
    const bag = await add('Bag', 500_000, 5, {
      category: 'Accessories',
      description: 'For a red dress',
    });
    await add('Belt', 200_000, 5, { category: 'Accessories' });
    const customer = await createCustomer(owner, id, { phone: '08030000000' });
    const variants = [product, bag].map((p) => ({ variantId: p.variants[0]?.id, quantity: 1 }));
    const order = { idempotencyKey: randomUUID(), customerId: customer.id, items: variants };
    await owner.post(`${base}/orders`, order).expect(201);

    const ask = async (input: object) => {
      const all = { wants: null, maxPrice: null, withProductId: null, ...input };
      ai.script = [calls(['recommendProducts', all]), says('See these')];
      await writes('What do you have?');
      return names();
    };
    expect(await ask({ wants: 'red dresses', maxPrice: 20_000 })).toEqual([
      'Bag: fits the request',
      'Ankara dress: fits the request',
      'Red shoes: fits the request',
    ]);
    expect(await ask({ withProductId: product.id, maxPrice: 6_000 })).toEqual([
      'Bag: bought together',
      'Belt: available',
    ]);
    expect(await ask({ wants: 'laptop' })).toEqual([]);
    expect((await ask({}))[0]).toMatch(/: popular$/);
    await owner.post(`${base}/products/${shoes.id}/archive`).expect(200);
    expect(await ask({ wants: 'shoes' })).toEqual([]);

    const thief = await signUp('thief@example.com');
    const own = await createBusiness(thief, 'Thief Ltd');
    await createProduct(thief, own, { name: 'Red dress of another shop' });
    expect((await ask({ wants: 'another shop' })).join()).not.toContain('another shop');
  });
});

describe('qualification', () => {
  it('follows a fixed rule, and never overrules a payment', async () => {
    const { owner, base, writes, conversation } = await setup();
    const learn = async (timing: string, budget: number | null = null) => {
      ai.script = [calls(['qualifyLead', { wants: 'A red dress', budget, timing }]), says('Noted')];
      await writes('I want a red dress');
      const { customer } = await conversation();
      const path = `${base}/customers/${customer.id}`;
      return { path, ...(await owner.get(path).expect(200)).body.data };
    };
    expect(await learn('later')).toMatchObject({ leadStatus: 'contacted' });
    const lead = await learn('this_week', 20_000);
    expect(lead).toMatchObject({
      leadStatus: 'qualified',
      interest: { wants: 'A red dress', budget: 2_000_000, timing: 'this_week' },
    });
    expect((await learn('unknown')).leadStatus).toBe('qualified');
    await owner.patch(lead.path as string, { leadStatus: 'customer' }).expect(200);
    expect((await learn('now')).leadStatus).toBe('customer');
  });
});

describe('follow-ups', () => {
  const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const promise = (input: object = {}) =>
    calls([
      'scheduleFollowUp',
      { date: tomorrow(), time: '10:00', about: 'New lace', customerAgreed: true, ...input },
    ]);
  const makeDue = (id: string) =>
    FollowUpModel.updateMany({ businessId: id }, { dueAt: new Date(0) });

  it('converts local times', () => {
    const lagos = fromLocalTime('2026-12-30', '10:00', 'Africa/Lagos');
    expect(lagos.toISOString()).toBe('2026-12-30T09:00:00.000Z');
    const night = fromLocalTime('2026-12-30', '01:00', 'Africa/Nairobi');
    expect(night.toISOString()).toBe('2026-12-29T22:00:00.000Z');
  });

  it('are kept by the agent that promised them, once', async () => {
    const { id, owner, writes, conversation, events } = await setup();
    ai.script = [promise(), says('I will write tomorrow.')];
    await writes('Tell me tomorrow when the lace arrives');
    const { path } = await conversation();
    const list = async () =>
      (await owner.get(`${path}/follow-ups`).expect(200)).body.data as FollowUpDto[];
    expect(await list()).toMatchObject([
      {
        note: 'New lace',
        status: 'scheduled',
        byAgent: true,
        dueAt: `${tomorrow()}T09:00:00.000Z`,
      },
    ]);
    await sweepFollowUps(ctx);
    expect(channel.sent).toHaveLength(1);

    await makeDue(id);
    ai.script = [says('Good morning! The lace is here.')];
    await Promise.all([sweepFollowUps(ctx), sweepFollowUps(ctx)]);
    await background.drain();
    expect(ai.requests.at(-1)?.history.at(-1)?.text).toContain('Your note: "New lace"');
    expect(channel.sent.map((m) => m.text)).toEqual([
      'I will write tomorrow.',
      'Good morning! The lace is here.',
    ]);
    const wanted = (await events()).filter((e) => e.includes('wanted a follow-up now'));
    expect(wanted).toHaveLength(1);
    expect(await list()).toEqual([]);
  });

  it('need consent, and a time in the day and in the near future', async () => {
    const { id, writes } = await setup();
    const next = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    for (const wrong of [
      { customerAgreed: false },
      { time: '03:00' },
      { date: next(-2) },
      { date: next(40) },
      { date: '2027-02-31' },
    ]) {
      ai.script = [promise(wrong), says('When may I write?')];
      await writes('Maybe later');
      expect(lastResult()?.isError).toBe(true);
    }
    expect(await FollowUpModel.countDocuments({ businessId: id })).toBe(0);
  });

  it('go to the team when WhatsApp no longer allows a message', async () => {
    const { id, writes, conversation } = await setup('whatsapp');
    ai.script = [promise(), says('I will write tomorrow.')];
    await writes('Tell me tomorrow');
    await ConversationModel.updateMany(
      { businessId: id },
      { lastInboundAt: new Date(Date.now() - 25 * 3_600_000) },
    );
    await makeDue(id);
    await sweepFollowUps(ctx);
    await background.drain();
    expect(channel.sent).toHaveLength(1);
    expect(await conversation()).toMatchObject({
      handoffReason: 'Follow-up due: New lace',
      priority: 'high',
    });
  });

  it('of the team come back to the team, and end when someone writes', async () => {
    const { owner, id, base, writes, conversation, events } = await setup();
    ai.script = [says('Hello')];
    await writes('Hi');
    const { path } = await conversation();
    const dueAt = new Date(Date.now() + 3_600_000).toISOString();
    const add = (body: object) => owner.post(`${path}/follow-ups`, body);
    await add({ note: 'Call back', dueAt: new Date(0).toISOString() }).expect(400);
    await add({ note: 'Call back', dueAt }).expect(201);
    const second = await add({ note: 'Not needed', dueAt }).expect(201);
    await owner.post(`${base}/follow-ups/${second.body.data.id}/cancel`).expect(200);
    await owner.post(`${base}/follow-ups/${second.body.data.id}/done`).expect(404);
    await owner.patch(path, { status: 'resolved' }).expect(200);
    await makeDue(id);
    await sweepFollowUps(ctx);
    expect(ai.requests).toHaveLength(1);
    expect(await conversation()).toMatchObject({
      status: 'open',
      handoffReason: 'Follow-up due: Call back',
    });
    expect((await events()).at(-1)).toBe('Owner wanted a follow-up now: Call back');
    await owner
      .post(`${path}/messages`, { text: 'Hello again', idempotencyKey: randomUUID() })
      .expect(201);
    expect(await FollowUpModel.countDocuments({ businessId: id, status: 'done' })).toBe(1);
  });

  it('are limited, private to the business and erased with the customer', async () => {
    const { owner, id, base, writes, conversation } = await setup();
    ai.script = [says('Hello')];
    await writes('Hi');
    const { path, customer } = await conversation();
    const dueAt = new Date(Date.now() + 3_600_000).toISOString();
    const add = () => owner.post(`${path}/follow-ups`, { note: 'Call', dueAt });
    const { body } = await add().expect(201);
    for (let i = 0; i < 4; i++) await add().expect(201);
    await add().expect(409);
    const thief = await signUp('thief@example.com');
    const own = await createBusiness(thief, 'Thief Ltd');
    await thief.get(`${path}/follow-ups`).expect(404);
    await thief.post(`${path.replace(id, own)}/follow-ups`, { note: 'x y', dueAt }).expect(404);
    await thief.post(`/businesses/${own}/follow-ups/${body.data.id}/cancel`).expect(404);
    const { client } = await addMember(owner, id, 'viewer@example.com', 'viewer');
    await client.post(`${path}/follow-ups`, { note: 'Call', dueAt }).expect(403);
    await owner.delete(`${base}/customers/${customer.id}`).expect(200);
    expect(await FollowUpModel.countDocuments({ businessId: id })).toBe(0);
  });
});

async function firstVariant(owner: Awaited<ReturnType<typeof signUp>>, base: string) {
  const res = await owner.get(`${base}/products`).expect(200);
  return res.body.data.items[0].variants[0] as { id: string };
}
