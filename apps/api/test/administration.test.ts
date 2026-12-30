import type {
  PlatformBusinessDetailDto,
  PlatformBusinessDto,
  PlatformDiagnosticsDto,
  PlatformHealthDto,
  PlatformOverviewDto,
  PlatformPlanDto,
  PlatformRole,
} from '@kasuwa/shared-types';
import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentRunModel } from '../src/modules/agents/agent.model.js';
import { AuditLogModel } from '../src/modules/audit/audit.model.js';
import { SessionModel } from '../src/modules/auth/session.model.js';
import { InvoiceModel, PlanModel } from '../src/modules/billing/billing.model.js';
import { ensurePlans } from '../src/modules/billing/plans.js';
import { BusinessModel } from '../src/modules/businesses/business.model.js';
import { receiveMessage } from '../src/modules/conversations/receive-message.js';
import { PlatformAuditModel } from '../src/modules/platform/platform.model.js';
import { PlatformSettingsModel } from '../src/modules/platform/settings.model.js';
import { UserModel } from '../src/modules/users/user.model.js';
import {
  PASSWORD,
  api,
  createBusiness,
  createCustomer,
  ctx,
  lastEmail,
  signIn,
  signUp,
  type Client,
} from './harness.js';

beforeEach(() => ensurePlans());
afterEach(() => {
  ctx.billing = null;
});

async function staff(role: PlatformRole, email = `${role}@kasuwa.example`): Promise<Client> {
  await signUp(email, `The ${role}`);
  await UserModel.updateOne({ email }, { platformRole: role });
  const client = await signIn(email);
  // `two-factor.test.ts` goes through the real setup.
  await UserModel.updateOne({ email }, { twoFactorAt: new Date() });
  return client;
}
async function setup() {
  const admin = await staff('admin');
  const owner = await signUp('owner@example.com', 'Owner');
  const id = await createBusiness(owner);
  const base = `/platform/businesses/${id}`;
  const detail = async () =>
    (await admin.get(base).expect(200)).body.data as PlatformBusinessDetailDto;
  return { admin, owner, id, base, detail, businessId: new Types.ObjectId(id) };
}
const reason = 'Asked by the owner';
const plan = async (key: string) =>
  (await PlanModel.findOne({ key }).orFail().lean())._id.toString();
const charging = (settings: object = {}) =>
  PlatformSettingsModel.updateOne(
    { _id: 'settings' },
    { charging: true, chargingSince: new Date(0), ...settings },
    { upsert: true },
  );
const period = (planId: string, more: object = {}) => ({
  planId,
  months: 1,
  amount: 0,
  idempotencyKey: randomUUID(),
  reason,
  ...more,
});

const READS = [
  'overview',
  'health',
  'audit',
  'businesses',
  'invoices',
  'users',
  'plans',
  'settings',
];

describe('who may enter', () => {
  it('hides the administration from everyone else', async () => {
    const { owner, base } = await setup();
    for (const path of READS) await owner.get(`/platform/${path}`).expect(404);
    await owner.get(base).expect(404);
    await owner.post(`${base}/suspend`, { reason }).expect(404);
    await owner.patch('/platform/settings', { charging: true }).expect(404);
    await api.get('/api/v1/platform/overview').expect(401);
    const { body } = await api.get('/api/v1/openapi.json').expect(200);
    expect(JSON.stringify(body)).not.toContain('/platform/');
  });

  it('lets support look, but change nothing', async () => {
    const { base, owner } = await setup();
    const support = await staff('support');
    for (const path of READS) await support.get(`/platform/${path}`).expect(200);
    await support.get(base).expect(200);
    const user = await UserModel.findOne({ email: owner.email }).orFail();
    const planId = await plan('starter');
    const tries = [
      support.post(`${base}/suspend`, { reason }),
      support.post(`${base}/reactivate`, { reason }),
      support.post(`${base}/periods`, period(planId)),
      support.post(`${base}/trial`, { days: 3, reason }),
      support.post(`/platform/users/${user.id}/disable`, { reason }),
      support.post(`/platform/users/${user.id}/enable`, { reason }),
      support.post(`/platform/invoices/${planId}/resolve`, { activate: true, reason }),
      support.post('/platform/plans', {}),
      support.patch(`/platform/plans/${planId}`, {}),
      support.patch('/platform/settings', { charging: true }),
    ];
    for (const attempt of tries) await attempt.expect(403);
  });

  it('cannot be entered by changing a profile, and asks staff to sign in every day', async () => {
    const owner = await signUp('owner@example.com');
    await owner.patch('/account', { name: 'New', platformRole: 'admin' });
    expect((await UserModel.findOne({ email: owner.email }))?.platformRole).toBeNull();
    await api
      .post('/api/v1/auth/register')
      .send({ name: 'X', email: 'x@example.com', password: PASSWORD, platformRole: 'admin' });
    expect((await UserModel.findOne({ email: 'x@example.com' }))?.platformRole ?? null).toBeNull();

    const admin = await staff('admin');
    await SessionModel.collection.updateMany(
      {},
      { $set: { createdAt: new Date(Date.now() - 13 * 3_600_000) } },
    );
    const refused = await admin.get('/platform/overview').expect(403);
    expect(refused.body.message).toContain('Sign out and in again');
    await admin.get('/account/sessions').expect(200);
  });

  it('requires the CSRF token', async () => {
    const { admin, base } = await setup();
    admin.state = { ...admin.state, csrfToken: 'wrong' };
    await admin.post(`${base}/suspend`, { reason }).expect(403);
    admin.state = { ...admin.state };
    expect((await admin.get(base)).body.data.suspendedAt).toBeNull();
  });
});

describe('businesses', () => {
  it('shows counts and settings, but nothing about customers', async () => {
    const { owner, id, businessId, detail, admin } = await setup();
    await createCustomer(owner, id, { name: 'Zainab Secret', phone: '08031112222' });
    await receiveMessage(ctx, {
      businessId,
      channel: 'simulator',
      contact: { id: '+2348031112222', name: 'Zainab Secret', phone: '+2348031112222' },
      externalId: randomUUID(),
      text: 'My private message',
    });
    const seen = await detail();
    expect(seen).toMatchObject({
      name: 'Kano Textiles',
      owners: [{ name: 'Owner', email: 'owner@example.com' }],
      counts: { customers: 1, conversations: 1 },
      billing: { state: 'free', usage: { conversations: 1 } },
      integrations: [{ name: 'WhatsApp', status: 'Not connected' }],
    });
    const list = await admin.get('/platform/businesses');
    for (const text of ['Zainab', '803111', 'private message']) {
      expect(JSON.stringify([seen, list.body])).not.toContain(text);
    }
  });

  it('finds a business by its name or the email address of its owner', async () => {
    const { admin } = await setup();
    const other = await signUp('other@example.com');
    await createBusiness(other, 'Lagos Shoes');
    const search = async (text: string) =>
      (
        (await admin.get(`/platform/businesses?search=${encodeURIComponent(text)}`).expect(200))
          .body.data.items as PlatformBusinessDto[]
      ).map((b) => b.name);
    expect(await search('shoes')).toEqual(['Lagos Shoes']);
    expect(await search('owner@')).toEqual(['Kano Textiles']);
    expect(await search('.*')).toEqual([]);
    const page = await admin.get('/platform/businesses?limit=1').expect(200);
    const next = await admin.get(
      `/platform/businesses?limit=1&cursor=${page.body.data.nextCursor as string}`,
    );
    expect(next.body.data).toMatchObject({ items: [{ name: 'Kano Textiles' }], nextCursor: null });
  });

  it('suspends and reactivates, with a reason on both sides', async () => {
    const { admin, owner, id, base, businessId, detail } = await setup();
    await admin.post(`${base}/suspend`, { reason: 'x' }).expect(400);
    await admin.post(`${base}/suspend`, { reason: 'Reported for fraud' }).expect(200);
    await admin.post(`${base}/suspend`, { reason }).expect(409);
    await owner.get(`/businesses/${id}/customers`).expect(403);
    const session = await owner.get('/auth/session').expect(200);
    expect(session.body.data).toMatchObject({ businesses: [], suspended: ['Kano Textiles'] });
    expect((await detail()).suspendedReason).toBe('Reported for fraud');
    await admin.post(`${base}/reactivate`, { reason }).expect(200);
    await owner.get(`/businesses/${id}/customers`).expect(200);
    const trail = await AuditLogModel.find({ businessId, action: /^support/ }).sort({ _id: 1 });
    expect(trail.map((a) => a.action)).toEqual(['support.suspended', 'support.reactivated']);
    const audit = await admin.get('/platform/audit').expect(200);
    expect(audit.body.data.items[1]).toMatchObject({
      action: 'business.suspended',
      actorName: 'The admin',
      target: 'Kano Textiles',
      reason: 'Reported for fraud',
    });
  });

  it('shows technical details only while the business allows it, and tells it so', async () => {
    const { admin, owner, id, base, businessId } = await setup();
    const run = { businessId, agentId: new Types.ObjectId(), kind: 'chat', model: 'x' } as const;
    await AgentRunModel.create({ ...run, status: 'failed', reason: 'AI_TIMEOUT' });
    const look = () => admin.post(`${base}/diagnostics`, { reason });
    await look().expect(403);
    const allow = (hours: number) =>
      owner.post(`/businesses/${id}/support-access`, { hours }).expect(200);
    await allow(24);
    const seen = (await look().expect(200)).body.data as PlatformDiagnosticsDto;
    expect(seen.failures).toMatchObject([{ area: 'AI agent', detail: 'AI_TIMEOUT' }]);
    await allow(0);
    await look().expect(403);
    await BusinessModel.updateOne(
      { _id: businessId },
      { supportAccessUntil: new Date(Date.now() - 1000) },
    );
    await look().expect(403);
    await owner.post(`/businesses/${id}/support-access`, { hours: 9_999 }).expect(400);
    const trail = (await owner.get(`/businesses/${id}/audit-logs`)).body.data.items as {
      action: string;
      actorName: string;
    }[];
    expect(trail.filter((a) => a.action === 'support.viewed')).toMatchObject([
      { actorName: 'The admin' },
    ]);
  });
});

describe('billing', () => {
  it('gives time that was paid outside the app, once', async () => {
    const { admin, base, detail, businessId } = await setup();
    await charging({ trialDays: 0, graceDays: 0 });
    expect((await detail()).billing.state).toBe('restricted');
    const input = period(await plan('starter'), { months: 3, amount: 3_000_000 });
    await Promise.all([admin.post(`${base}/periods`, input), admin.post(`${base}/periods`, input)]);
    const { billing } = await detail();
    expect(billing).toMatchObject({
      state: 'active',
      planName: 'Starter',
      invoices: [{ source: 'manual', amount: 3_000_000, number: 1, test: false }],
    });
    expect(billing.invoices).toHaveLength(1);
    // A gift is not income, so it has no number.
    await admin.post(`${base}/periods`, period(await plan('starter'))).expect(201);
    expect((await detail()).billing.invoices[0]).toMatchObject({ amount: 0, number: null });
    await admin.post(`${base}/periods`, period(await plan('starter'), { amount: 100 })).expect(201);
    expect((await detail()).billing.invoices[0]?.number).toBe(2);
    expect(await AuditLogModel.countDocuments({ businessId, action: /^billing/ })).toBe(3);
    // Payments in test mode are not income either.
    const paid = await InvoiceModel.findOne({ businessId, number: 1 }).orFail().lean();
    const test = { _id: new Types.ObjectId(), number: null, mode: 'test' as const };
    await InvoiceModel.create({ ...paid, ...test, reference: randomUUID() });
    const overview = (await admin.get('/platform/overview')).body.data as PlatformOverviewDto;
    expect(overview).toMatchObject({ income: 3_000_100, states: { active: 1 }, businesses: 1 });
  });

  it('extends a trial from today if it is over', async () => {
    const { admin, base, detail } = await setup();
    await charging({ trialDays: 0, graceDays: 0 });
    await admin.post(`${base}/trial`, { days: 5, reason }).expect(200);
    const { billing } = await detail();
    expect(billing.state).toBe('trial');
    const left = (new Date(billing.until ?? 0).getTime() - Date.now()) / 86_400_000;
    expect(left).toBeGreaterThan(4.9);
    expect(left).toBeLessThanOrEqual(5);
    await admin.post(`${base}/trial`, { days: 500, reason }).expect(400);
  });

  it('decides about money that did not fit', async () => {
    const { admin, businessId, detail } = await setup();
    await charging({ trialDays: 0, graceDays: 0 });
    const add = async (credit: number) => {
      const [invoice] = await InvoiceModel.create([
        {
          businessId,
          planId: await plan('growth'),
          planName: 'Growth',
          months: 1,
          amount: 1_000_000,
          credit,
          fullPrice: 1_000_000 + credit,
          basis: 'gone',
          currency: 'NGN',
          source: 'paystack',
          mode: 'live',
          reference: randomUUID(),
          status: 'review',
          receivedAmount: 1_000_000,
          createdByName: 'Owner',
        },
      ]);
      return `/platform/invoices/${invoice?.id as string}/resolve`;
    };
    const returned = await add(0);
    await admin.post(returned, { activate: false, reason }).expect(200);
    await admin.post(returned, { activate: true, reason }).expect(404);
    expect((await detail()).billing.state).toBe('restricted');
    const waiting = await admin.get('/platform/invoices?status=review').expect(200);
    expect(waiting.body.data.items).toEqual([]);
    await admin.post(await add(500), { activate: true, reason }).expect(200);
    expect((await detail()).billing).toMatchObject({ state: 'active', planName: 'Growth' });
  });

  it('changes plans and records what they were before', async () => {
    const { admin } = await setup();
    const [first] = (await admin.get('/platform/plans')).body.data as PlatformPlanDto[];
    if (!first) throw new Error('No plan');
    const { id, name, description, limits, aiBudgetUsd, visible, position } = first;
    const input = { name, description, limits, aiBudgetUsd, visible, position, price: 1_200_000 };
    await admin.patch(`/platform/plans/${id}`, { ...input, price: 5 }).expect(400);
    await admin.patch(`/platform/plans/${id}`, input).expect(200);
    const site = await api.get('/api/v1/public/site');
    expect(site.body.data.plans[0]).toMatchObject({ name: 'Starter', price: 1_200_000 });
    const entry = await PlatformAuditModel.findOne({ action: 'plan.updated' }).orFail();
    expect(entry.metadata).toMatchObject({ before: { price: 1_000_000 } });
    await admin.post('/platform/plans', { ...input, name: 'Market' }).expect(201);
    expect((await admin.get('/platform/plans')).body.data).toHaveLength(5);
  });
});

describe('users', () => {
  it('disables an account and ends its sessions, but never those of staff', async () => {
    const { admin, owner } = await setup();
    const support = await staff('support');
    const idOf = async (email: string) =>
      (await UserModel.findOne({ email }).orFail())._id.toString();
    const path = `/platform/users/${await idOf(owner.email)}`;
    await admin.post(`${path}/disable`, { reason }).expect(200);
    await owner.get('/account/sessions').expect(401);
    // They are gone for good, not only while the account is disabled.
    expect(await SessionModel.countDocuments({ userId: await idOf(owner.email) })).toBe(0);
    await api
      .post('/api/v1/auth/login')
      .send({ email: owner.email, password: PASSWORD })
      .expect(403);
    await admin.post(`${path}/enable`, { reason }).expect(200);
    await signIn(owner.email);
    for (const { email } of [support, admin]) {
      await admin.post(`/platform/users/${await idOf(email)}/disable`, { reason }).expect(403);
    }
    const found = await admin.get('/platform/users?search=owner').expect(200);
    expect(found.body.data.items).toMatchObject([
      { email: 'owner@example.com', businesses: [{ name: 'Kano Textiles', role: 'owner' }] },
    ]);
    expect(JSON.stringify(found.body)).not.toContain('passwordHash');
  });
});

describe('settings', () => {
  it('closes registration for everyone who is not invited', async () => {
    const { admin, owner, id } = await setup();
    await admin.patch('/platform/settings', { registrationOpen: false }).expect(200);
    const register = (email: string) =>
      api.post('/api/v1/auth/register').send({ name: 'New', email, password: PASSWORD });
    await register('new@example.com').expect(403);
    expect(await UserModel.exists({ email: 'new@example.com' })).toBeNull();
    await owner
      .post(`/businesses/${id}/invitations`, { email: 'guest@example.com', role: 'viewer' })
      .expect(201);
    await register('guest@example.com').expect(202);
    expect((await lastEmail('guest@example.com')).subject).toContain('Confirm');
  });

  it('starts to charge once, and keeps that moment', async () => {
    const { admin } = await setup();
    const read = () => PlatformSettingsModel.findById('settings').orFail();
    await admin.patch('/platform/settings', { charging: true }).expect(200);
    const { chargingSince } = await read();
    expect(chargingSince).not.toBeNull();
    await admin.patch('/platform/settings', { charging: false }).expect(200);
    await admin.patch('/platform/settings', { charging: true, trialDays: 30 }).expect(200);
    expect((await read()).chargingSince).toEqual(chargingSince);
    await admin.patch('/platform/settings', { disabledModels: ['nothing'] }).expect(400);
  });

  it('switches off a model or all agents', async () => {
    const { admin, owner, id } = await setup();
    const agents = `/businesses/${id}/agents`;
    const made = await owner.post(agents, { type: 'sales', name: 'Amina' }).expect(201);
    const { id: agentId, model } = made.body.data as { id: string; model: string };
    const chat = async () =>
      (
        await owner
          .post(`${agents}/${agentId}/chat`, { messages: [{ role: 'user', text: 'Hi' }] })
          .expect(409)
      ).body.message as string;
    await admin.patch('/platform/settings', { disabledModels: [model] }).expect(200);
    expect(await chat()).toContain('model is switched off');
    const options = await owner.get(`/businesses/${id}/agent-options`).expect(200);
    expect(JSON.stringify(options.body)).not.toContain(`"${model}"`);
    await admin.patch('/platform/settings', { aiPaused: true }).expect(200);
    expect(await chat()).toContain('paused on the whole platform');
    const health = (await admin.get('/platform/health')).body.data as PlatformHealthDto;
    expect(health.services.find((s) => s.name === 'AI')?.ok).toBe(false);
    expect(health.models.find((m) => m.id === model)).toMatchObject({ enabled: false });
    expect(JSON.stringify(health)).not.toContain(ctx.env.SESSION_SECRET);
  });
});

it('keeps the audit trail as it is', async () => {
  await expect(PlatformAuditModel.updateMany({}, { reason: 'x' })).rejects.toThrow('append-only');
  await expect(PlatformAuditModel.deleteOne({})).rejects.toThrow('append-only');
});
