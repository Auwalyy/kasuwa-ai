import type {
  BillingDto,
  BillingQuoteDto,
  InvoiceDto,
  NotificationsDto,
  PublicSiteDto,
} from '@kasuwa/shared-types';
import { Types } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { AgentRunModel } from '../src/modules/agents/agent.model.js';
import { AutomationRunModel } from '../src/modules/automations/automation.model.js';
import { getAccess } from '../src/modules/billing/access.js';
import { createBillingAccount } from '../src/modules/billing/account.js';
import {
  InvoiceModel,
  PlanModel,
  SubscriptionModel,
} from '../src/modules/billing/billing.model.js';
import { sweepInvoices } from '../src/modules/billing/billing.service.js';
import { addMonths } from '../src/modules/billing/periods.js';
import { ensurePlans } from '../src/modules/billing/plans.js';
import { sweepReminders } from '../src/modules/billing/reminders.js';
import { BusinessModel } from '../src/modules/businesses/business.model.js';
import { ConversationModel } from '../src/modules/conversations/conversation.model.js';
import { receiveMessage } from '../src/modules/conversations/receive-message.js';
import { MembershipModel } from '../src/modules/memberships/membership.model.js';
import { PlatformSettingsModel } from '../src/modules/platform/settings.model.js';
import { FakePay, PAYSTACK_KEY, legacySignature } from './fake-pay.js';
import {
  addMember,
  ai,
  api,
  background,
  channel,
  createBusiness,
  createProduct,
  ctx,
  emailedToken,
  env,
  mailer,
  says,
  signUp,
  type Client,
} from './harness.js';

const DAY = 86_400_000;
const NAIRA = 100;
let pay: FakePay;

const charge = (settings: object = {}) =>
  PlatformSettingsModel.updateOne(
    { _id: 'settings' },
    { charging: true, chargingSince: new Date(0), ...settings },
    { upsert: true },
  );
beforeEach(async () => {
  await ensurePlans();
  pay = new FakePay();
  ctx.billing = createBillingAccount(
    { ...env, BILLING_PAYSTACK_SECRET_KEY: PAYSTACK_KEY },
    pay.fetch,
  );
});
afterEach(() => {
  ctx.billing = null;
});

const planId = async (key: string) =>
  (await PlanModel.findOne({ key }).orFail().lean())._id.toString();

async function setup({ charging = true } = {}) {
  if (charging) await charge();
  const owner = await signUp('owner@example.com', 'Owner');
  const id = await createBusiness(owner);
  const businessId = new Types.ObjectId(id);
  const base = `/businesses/${id}/billing`;
  const read = async () => (await owner.get(base).expect(200)).body.data as BillingDto;
  /** Moves the start of the free trial into the past. */
  const age = (days: number) =>
    BusinessModel.collection.updateOne(
      { _id: businessId },
      { $set: { createdAt: new Date(Date.now() - days * DAY) } },
    );
  const checkout = async (key: string, months = 1) => {
    const body = { planId: await planId(key), months };
    const { url } = (await owner.post(`${base}/checkout`, body).expect(200)).body.data as {
      url: string;
    };
    const reference = url.split('/').at(-1) ?? '';
    const invoice = await InvoiceModel.findOne({ businessId, reference }).orFail().lean();
    return { reference, invoiceId: invoice._id.toString(), amount: invoice.amount };
  };
  const check = async (invoiceId: string) =>
    (await owner.post(`${base}/invoices/${invoiceId}/check`).expect(200)).body.data as InvoiceDto;
  const buy = async (key: string, months = 1) => {
    const { invoiceId } = await checkout(key, months);
    pay.pay();
    return check(invoiceId);
  };
  const quote = async (key: string, months = 1) =>
    (await owner.get(`${base}/quote?planId=${await planId(key)}&months=${months}`)).body
      .data as BillingQuoteDto;
  /** Moves all paid time into the past. */
  const pass = async (days: number) => {
    for (const { _id, from, until } of await InvoiceModel.find({ businessId, status: 'paid' })) {
      const move = (date: Date | null | undefined) => new Date((date?.getTime() ?? 0) - days * DAY);
      await InvoiceModel.updateOne({ businessId, _id }, { from: move(from), until: move(until) });
    }
  };
  return { owner, id, businessId, base, read, age, checkout, check, buy, quote, pass };
}
const days = (from: string | Date | null, until: string | Date | null) =>
  Math.round((new Date(until ?? 0).getTime() - new Date(from ?? 0).getTime()) / DAY);
const webhook = (reference: string, key = PAYSTACK_KEY) => {
  const body = JSON.stringify({ event: 'charge.success', data: { reference } });
  return api
    .post('/api/v1/webhooks/billing')
    .set('Content-Type', 'application/json')
    .set(legacySignature(body, key))
    .send(body);
};

describe('before the platform charges', () => {
  it('limits nobody and asks nobody for money', async () => {
    const { read, owner, base, age } = await setup({ charging: false });
    await age(400);
    expect(await read()).toMatchObject({
      state: 'free',
      limits: null,
      until: null,
      canPayOnline: false,
    });
    const body = { planId: await planId('starter'), months: 1 };
    const refused = await owner.post(`${base}/checkout`, body).expect(409);
    expect(refused.body.message).toContain('free at the moment');
    await sweepReminders(ctx);
    expect(mailer.sent.filter((m) => m.subject.includes('plan'))).toEqual([]);
  });

  it('tells the website the plans, without hidden ones and internal details', async () => {
    await PlanModel.updateOne({ key: 'business' }, { visible: false });
    const { body } = await api.get('/api/v1/public/site').expect(200);
    const site = body.data as PublicSiteDto;
    expect(site.plans.map((p) => [p.name, p.price])).toEqual([
      ['Starter', 10_000 * NAIRA],
      ['Growth', 30_000 * NAIRA],
      ['Enterprise', null],
    ]);
    expect(site).toMatchObject({ charging: false, trialDays: 14, registrationOpen: true });
    expect(JSON.stringify(site)).not.toContain('aiBudget');
  });

  it('keeps changed prices when the server starts again', async () => {
    await PlanModel.updateOne({ key: 'starter' }, { price: 5_000 * NAIRA });
    await ensurePlans();
    expect((await PlanModel.findOne({ key: 'starter' }))?.price).toBe(5_000 * NAIRA);
    expect(await PlanModel.countDocuments()).toBe(4);
  });
});

describe('trial, grace and restriction', () => {
  it('moves from one to the next with time', async () => {
    const { read, age } = await setup();
    const trial = await read();
    expect(trial).toMatchObject({ state: 'trial', plan: { name: 'Growth' }, testMode: true });
    expect(days(new Date(), trial.until)).toBe(14);
    await age(15);
    expect(await read()).toMatchObject({ state: 'grace', limits: { aiAnswers: 2_000 } });
    await age(22);
    expect(await read()).toMatchObject({
      state: 'restricted',
      limits: { aiAnswers: 0, automationRuns: 0 },
    });
  });

  it('gives businesses from before the start of charging a full trial', async () => {
    const { read, age } = await setup();
    await age(300);
    await charge({ chargingSince: new Date(Date.now() - DAY) });
    const { state, until } = await read();
    expect(state).toBe('trial');
    expect(days(new Date(), until)).toBe(13);
  });
});

describe('buying a plan', () => {
  it('counts only what Paystack confirms, and once', async () => {
    const { checkout, check, read, age, owner, id } = await setup();
    await age(30);
    const { invoiceId, reference, amount } = await checkout('starter');
    expect(amount).toBe(10_000 * NAIRA);
    // Coming back from the payment page proves nothing.
    expect(await check(invoiceId)).toMatchObject({ status: 'open', from: null });
    expect((await read()).state).toBe('restricted');

    pay.pay();
    await Promise.all([webhook(reference).expect(200), webhook(reference), check(invoiceId)]);
    const paid = await check(invoiceId);
    expect(paid).toMatchObject({ status: 'paid', planName: 'Starter', test: true, number: null });
    expect(days(paid.from, paid.until)).toBeGreaterThanOrEqual(28);
    expect(days(paid.from, paid.until)).toBeLessThanOrEqual(31);
    expect(await read()).toMatchObject({ state: 'active', plan: { name: 'Starter' } });
    const { items } = (await owner.get(`/businesses/${id}/notifications`)).body
      .data as NotificationsDto;
    expect(items.filter((n) => n.text.includes('Your Starter plan is confirmed'))).toHaveLength(1);
  });

  it('refuses requests that Paystack did not sign', async () => {
    const { checkout, read, age } = await setup();
    await age(30);
    const { reference } = await checkout('starter');
    pay.pay();
    await webhook(reference, 'sk_test_other').expect(403);
    expect((await read()).state).toBe('restricted');
  });

  it('takes the price from the plan, whatever the request says', async () => {
    const { owner, base } = await setup();
    const body = { planId: await planId('growth'), months: 3, amount: 1, price: 1 };
    await owner.post(`${base}/checkout`, body).expect(200);
    expect(pay.transactions.at(-1)?.amount).toBe(90_000 * NAIRA);
    await owner.post(`${base}/checkout`, { ...body, months: 2 }).expect(400);
  });

  it('opens the same page again instead of a second one', async () => {
    const { checkout } = await setup();
    const first = await checkout('growth');
    expect((await checkout('growth')).reference).toBe(first.reference);
    expect((await checkout('growth', 3)).reference).not.toBe(first.reference);
  });

  it('does not sell hidden plans, or plans on request', async () => {
    const { owner, base } = await setup();
    await PlanModel.updateOne({ key: 'starter' }, { visible: false });
    const post = async (key: string) =>
      owner.post(`${base}/checkout`, { planId: await planId(key), months: 1 });
    expect((await post('starter')).status).toBe(404);
    expect((await post('enterprise')).status).toBe(409);
    expect(pay.requests).toEqual([]);
  });

  it('leaves too little money, or another currency, to a person', async () => {
    const { checkout, check, read, age } = await setup();
    await age(30);
    const less = await checkout('starter');
    pay.pay({ amount: 100 });
    expect(await check(less.invoiceId)).toMatchObject({ status: 'review', from: null });
    const other = await checkout('starter');
    pay.pay({ currency: 'GHS' });
    expect(await check(other.invoiceId)).toMatchObject({ status: 'review' });
    expect((await read()).state).toBe('restricted');
  });

  it('ignores a payment of the other mode', async () => {
    const { checkout, check } = await setup();
    const { invoiceId } = await checkout('starter');
    pay.pay();
    pay.domain = 'live';
    expect(await check(invoiceId)).toMatchObject({ status: 'open' });
  });

  it('finds a payment whose webhook never arrived', async () => {
    const { checkout, read, businessId, age } = await setup();
    await age(30);
    await checkout('starter');
    pay.pay();
    await sweepInvoices(ctx);
    expect((await read()).state).toBe('restricted');
    await InvoiceModel.updateOne({ businessId }, { nextCheckAt: new Date(0) });
    await sweepInvoices(ctx);
    expect((await read()).state).toBe('active');
    const asked = pay.requests.length;
    await sweepInvoices(ctx);
    expect(pay.requests).toHaveLength(asked);
  });

  it('ends the time when Paystack takes the payment back', async () => {
    const { buy, check, read, age } = await setup();
    await age(30);
    const { id } = await buy('starter');
    pay.pay({ status: 'reversed' });
    expect(await check(id)).toMatchObject({ status: 'returned' });
    expect((await read()).state).toBe('restricted');
  });

  it('forgets time bought in test mode once there was a real payment', async () => {
    const { buy, read, age } = await setup();
    await age(90);
    const real = await buy('starter');
    await buy('starter');
    const ago = (n: number) => new Date(Date.now() - n * DAY);
    // The app itself can never change the mode of an invoice.
    await InvoiceModel.collection.updateOne(
      { _id: new Types.ObjectId(real.id) },
      { $set: { mode: 'live', from: ago(60), until: ago(30) } },
    );
    expect((await read()).state).toBe('restricted');
  });

  it('says clearly that payment is not possible without an account', async () => {
    const { owner, base, read } = await setup();
    ctx.billing = null;
    expect((await read()).canPayOnline).toBe(false);
    const body = { planId: await planId('starter'), months: 1 };
    await owner.post(`${base}/checkout`, body).expect(503);
    expect(await InvoiceModel.countDocuments({}, { crossTenant: true })).toBe(0);
  });

  it('records a page that could not be opened as failed', async () => {
    const { owner, base, businessId } = await setup();
    pay.failures = [500];
    await owner
      .post(`${base}/checkout`, { planId: await planId('starter'), months: 1 })
      .expect(503);
    expect((await InvoiceModel.findOne({ businessId }))?.status).toBe('failed');
  });
});

describe('changing plans', () => {
  it('adds a purchase during the trial at its end, and starts a larger plan at once', async () => {
    const { buy, read, quote } = await setup();
    const same = await quote('growth');
    expect(same).toMatchObject({ isUpgrade: false, credit: 0 });
    expect(days(new Date(), same.from)).toBe(14);
    await buy('starter');
    expect(await read()).toMatchObject({
      state: 'trial',
      plan: { name: 'Growth' },
      upcoming: [{ planName: 'Starter' }],
    });
    await buy('business');
    expect(await read()).toMatchObject({ state: 'active', plan: { name: 'Business' } });
  });

  it('adds a renewal at the end of the paid time', async () => {
    const { buy, age } = await setup();
    await age(30);
    const first = await buy('starter');
    const second = await buy('starter', 3);
    expect(second.from).toBe(first.until);
  });

  it('charges only the difference for an upgrade in the middle of a month', async () => {
    const { buy, age, pass, quote, read } = await setup();
    await age(60);
    const first = await buy('starter');
    const length = days(first.from, first.until);
    await pass(10);
    const offer = await quote('growth');
    const left = (length - 10) / length;
    expect(offer.isUpgrade).toBe(true);
    expect(offer.credit / (10_000 * NAIRA)).toBeCloseTo(left, 2);
    expect(offer.amount + offer.credit).toBe(30_000 * NAIRA);
    await buy('growth');
    const billing = await read();
    expect(billing).toMatchObject({ state: 'active', plan: { name: 'Growth' }, upcoming: [] });
    expect(days(new Date(), billing.until)).toBeGreaterThanOrEqual(28);
  });

  it('starts a smaller plan after the paid time, without a credit', async () => {
    const { buy, age, read, quote } = await setup();
    await age(60);
    const growth = await buy('growth');
    expect(await quote('starter')).toMatchObject({ credit: 0, from: growth.until });
    await buy('starter');
    expect(await read()).toMatchObject({
      plan: { name: 'Growth' },
      upcoming: [{ planName: 'Starter', from: growth.until }],
    });
  });

  it('does not let the same credit be used twice', async () => {
    const { buy, age, checkout, check, read } = await setup();
    await age(60);
    await buy('starter', 3);
    const one = await checkout('growth', 3);
    const two = await checkout('business', 1);
    pay.pay({}, -1);
    pay.pay({}, -2);
    expect((await check(one.invoiceId)).status).toBe('paid');
    expect((await check(two.invoiceId)).status).toBe('review');
    expect((await read()).plan?.name).toBe('Growth');
  });

  it('does not accept an old offer with a credit', async () => {
    const { buy, age, checkout, check, businessId } = await setup();
    await age(60);
    await buy('starter');
    const { invoiceId } = await checkout('growth');
    await InvoiceModel.collection.updateOne(
      { businessId, _id: new Types.ObjectId(invoiceId) },
      { $set: { createdAt: new Date(Date.now() - 3 * DAY) } },
    );
    pay.pay();
    expect((await check(invoiceId)).status).toBe('review');
  });

  it('asks for a longer time when the credit is larger than the price', async () => {
    const { buy, age, owner, base } = await setup();
    await age(60);
    await buy('starter', 12);
    const query = `planId=${await planId('growth')}&months=1`;
    const refused = await owner.get(`${base}/quote?${query}`).expect(409);
    expect(refused.body.message).toContain('Choose a longer time');
  });

  it('counts the days of grace after paid time as part of the next month', async () => {
    const { buy, age, pass, read } = await setup();
    await age(90);
    const first = await buy('starter');
    await pass(days(first.from, first.until) + 3);
    const { state, until } = await read();
    expect(state).toBe('grace');
    expect((await buy('starter')).from).toBe(until);
  });

  it('keeps the paid time after a cancellation, without days of grace', async () => {
    const { owner, base, buy, age, pass, read, businessId } = await setup();
    await age(90);
    const first = await buy('starter');
    await owner.post(`${base}/cancel`).expect(200);
    expect(await read()).toMatchObject({ state: 'active', cancelled: true });
    await pass(days(first.from, first.until) + 1);
    expect((await read()).state).toBe('restricted');
    await sweepReminders(ctx);
    expect((await SubscriptionModel.findOne({ businessId }))?.notices).toEqual([]);
    await owner.post(`${base}/resume`).expect(200);
    expect(await read()).toMatchObject({ state: 'grace', cancelled: false });
    await owner.post(`${base}/cancel`).expect(200);
    await buy('starter');
    expect(await read()).toMatchObject({ state: 'active', cancelled: false });
  });

  it('keeps to the last day of short months', () => {
    expect(addMonths(new Date('2027-01-31T08:00:00Z'), 1).toISOString()).toBe(
      '2027-02-28T08:00:00.000Z',
    );
    expect(addMonths(new Date('2027-11-15T00:00:00Z'), 3).toISOString()).toBe(
      '2028-02-15T00:00:00.000Z',
    );
  });
});

describe('limits', () => {
  const setLimit = (limits: object) =>
    PlanModel.updateOne(
      { key: 'growth' },
      Object.fromEntries(Object.entries(limits).map(([k, v]) => [`limits.${k}`, v as number])),
    );
  async function withAgent() {
    const context = await setup();
    const { owner, id } = context;
    await createProduct(owner, id);
    const agents = `/businesses/${id}/agents`;
    const made = await owner.post(agents, { type: 'sales', name: 'Amina' }).expect(201);
    const agentId = made.body.data.id as string;
    await owner.patch(`${agents}/${agentId}`, { channels: ['simulator'] }).expect(200);
    const chat = () =>
      owner.post(`${agents}/${agentId}/chat`, { messages: [{ role: 'user', text: 'Hi' }] });
    ai.script = [says('Hello')];
    await chat().expect(200);
    await owner.post(`${agents}/${agentId}/activate`).expect(200);
    // The required test before the activation counts as well.
    await AgentRunModel.deleteMany({ businessId: context.businessId });
    ai.requests = [];
    const write = async (text: string) => {
      await receiveMessage(ctx, {
        businessId: context.businessId,
        channel: 'simulator',
        contact: { id: '+2348031234567', name: 'Zainab', phone: '+2348031234567' },
        externalId: new Types.ObjectId().toString(),
        text,
      });
      await background.drain();
    };
    return { ...context, write, chat, agentId };
  }

  it('stops AI answers at the limit and leaves the customer to the team', async () => {
    const { write, chat, read } = await withAgent();
    await setLimit({ aiAnswers: 1 });
    ai.script = [says('Hello')];
    await write('Good morning');
    expect(channel.sent).toHaveLength(1);
    expect((await read()).usage).toMatchObject({ aiAnswers: 1, conversations: 1 });
    await write('Are you there?');
    expect(channel.sent).toHaveLength(1);
    expect(ai.requests).toHaveLength(1);
    const open = await ConversationModel.findOne({}, null, { crossTenant: true });
    expect(open?.waitingSince).not.toBeNull();
    const refused = await chat().expect(409);
    expect(refused.body).toMatchObject({ error: { code: 'LIMIT_REACHED' } });
    expect(refused.body.message).toContain('Growth plan includes 1 AI answers');
  });

  it('counts only answers of this month, and no failures', async () => {
    const { chat, businessId } = await withAgent();
    await setLimit({ aiAnswers: 1 });
    const run = { businessId, agentId: new Types.ObjectId(), kind: 'chat', model: 'x' } as const;
    await AgentRunModel.create({ ...run, status: 'failed', reason: 'AI_TIMEOUT' });
    ai.script = [says('Hello'), says('Hello')];
    await chat().expect(200);
    await chat().expect(409);
    await AgentRunModel.collection.updateMany(
      { businessId },
      { $set: { createdAt: new Date(Date.now() - 32 * DAY) } },
    );
    await chat().expect(200);
  });

  it('stops agents when the plan has ended, but not the work of the team', async () => {
    const { write, age, owner, id } = await withAgent();
    await age(60);
    await write('Hello');
    expect(ai.requests).toEqual([]);
    await owner.get(`/businesses/${id}/conversations`).expect(200);
    await owner.post(`/businesses/${id}/customers`, { name: 'Musa' }).expect(201);
  });

  it('uses the AI budget of the plan', async () => {
    const { chat } = await withAgent();
    await PlanModel.updateOne({ key: 'growth' }, { aiBudgetUsd: 0 });
    expect((await chat().expect(409)).body.message).toContain('AI budget');
  });

  it('skips automation runs over the limit and says why', async () => {
    const { owner, id, businessId } = await setup();
    const actions = [{ type: 'notify', text: 'Look', to: 'managers' }];
    const rule = { name: 'New', trigger: 'customer_created', delayMinutes: 0, conditions: [] };
    const made = await owner.post(`/businesses/${id}/automations`, { ...rule, actions });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    await owner.post(`/businesses/${id}/automations/${made.body.data.id}/activate`).expect(200);
    await setLimit({ automationRuns: 1 });
    for (const name of ['One', 'Two']) {
      await owner.post(`/businesses/${id}/customers`, { name }).expect(201);
    }
    const runs = await AutomationRunModel.find({ businessId }).sort({ _id: 1 });
    expect(runs.map((r) => r.status)).toEqual(['waiting', 'skipped']);
    expect(runs[1]?.reason).toContain('includes 1 automation runs');
    // A skipped run uses nothing up.
    await setLimit({ automationRuns: 2 });
    await owner.post(`/businesses/${id}/customers`, { name: 'Three' }).expect(201);
    const last = await AutomationRunModel.findOne({ businessId }).sort({ _id: -1 });
    expect(last?.status).toBe('waiting');
  });

  it('counts invitations, and checks again when someone joins', async () => {
    const { owner, id, businessId } = await setup();
    await setLimit({ members: 3 });
    const invite = (email: string) =>
      owner.post(`/businesses/${id}/invitations`, { email, role: 'viewer' });
    const guests: [Client, string][] = [];
    for (const email of ['a@example.com', 'b@example.com']) {
      const guest = await signUp(email);
      await invite(email).expect(201);
      guests.push([guest, await emailedToken(email)]);
    }
    expect((await invite('c@example.com').expect(409)).body.message).toContain('3 team members');
    // Inviting the same person again needs no further room.
    await setLimit({ members: 2 });
    const results = await Promise.all(
      guests.map(([guest, token]) => guest.post('/invitations/accept', { token })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await MembershipModel.countDocuments({ businessId })).toBe(2);
  });

  it('limits knowledge documents', async () => {
    const { owner, id } = await setup();
    await setLimit({ documents: 1 });
    const add = (title: string) =>
      owner.post(`/businesses/${id}/knowledge`, { title, text: `${title}: we close at six.` });
    await add('One').expect(201);
    expect((await add('Two').expect(409)).body.message).toContain('1 knowledge documents');
  });
});

describe('reminders', () => {
  it('sends each one once, to those who can pay', async () => {
    const { owner, id, age, businessId } = await setup();
    await addMember(owner, id, 'viewer@example.com', 'viewer');
    mailer.sent = [];
    const remind = async () => {
      await sweepReminders(ctx);
      await background.drain();
      return mailer.sent.map((m) => [m.to, m.subject]);
    };
    expect(await remind()).toEqual([]);
    const to = 'owner@example.com';
    const soon = [to, 'Your plan ends soon: Kano Textiles'];
    const ended = [to, 'Your plan has ended: Kano Textiles'];
    const stopped = [to, 'AI agents and automations have stopped: Kano Textiles'];
    await age(12);
    await remind();
    expect(await remind()).toEqual([soon]);
    await age(15);
    await Promise.all([sweepReminders(ctx), sweepReminders(ctx)]);
    expect(await remind()).toEqual([soon, ended]);
    await age(40);
    expect(await remind()).toEqual([soon, ended, stopped]);
    expect((await getAccess(businessId)).state).toBe('restricted');
  });

  it('warns before a monthly limit is reached', async () => {
    const { owner, id, businessId } = await setup();
    await PlanModel.updateOne({ key: 'growth' }, { 'limits.aiAnswers': 5 });
    const run = { businessId, agentId: new Types.ObjectId(), kind: 'chat' as const, model: 'x' };
    const texts = async () => {
      await sweepReminders(ctx);
      const { body } = await owner.get(`/businesses/${id}/notifications`);
      return (body.data as NotificationsDto).items.map((n) => n.text);
    };
    await AgentRunModel.create([1, 2, 3].map(() => ({ ...run, status: 'completed' as const })));
    expect(await texts()).toEqual([]);
    await AgentRunModel.create({ ...run, status: 'completed' });
    await texts();
    expect(await texts()).toEqual([
      'You have used 4 of 5 AI answers of your Growth plan for this month.',
    ]);
    await AgentRunModel.create({ ...run, status: 'completed' });
    expect((await texts())[0]).toContain('You have used all 5 AI answers');
  });
});

describe('access', () => {
  it('is for owners and admins of the business only', async () => {
    const { owner, id, base, checkout } = await setup();
    const { invoiceId } = await checkout('starter');
    const { client: admin } = await addMember(owner, id, 'admin@example.com', 'admin');
    const { client: manager } = await addMember(owner, id, 'manager@example.com', 'manager');
    await admin.get(base).expect(200);
    await manager.get(base).expect(403);
    await manager.post(`${base}/cancel`).expect(403);
    const stranger = await signUp('stranger@example.com');
    const own = await createBusiness(stranger, 'Other');
    await stranger.get(base).expect(404);
    await stranger.post(`/businesses/${own}/billing/invoices/${invoiceId}/check`).expect(404);
  });

  it('refuses a test key in production', () => {
    const load = (key: string) => () =>
      loadEnv({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb://localhost/x',
        SESSION_SECRET: 's'.repeat(32),
        WEB_ORIGIN: 'https://kasuwa.example',
        EMAIL_PROVIDER: 'smtp',
        SMTP_URL: 'smtp://localhost',
        BILLING_PAYSTACK_SECRET_KEY: key,
      });
    expect(load('sk_test_0123')).toThrow('must be a live key in production');
    expect(load('sk_live_0123')).not.toThrow();
  });
});
