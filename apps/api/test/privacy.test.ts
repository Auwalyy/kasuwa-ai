import type { AccountExportDto, BusinessDto, SessionStateDto } from '@kasuwa/shared-types';
import { randomUUID } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { AccountEventModel } from '../src/modules/account/account-event.model.js';
import { SessionModel } from '../src/modules/auth/session.model.js';
import { InvoiceModel } from '../src/modules/billing/billing.model.js';
import { BusinessModel } from '../src/modules/businesses/business.model.js';
import {
  ConversationModel,
  MessageModel,
} from '../src/modules/conversations/conversation.model.js';
import { receiveMessage } from '../src/modules/conversations/receive-message.js';
import { MembershipModel } from '../src/modules/memberships/membership.model.js';
import { PaymentAccountModel, PaymentLinkModel } from '../src/modules/payments/payment.model.js';
import { PlatformAuditModel } from '../src/modules/platform/platform.model.js';
import { sweepPrivacy } from '../src/modules/privacy/deletion.js';
import { UserModel } from '../src/modules/users/user.model.js';
import {
  PASSWORD,
  addMember,
  api,
  background,
  createBusiness,
  createCustomer,
  createProduct,
  ctx,
  lastEmail,
  mailer,
  signUp,
  type Client,
} from './harness.js';

const DAY = 86_400_000;
const password = PASSWORD;
const later = (days: number) => Date.now() + days * DAY;

/** A business with something in most collections. */
async function shop(email: string, name: string) {
  const owner = await signUp(email, 'Owner');
  const id = await createBusiness(owner, name);
  const businessId = new Types.ObjectId(id);
  const base = `/businesses/${id}`;
  const product = await createProduct(owner, id);
  const customer = await createCustomer(owner, id, { name: `Customer of ${name}` });
  const variantId = product.variants[0]?.id;
  const items = [{ variantId, quantity: 1 }];
  const order = { customerId: customer.id, items, idempotencyKey: randomUUID() };
  const made = await owner.post(`${base}/orders`, order);
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  await owner.post(`${base}/customers/${customer.id}/notes`, { text: 'Likes blue' }).expect(201);
  await receiveMessage(ctx, {
    businessId,
    channel: 'simulator',
    contact: { id: '+2348030000000', name: 'Zainab', phone: '+2348030000000' },
    externalId: randomUUID(),
    text: `Hello ${name}`,
  });
  await PaymentAccountModel.create({
    businessId,
    provider: 'paystack',
    mode: 'test',
    secretKey: 'sealed-secret',
  });
  const orderId = new Types.ObjectId();
  await PaymentLinkModel.create({
    businessId,
    orderId,
    token: `link-${id}`,
    provider: 'paystack',
    createdByName: 'Owner',
  });
  return { owner, id, businessId, base };
}
/** How many records each collection has for a business. */
async function counts(businessId: Types.ObjectId) {
  const found: Record<string, number> = {};
  for (const [name, collection] of Object.entries(mongoose.connection.collections)) {
    const count = await collection.countDocuments({ businessId });
    if (count > 0) found[name] = count;
  }
  return found;
}
const download = (client: Client, base: string, body: object = { password }) =>
  client.post(`${base}/export`, body);

describe('taking data along', () => {
  it('gives the owner everything of this business, without credentials', async () => {
    const { owner, base } = await shop('owner@example.com', 'Kano Textiles');
    await shop('rival@example.com', 'Rival Shop');
    const res = await download(owner, base).expect(200);
    expect(res.headers['content-disposition']).toContain('kasuwa-export.json');
    expect(res.headers['cache-control']).toBe('no-store');
    const data = res.body as Record<string, { text?: string; action?: string }[]>;
    expect(data).toMatchObject({
      business: { name: 'Kano Textiles' },
      members: [{ email: 'owner@example.com' }],
      orders: [{ customer: { name: 'Customer of Kano Textiles' } }],
      customerNotes: [{ text: 'Likes blue' }],
    });
    for (const name of ['customers', 'products', 'variants', 'stockMovements', 'conversations']) {
      expect(data[name], name).not.toEqual([]);
    }
    expect(data.messages?.map((m) => m.text)).toContain('Hello Kano Textiles');
    expect(data.activity?.map((a) => a.action)).toContain('business.exported');
    expect(res.text).not.toMatch(/Rival|sealed-secret|link-[a-f\d]{24}|passwordHash|tokenHash/);
  });

  it('needs the password, and is for owners only', async () => {
    const { owner, base, id } = await shop('owner@example.com', 'Kano Textiles');
    const { client: admin } = await addMember(owner, id, 'admin@example.com', 'admin');
    const stranger = await signUp('stranger@example.com');
    await download(owner, base, { password: 'wrong password' }).expect(400);
    await download(owner, base, {}).expect(400);
    await download(admin, base).expect(403);
    await download(stranger, base).expect(404);
    await admin.post(`${base}/deletion`, { password }).expect(403);
    await admin.patch(`${base}/retention`, { months: 6 }).expect(403);
  });

  it('gives people what is stored about themselves', async () => {
    const { owner } = await shop('owner@example.com', 'Kano Textiles');
    const { body } = await owner.get('/account/export').expect(200);
    expect(body.data as AccountExportDto).toMatchObject({
      profile: { email: 'owner@example.com' },
      businesses: [{ name: 'Kano Textiles', role: 'owner' }],
      activity: [{ action: 'signed_in' }],
    });
    expect(JSON.stringify(body)).not.toMatch(/hash|secret/i);
  });
});

describe('deleting a business', () => {
  it('waits 14 days, then removes everything of this business and nothing else', async () => {
    const mine = await shop('owner@example.com', 'Kano Textiles');
    const rival = await shop('rival@example.com', 'Rival Shop');
    const untouched = await counts(rival.businessId);
    await mine.owner.post(`${mine.base}/deletion`, { password: 'wrong password' }).expect(400);
    const planned = (await mine.owner.post(`${mine.base}/deletion`, { password }).expect(200)).body
      .data as BusinessDto;
    expect((await lastEmail('owner@example.com')).subject).toBe('Kano Textiles will be deleted');
    // Asking twice does not start again.
    const again = await mine.owner.post(`${mine.base}/deletion`, { password }).expect(200);
    expect(again.body.data.deletionAt).toBe(planned.deletionAt);

    await sweepPrivacy(ctx, later(13));
    await mine.owner.get(mine.base).expect(200);
    await sweepPrivacy(ctx, later(15));
    await mine.owner.get(mine.base).expect(404);
    expect(await counts(mine.businessId)).toEqual({});
    expect(await BusinessModel.exists({ _id: mine.businessId })).toBeNull();
    expect(await counts(rival.businessId)).toEqual(untouched);
    expect(await PlatformAuditModel.findOne({ action: 'business.deleted' })).toMatchObject({
      target: 'Kano Textiles',
      actorName: 'Server',
    });
    // The person keeps the account.
    const session = (await mine.owner.get('/auth/session').expect(200)).body
      .data as SessionStateDto;
    expect(session.businesses).toEqual([]);
  });

  it('can be cancelled, and spares a suspended business', async () => {
    const { owner, base, businessId } = await shop('owner@example.com', 'Kano Textiles');
    await owner.post(`${base}/deletion`, { password }).expect(200);
    const kept = await owner.delete(`${base}/deletion`).expect(200);
    expect(kept.body.data.deletionAt).toBeNull();
    expect((await lastEmail('owner@example.com')).subject).toBe('Kano Textiles stays');
    await sweepPrivacy(ctx, later(15));
    await owner.get(base).expect(200);

    await owner.post(`${base}/deletion`, { password }).expect(200);
    await BusinessModel.updateOne({ _id: businessId }, { suspendedAt: new Date() });
    await sweepPrivacy(ctx, later(15));
    expect(await BusinessModel.exists({ _id: businessId })).not.toBeNull();
    expect(await MembershipModel.countDocuments({ businessId })).toBe(1);
  });

  it('keeps the invoices of money that the platform received', async () => {
    const { owner, base, businessId } = await shop('owner@example.com', 'Kano Textiles');
    const invoice = {
      businessId,
      planId: new Types.ObjectId(),
      planName: 'Starter',
      months: 1,
      amount: 100,
      fullPrice: 100,
      currency: 'NGN',
      source: 'manual' as const,
      status: 'paid' as const,
      createdByName: 'Amina',
    };
    await InvoiceModel.create([
      { ...invoice, mode: 'live', receivedAmount: 100, reference: 'live' },
      { ...invoice, mode: 'live', receivedAmount: 0, reference: 'gift' },
      { ...invoice, mode: 'test', receivedAmount: 100, reference: 'test' },
    ]);
    await owner.post(`${base}/deletion`, { password }).expect(200);
    await sweepPrivacy(ctx, later(15));
    expect(await InvoiceModel.find({ businessId }).lean()).toMatchObject([
      { reference: 'live', businessName: 'Kano Textiles', createdByName: 'Deleted' },
    ]);
  });
});

describe('old data', () => {
  it('deletes messages after the chosen time, and only where that was chosen', async () => {
    const mine = await shop('owner@example.com', 'Kano Textiles');
    const rival = await shop('rival@example.com', 'Rival Shop');
    await mine.owner.patch(`${mine.base}/retention`, { months: 1 }).expect(400);
    await mine.owner.patch(`${mine.base}/retention`, { months: 6 }).expect(200);
    const count = ({ businessId }: { businessId: Types.ObjectId }) =>
      MessageModel.countDocuments({ businessId });
    const before = await count(mine);
    expect(before).toBeGreaterThan(0);
    await sweepPrivacy(ctx, later(170));
    expect(await count(mine)).toBe(before);
    await sweepPrivacy(ctx, later(190));
    expect(await count(mine)).toBe(0);
    expect(await count(rival)).toBe(before);
    const { businessId } = mine;
    expect((await ConversationModel.findOne({ businessId }))?.lastMessageText).toBe('');
    // Orders are business records and stay.
    expect((await mine.owner.get(`${mine.base}/orders`)).body.data.items).toHaveLength(1);
    await mine.owner.patch(`${mine.base}/retention`, { months: null }).expect(200);
  });

  it('deletes accounts that nobody confirmed for 30 days', async () => {
    await signUp('real@example.com');
    const input = { name: 'Typo', email: 'typo@example.com', password };
    await api.post('/api/v1/auth/register').send(input).expect(202);
    await sweepPrivacy(ctx, later(29));
    expect(await UserModel.countDocuments()).toBe(2);
    await sweepPrivacy(ctx, later(31));
    expect((await UserModel.find()).map((u) => u.email)).toEqual(['real@example.com']);
  });
});

describe('deleting an account', () => {
  it('leaves all businesses and removes what belongs to the person', async () => {
    const { owner, id, businessId } = await shop('owner@example.com', 'Kano Textiles');
    const { client } = await addMember(owner, id, 'musa@example.com', 'sales_agent');
    const user = await UserModel.findOne({ email: 'musa@example.com' }).orFail();
    await ConversationModel.updateMany({ businessId }, { assigneeId: user._id });
    await client.post('/account/delete', { password: 'wrong password' }).expect(400);
    await client.post('/account/delete', { password }).expect(200);
    await client.get('/auth/session').expect(401);
    const userId = user._id;
    expect(await UserModel.exists({ _id: userId })).toBeNull();
    expect(await SessionModel.countDocuments({ userId })).toBe(0);
    expect(await AccountEventModel.countDocuments({ userId })).toBe(0);
    expect((await owner.get(`/businesses/${id}/members`)).body.data).toHaveLength(1);
    expect((await ConversationModel.findOne({ businessId }))?.assigneeId).toBeNull();
    expect((await lastEmail('musa@example.com')).subject).toContain('was deleted');
  });

  it('never leaves a business without an owner, or removes staff', async () => {
    const { owner, id } = await shop('owner@example.com', 'Kano Textiles');
    const { client } = await addMember(owner, id, 'second@example.com', 'admin');
    const refused = await owner.post('/account/delete', { password }).expect(409);
    expect(refused.body.message).toContain('only owner of Kano Textiles');
    await owner.get('/auth/session').expect(200);

    await MembershipModel.updateMany({ businessId: new Types.ObjectId(id) }, { role: 'owner' });
    const results = await Promise.all(
      [owner, client].map((c) => c.post('/account/delete', { password })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);

    const staff = await signUp('staff@example.com');
    await UserModel.updateOne({ email: 'staff@example.com' }, { platformRole: 'support' });
    await staff.post('/account/delete', { password }).expect(403);
    await background.drain();
    expect(mailer.sent.filter((m) => m.subject.includes('was deleted'))).toHaveLength(1);
  });
});
