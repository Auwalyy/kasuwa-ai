import type {
  AutomationDto,
  AutomationRunDto,
  ConversationDto,
  CustomerDto,
  MessageDto,
  NotificationsDto,
  OrderDetailDto,
  TaskDto,
} from '@kasuwa/shared-types';
import { randomBytes, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';
import { AuditLogModel } from '../src/modules/audit/audit.model.js';
import {
  AutomationModel,
  AutomationRunModel,
} from '../src/modules/automations/automation.model.js';
import { nextMorning, sweepAutomations } from '../src/modules/automations/engine.js';
import { RUNS_PER_DAY } from '../src/modules/automations/start.js';
import { BusinessModel } from '../src/modules/businesses/business.model.js';
import { ConversationModel } from '../src/modules/conversations/conversation.model.js';
import { receiveMessage } from '../src/modules/conversations/receive-message.js';
import { FollowUpModel } from '../src/modules/follow-ups/follow-up.model.js';
import { sweepFollowUps } from '../src/modules/follow-ups/follow-up.service.js';
import { NotificationModel } from '../src/modules/notifications/notification.model.js';
import { flutterwave } from '../src/modules/payments/flutterwave.js';
import { PaymentLinkModel } from '../src/modules/payments/payment.model.js';
import { paystack } from '../src/modules/payments/paystack.js';
import { TaskModel } from '../src/modules/tasks/task.model.js';
import { SecretBox } from '../src/utils/secret-box.js';
import { FakePay, PAYSTACK_KEY } from './fake-pay.js';
import {
  addMember,
  ai,
  background,
  channel,
  createBusiness,
  createCustomer,
  createProduct,
  ctx,
  says,
  signUp,
} from './harness.js';

afterEach(() => {
  ctx.payments = null;
});
const HOUR = 3_600_000;
const PHONE = '+2348031234567';
const message = (text: string) => ({ type: 'send_message', text, template: null });
const notify = (text = 'Look', to = 'managers') => ({ type: 'notify', text, to });

async function setup(channelName: 'simulator' | 'whatsapp' = 'simulator') {
  const owner = await signUp('owner@example.com', 'Owner');
  const id = await createBusiness(owner);
  const base = `/businesses/${id}`;
  // Tests run at any hour. Times at night have their own test.
  const now = new Date().getUTCHours();
  await BusinessModel.updateOne(
    { _id: id },
    { timezone: `Etc/GMT${now <= 12 ? '-' : '+'}${Math.abs(12 - now)}` },
  );
  const product = await createProduct(owner, id);
  const variantId = product.variants[0]?.id ?? '';

  const create = async (trigger: string, actions: object[], more: object = {}, active = true) => {
    const input = { name: 'Rule', trigger, delayMinutes: 0, conditions: [], actions, ...more };
    const made = await owner.post(`${base}/automations`, input).expect(201);
    const { id: automationId } = made.body.data as AutomationDto;
    const path = `${base}/automations/${automationId}`;
    if (active) await owner.post(`${path}/activate`).expect(200);
    const runs = async () =>
      (await owner.get(`${path}/runs`).expect(200)).body.data.items as AutomationRunDto[];
    return { automationId, path, runs, input };
  };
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
  const orderFor = async (customerId: string, quantity = 1) => {
    const res = await owner
      .post(`${base}/orders`, {
        idempotencyKey: randomUUID(),
        customerId,
        items: [{ variantId, quantity }],
      })
      .expect(201);
    const order = res.body.data as OrderDetailDto;
    return { ...order, path: `${base}/orders/${order.id}` };
  };
  /** Lets time pass: everything that was stored moves into the past. */
  const shift = (fields: string[], hours: number) =>
    fields.map((f) => ({
      $set: { [f]: { $cond: [`$${f}`, { $subtract: [`$${f}`, hours * HOUR] }, null] } },
    }));
  const age = async (hours: number) => {
    const options = { updatePipeline: true };
    const fields = ['repliedAt', 'waitingSince', 'lastInboundAt'];
    await ConversationModel.updateMany({ businessId: id }, shift(fields, hours), options);
    await AutomationModel.updateMany({ businessId: id }, shift(['scannedUntil'], hours), options);
  };
  const makeDue = () =>
    AutomationRunModel.updateMany({ businessId: id, status: 'waiting' }, { runAt: new Date(0) });
  const reply = async (text = 'Yes?') =>
    owner
      .post(`${(await conversation()).path}/messages`, { text, idempotencyKey: randomUUID() })
      .expect(201);
  const sweep = () => sweepAutomations(ctx);
  const texts = () => channel.sent.map((m) => m.text);
  return {
    owner,
    id,
    base,
    product,
    variantId,
    create,
    writes,
    conversation,
    orderFor,
    age,
    makeDue,
    reply,
    sweep,
    texts,
  };
}

describe('triggers', () => {
  it('follow an order from creation to delivery, each once', async () => {
    const { owner, writes, conversation, orderFor, create, sweep, texts } = await setup();
    await writes('Hi');
    for (const step of ['created', 'paid', 'shipped', 'delivered', 'cancelled']) {
      await create(`order_${step}`, [message(`${step} {{order_number}} {{order_total}}`)]);
    }
    const { customer } = await conversation();
    const order = await orderFor(customer.id);
    await sweep();
    await owner.post(`${order.path}/payment`, { method: 'cash' }).expect(200);
    await sweep();
    await owner.post(`${order.path}/fulfilment`, { status: 'shipped' }).expect(200);
    await sweep();
    expect(texts()).toEqual(['created', 'paid', 'shipped'].map((s) => `${s} #1 NGN 15,000`));
    const messages = await owner.get(`${(await conversation()).path}/messages`).expect(200);
    const [last] = (messages.body.data.items as MessageDto[]).filter((m) => m.kind === 'outbound');
    expect(last).toMatchObject({ authorName: 'Rule (automation)', status: 'sent' });
  });

  it('are about new conversations, new customers and qualified leads, but not imports', async () => {
    const { owner, base, create, writes, sweep } = await setup();
    const started = await create('conversation_started', [notify()]);
    const added = await create('customer_created', [notify()]);
    const qualified = await create('lead_qualified', [notify()]);
    await writes('Hi');
    await writes('Hello?');
    const rows = [{ name: 'Old customer', phone: '08030000001' }];
    await owner.post(`${base}/customers/import`, { rows }).expect(200);
    const res = await owner.post(`${base}/customers`, { name: 'Musa' }).expect(201);
    const path = `${base}/customers/${(res.body.data as CustomerDto).id}`;
    for (const leadStatus of ['qualified', 'contacted', 'qualified']) {
      await owner.patch(path, { leadStatus }).expect(200);
    }
    await sweep();
    expect(await started.runs()).toHaveLength(1);
    expect((await added.runs()).map((r) => r.customer?.name)).toEqual(['Musa', 'Zainab']);
    expect(await qualified.runs()).toMatchObject([{ status: 'succeeded' }]);
  });

  it('notice stock that runs out once', async () => {
    const { create, owner, id, orderFor, sweep } = await setup();
    const { runs } = await create('low_stock', [notify('Buy more {{product_name}}')]);
    const customer = await createCustomer(owner, id);
    for (const quantity of [4, 1, 2]) await orderFor(customer.id, quantity);
    await sweep();
    expect(await runs()).toHaveLength(1);
    const notices = await owner.get(`/businesses/${id}/notifications`).expect(200);
    expect(notices.body.data.items[0].text).toBe('Buy more Ankara dress');
  });

  it('do not exist if the change failed', async () => {
    const { create, owner, id, base, variantId, sweep } = await setup();
    const { runs } = await create('order_created', [notify()]);
    const customer = await createCustomer(owner, id);
    const order = { idempotencyKey: randomUUID(), customerId: customer.id };
    await owner
      .post(`${base}/orders`, { ...order, items: [{ variantId, quantity: 99 }] })
      .expect(409);
    await sweep();
    expect(await runs()).toEqual([]);
  });
});

describe('waiting', () => {
  it('reminds of an unpaid order, but not after payment', async () => {
    const { owner, create, writes, conversation, orderFor, sweep, makeDue, texts, base, id } =
      await setup();
    const pay = new FakePay();
    ctx.payments = {
      providers: { paystack: paystack(pay.fetch), flutterwave: flutterwave(pay.fetch) },
      secrets: new SecretBox(randomBytes(32).toString('base64')),
    };
    await owner
      .post(`${base}/payment-accounts`, { provider: 'paystack', secretKey: PAYSTACK_KEY })
      .expect(200);
    await writes('Hi');
    const text = 'Hello {{ customer_name }}, pay {{order_total}} here: {{payment_link}}';
    const { runs } = await create('order_unpaid', [message(text)], { delayMinutes: 60 });
    const { customer } = await conversation();
    await orderFor(customer.id);
    const second = await orderFor(customer.id);
    await sweep();
    expect(texts()).toEqual([]);
    await owner.post(`${second.path}/payment`, { method: 'cash' }).expect(200);
    await makeDue();
    await sweep();
    expect(texts()).toHaveLength(1);
    expect(texts()[0]).toMatch(/^Hello Zainab, pay NGN 15,000 here: http\S+\/pay\/[\w-]{43}$/);
    expect(await PaymentLinkModel.countDocuments({ businessId: id })).toBe(1);
    expect((await runs()).map((r) => r.reason).sort()).toEqual(['The order was paid', null].sort());
  });

  it('writes once to a silent customer, however long they stay silent', async () => {
    const { create, writes, reply, age, sweep, texts } = await setup();
    const { runs } = await create('customer_silent', [message('Still interested?')], {
      delayMinutes: 120,
    });
    await writes('How much is it?');
    await age(3);
    await sweep();
    // The customer is the one who waits.
    expect(texts()).toEqual([]);
    await reply('15,000');
    await sweep();
    expect(texts()).toEqual(['15,000']);
    await age(1.99);
    await sweep();
    expect(texts()).toHaveLength(1);
    await age(0.02);
    await sweep();
    await age(3);
    await sweep();
    await age(30);
    await sweep();
    expect(texts()).toEqual(['15,000', 'Still interested?']);
    await writes('Yes');
    await reply('Great');
    await age(1);
    await sweep();
    expect(await runs()).toHaveLength(1);
  });

  it('alerts the team about a customer who waits, also after an automatic greeting', async () => {
    const { create, writes, conversation, reply, age, sweep, texts } = await setup();
    await create('conversation_started', [message('Welcome to {{business_name}}')]);
    const { runs } = await create('team_silent', [notify('{{customer_name}} waits')], {
      delayMinutes: 30,
    });
    await writes('Anyone there?');
    await sweep();
    expect(texts()).toEqual(['Welcome to Kano Textiles']);
    await age(0.51);
    await sweep();
    await sweep();
    expect(await runs()).toMatchObject([{ status: 'succeeded' }]);
    await reply();
    expect((await conversation()).assignee?.name).toBe('Owner');
    await age(5);
    await sweep();
    expect(await runs()).toHaveLength(1);
  });

  it('leaves conversations alone that went quiet before it was switched on', async () => {
    const { create, writes, reply, age, sweep, texts } = await setup();
    await writes('Hi');
    await reply();
    await age(48);
    const rule = { delayMinutes: 60 };
    await create('customer_silent', [message('Still there?')], rule);
    await sweep();
    expect(texts()).toEqual(['Yes?']);
  });

  it('postpones messages at night, but not direct reactions', async () => {
    expect(nextMorning('Africa/Lagos', new Date('2026-12-30T12:00:00Z'))).toBeNull();
    const at = (time: string) => nextMorning('Africa/Lagos', new Date(time))?.toISOString();
    expect(at('2026-12-30T19:00:00Z')).toBe('2026-12-31T07:00:00.000Z');
    expect(at('2026-12-31T23:30:00Z')).toBe('2027-01-01T07:00:00.000Z');
    expect(at('2026-12-31T06:59:00Z')).toBe('2026-12-31T07:00:00.000Z');

    const { id, create, writes, conversation, orderFor, sweep, makeDue, texts } = await setup();
    await writes('Hi');
    const hour = new Date().getUTCHours();
    const zone = `Etc/GMT${hour <= 12 ? '+' : '-'}${hour <= 12 ? hour : 24 - hour}`;
    await BusinessModel.updateOne({ _id: id }, { timezone: zone });
    await create('order_created', [message('Now')]);
    const { runs } = await create('order_created', [message('Later')], { delayMinutes: 5 });
    await orderFor((await conversation()).customer.id);
    await makeDue();
    await sweep();
    expect(texts()).toEqual(['Now']);
    const [run] = await runs();
    expect(run?.status).toBe('waiting');
    expect(new Date(run?.runAt ?? 0).getTime()).toBeGreaterThan(Date.now() + 5 * HOUR);
  });
});

describe('conditions', () => {
  it('must all be met', async () => {
    const { owner, id, base, create, orderFor, sweep } = await setup();
    const conditions = [
      { field: 'orderTotal', op: 'at_least', value: 3_000_000 },
      { field: 'tag', op: 'is_not', value: 'Wholesale' },
      { field: 'leadStatus', op: 'is', value: 'new' },
    ];
    const { runs } = await create('order_created', [notify()], { conditions });
    const customer = await createCustomer(owner, id);
    await orderFor(customer.id, 1);
    await orderFor(customer.id, 2);
    await sweep();
    expect((await runs()).map((r) => r.status)).toEqual(['succeeded', 'skipped']);
    await owner.patch(`${base}/customers/${customer.id}`, { tags: ['wholesale'] }).expect(200);
    await orderFor(customer.id, 2);
    await sweep();
    expect((await runs())[0]).toMatchObject({
      status: 'skipped',
      reason: 'The conditions were not met',
    });
  });
});

describe('actions', () => {
  it('change the customer, the conversation and the work of the team', async () => {
    const { owner, id, base, create, writes, conversation, sweep } = await setup();
    const { client, memberId } = await addMember(owner, id, 'seller@example.com', 'sales_agent');
    const userId = client.state.user?.id ?? memberId;
    await addMember(owner, id, 'viewer@example.com', 'viewer');
    const { runs } = await create('conversation_started', [
      { type: 'assign', userId },
      { type: 'add_tag', tag: 'New Lead' },
      { type: 'set_lead_status', leadStatus: 'contacted' },
      { type: 'create_task', title: 'Call {{customer_name}}', dueInHours: 2, userId },
      notify('{{customer_name}} wrote', 'team'),
    ]);
    // Changes by automations never start others.
    const loop = await create('lead_qualified', [notify()]);
    await writes('Hi');
    await sweep();
    expect((await runs())[0]?.results.map((r) => r.detail)).toEqual([
      'Assigned to Test User',
      'Added the tag new lead',
      'Set the status to contacted',
      'Created a task: Call Zainab',
      'Notified 2 people',
    ]);
    const { customer, assignee, ai: state } = await conversation();
    expect([assignee?.id, state]).toEqual([userId, 'paused']);
    const stored = await owner.get(`${base}/customers/${customer.id}`).expect(200);
    expect(stored.body.data).toMatchObject({ tags: ['new lead'], leadStatus: 'contacted' });
    expect(await loop.runs()).toEqual([]);

    const mine = await client.get(`${base}/tasks?mine=true`).expect(200);
    const [task] = mine.body.data.items as TaskDto[];
    expect(task).toMatchObject({ title: 'Call Zainab', customerId: customer.id });
    await client.post(`${base}/tasks/${task?.id}/done`).expect(200);
    expect((await owner.get(`${base}/tasks`).expect(200)).body.data.items).toEqual([]);
    const notices = async () =>
      (await client.get(`${base}/notifications`).expect(200)).body.data as NotificationsDto;
    expect(await notices()).toMatchObject({ unread: 1, items: [{ text: 'Zainab wrote' }] });
    await client.post(`${base}/notifications/read`).expect(200);
    expect((await notices()).unread).toBe(0);
    // Everyone reads their own.
    const own = await owner.get(`${base}/notifications`).expect(200);
    expect(own.body.data.unread).toBe(1);

    await owner.delete(`${base}/customers/${customer.id}`).expect(200);
    const left = await Promise.all([
      TaskModel.countDocuments({ businessId: id }),
      NotificationModel.countDocuments({ businessId: id }),
      AutomationRunModel.countDocuments({ businessId: id }),
    ]);
    expect(left).toEqual([0, 0, 0]);
  });

  it('let the AI agent write, without starting other automations', async () => {
    const { owner, id, base, create, writes, conversation, sweep, texts } = await setup();
    const made = await owner.post(`${base}/agents`, { type: 'sales', name: 'Zara' }).expect(201);
    const agent = `${base}/agents/${made.body.data.id}`;
    await owner.patch(agent, { channels: ['simulator'] }).expect(200);
    ai.script = [says('Hello')];
    await owner.post(`${agent}/chat`, { messages: [{ role: 'user', text: 'Hi' }] }).expect(200);
    await owner.post(`${agent}/activate`).expect(200);
    ai.script = [says('Welcome!')];
    await writes('Hi');
    const due = await create('follow_up_due', [notify()]);
    await create('lead_qualified', [
      { type: 'trigger_agent', instructions: 'Offer {{customer_name}} help with sizes' },
      { type: 'schedule_follow_up', note: 'Call them', inHours: 3 },
    ]);
    const { customer } = await conversation();
    await owner.patch(`${base}/customers/${customer.id}`, { leadStatus: 'qualified' }).expect(200);
    ai.script = [says('Do you need help with your size?')];
    await sweep();
    await sweepFollowUps(ctx);
    await background.drain();
    expect(ai.requests.at(-1)?.history.at(-1)?.text).toContain('Offer Zainab help with sizes');
    expect(texts()).toEqual(['Welcome!', 'Do you need help with your size?']);
    await FollowUpModel.updateMany({ businessId: id }, { dueAt: new Date(0) });
    await sweepFollowUps(ctx);
    expect(await due.runs()).toEqual([]);
    expect((await conversation()).handoffReason).toBe('Follow-up due: Call them');
  });

  it('do not write to customers who said stop', async () => {
    const { owner, base, create, writes, conversation, sweep, texts } = await setup();
    await writes('Hi');
    const { customer } = await conversation();
    const path = `${base}/customers/${customer.id}`;
    const optedOut = async () => (await owner.get(path).expect(200)).body.data.optedOut as boolean;
    await writes('please stop calling it cheap');
    expect(await optedOut()).toBe(false);
    await writes(' STOP. ');
    expect(await optedOut()).toBe(true);
    const { runs } = await create('lead_qualified', [message('Buy!'), notify()]);
    await owner.patch(path, { leadStatus: 'qualified' }).expect(200);
    await sweep();
    expect(texts()).toEqual([]);
    expect(await runs()).toMatchObject([
      { status: 'succeeded', results: [{ outcome: 'skipped' }, { outcome: 'done' }] },
    ]);
    await writes('Start');
    expect(await optedOut()).toBe(false);
  });

  it('send a customer three automatic messages a day at most', async () => {
    const { create, writes, conversation, orderFor, sweep, texts } = await setup();
    await writes('Hi');
    await create('order_created', [message('One'), message('Two')]);
    const { customer } = await conversation();
    await orderFor(customer.id);
    await orderFor(customer.id);
    await Promise.all([sweep(), sweep()]);
    expect(texts()).toHaveLength(3);
  });

  it('need a template once WhatsApp allows no normal message', async () => {
    const { create, writes, conversation, orderFor, age, sweep, texts } = await setup('whatsapp');
    await writes('Hi');
    const { runs } = await create('order_created', [message('Thanks')]);
    await age(25);
    await orderFor((await conversation()).customer.id);
    await sweep();
    expect(texts()).toEqual([]);
    expect((await runs())[0]).toMatchObject({ status: 'failed' });
    expect((await runs())[0]?.reason).toContain('no WhatsApp template');
  });
});

describe('reliability', () => {
  it('runs each action once with several processes, and after an interruption', async () => {
    const { id, create, writes, conversation, orderFor, sweep, texts } = await setup();
    await writes('Hi');
    const { runs } = await create('order_created', [message('Thanks'), notify()]);
    await orderFor((await conversation()).customer.id);
    await Promise.all([sweep(), sweep(), sweep()]);
    expect(texts()).toEqual(['Thanks']);
    // The process stopped after the first action.
    await AutomationRunModel.updateMany(
      { businessId: id },
      { status: 'running', step: 1, $pop: { results: 1 }, lockedUntil: new Date(0) },
    );
    await sweep();
    expect(texts()).toEqual(['Thanks']);
    expect(await runs()).toMatchObject([
      { status: 'succeeded', results: [{ action: 'send_message' }, { action: 'notify' }] },
    ]);
  });

  it('tries again after an outage, and tells the managers when it gives up', async () => {
    const { owner, base, create, writes, conversation, orderFor, sweep, makeDue } = await setup();
    await writes('Hi');
    const { runs } = await create('order_created', [notify(), message('Thanks')]);
    const simulator = ctx.channels.simulator;
    ctx.channels.simulator = {
      ...channel,
      isConnected: () => Promise.reject(new Error('Down')),
    };
    try {
      await orderFor((await conversation()).customer.id);
      await sweep();
      expect(await runs()).toMatchObject([{ status: 'waiting', reason: /Trying again/ }]);
      await sweep();
      for (let i = 0; i < 4; i++) {
        await makeDue();
        await sweep();
      }
    } finally {
      if (simulator) ctx.channels.simulator = simulator;
    }
    const [failed] = await runs();
    // The first action was not repeated.
    expect(failed).toMatchObject({ status: 'failed', results: [{ action: 'notify' }] });
    const notices = await owner.get(`${base}/notifications`).expect(200);
    expect(notices.body.data.items[0]).toMatchObject({ source: 'Failed automation' });
    await owner.post(`${base}/automation-runs/${failed?.id}/retry`).expect(200);
    await sweep();
    expect((await runs())[0]?.status).toBe('succeeded');
    await owner.post(`${base}/automation-runs/${failed?.id}/retry`).expect(409);
  });

  it('reports a message that the channel refused, and does not send it again', async () => {
    const { create, writes, conversation, orderFor, sweep, texts } = await setup();
    await writes('Hi');
    const { runs } = await create('order_created', [message('Thanks')]);
    channel.failure = new Error('Refused');
    await orderFor((await conversation()).customer.id);
    await sweep();
    channel.failure = null;
    await sweep();
    expect(texts()).toEqual([]);
    expect((await runs())[0]?.reason).toContain('The message was not sent');
  });

  it('does nothing after it was paused, or for a suspended business', async () => {
    const { owner, id, create, orderFor, sweep } = await setup();
    const customer = await createCustomer(owner, id);
    const first = await create('order_created', [notify()]);
    const second = await create('order_created', [notify()]);
    await orderFor(customer.id);
    await owner.post(`${first.path}/pause`).expect(200);
    await sweep();
    expect(await first.runs()).toMatchObject([{ reason: 'The automation was paused' }]);
    await orderFor(customer.id);
    expect(await first.runs()).toHaveLength(1);
    await BusinessModel.updateOne({ _id: id }, { suspendedAt: new Date() });
    await sweep();
    await BusinessModel.updateOne({ _id: id }, { suspendedAt: null });
    expect((await second.runs())[0]?.reason).toBe('The business is suspended');
  });

  it('stops at the daily limit', async () => {
    const { owner, id, create, orderFor, sweep } = await setup();
    const customer = await createCustomer(owner, id);
    const { automationId, runs } = await create('order_created', [notify()]);
    const rows = Array.from({ length: RUNS_PER_DAY }, (_, i) => ({
      businessId: new Types.ObjectId(id),
      automationId: new Types.ObjectId(automationId),
      key: `x${i}`,
      status: 'succeeded',
      results: [],
      runAt: new Date(),
      createdAt: new Date(),
    }));
    await AutomationRunModel.collection.insertMany(rows);
    await orderFor(customer.id);
    await sweep();
    expect((await runs())[0]).toMatchObject({ status: 'skipped', reason: /limit/ });
  });
});

describe('managing automations', () => {
  it('starts paused, can be changed and deleted, and leaves an audit trail', async () => {
    const { owner, id, base, create } = await setup();
    const { path, input } = await create('order_paid', [notify()], {}, false);
    const get = async () => (await owner.get(path).expect(200)).body.data as AutomationDto;
    expect((await get()).status).toBe('paused');
    await owner.post(`${path}/activate`).expect(200);
    await owner.patch(path, { ...input, name: 'Thanks' }).expect(200);
    expect(await get()).toMatchObject({ name: 'Thanks', status: 'active' });
    await owner.post(`${path}/pause`).expect(200);
    await owner.delete(path).expect(200);
    expect((await owner.get(`${base}/automations`).expect(200)).body.data).toEqual([]);
    const entries = await AuditLogModel.find({ businessId: id, targetType: 'automation' })
      .sort({ _id: 1 })
      .lean();
    expect(entries.map((e) => e.action)).toEqual(
      ['created', 'activated', 'updated', 'paused', 'deleted'].map((a) => `automation.${a}`),
    );
  });

  it('refuses what cannot work', async () => {
    const { owner, base } = await setup();
    const attempt = async (trigger: string, actions: object[], more: object = {}) =>
      (
        await owner.post(`${base}/automations`, {
          name: 'Rule',
          trigger,
          delayMinutes: 0,
          conditions: [],
          actions,
          ...more,
        })
      ).status;
    const stranger = new Types.ObjectId().toString();
    expect(await attempt('order_paid', [])).toBe(400);
    expect(await attempt('customer_silent', [notify()])).toBe(400);
    expect(await attempt('low_stock', [message('Hello')])).toBe(400);
    expect(await attempt('conversation_started', [message('{{order_number}}')])).toBe(400);
    expect(await attempt('order_paid', [message('{{secret}}')])).toBe(400);
    expect(await attempt('order_paid', [{ type: 'assign', userId: stranger }])).toBe(400);
    expect(await attempt('order_paid', [notify('Look', stranger)])).toBe(400);
    const conditions = [{ field: 'orderTotal', op: 'below', value: 100 }];
    expect(await attempt('conversation_started', [notify()], { conditions })).toBe(400);
  });

  it('is for managers, and separate for each business', async () => {
    const { owner, id, base, create, sweep } = await setup();
    const { path, runs } = await create('order_created', [notify()]);
    const { client } = await addMember(owner, id, 'seller@example.com', 'sales_agent');
    await client.get(`${base}/automations`).expect(403);
    await client.post(`${path}/pause`).expect(403);
    const { client: viewer } = await addMember(owner, id, 'viewer@example.com', 'viewer');
    await viewer.get(`${base}/tasks`).expect(403);

    const thief = await signUp('thief@example.com');
    const own = await createBusiness(thief, 'Thief Ltd');
    const stolen = path.replace(id, own);
    for (const attempt of [
      thief.get(path),
      thief.get(stolen),
      thief.get(`${stolen}/runs`),
      thief.post(`${stolen}/activate`),
      thief.delete(stolen),
      thief.get(`${base}/tasks`),
      thief.get(`${base}/notifications`),
    ]) {
      expect((await attempt).status).toBe(404);
    }
    const product = await createProduct(thief, own);
    const customer = await createCustomer(thief, own);
    await thief
      .post(`/businesses/${own}/orders`, {
        idempotencyKey: randomUUID(),
        customerId: customer.id,
        items: [{ variantId: product.variants[0]?.id, quantity: 1 }],
      })
      .expect(201);
    await sweep();
    expect(await runs()).toEqual([]);
  });
});
