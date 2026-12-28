import type { ConversationDto, MessageDto } from '@kasuwa/shared-types';
import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { ChannelError, createChannels } from '../src/channels/channel.js';
import {
  ConversationModel,
  MessageModel,
} from '../src/modules/conversations/conversation.model.js';
import { receiveMessage } from '../src/modules/conversations/receive-message.js';
import { CustomerModel } from '../src/modules/customers/customer.model.js';
import {
  addMember,
  changes,
  channel,
  createBusiness,
  createCustomer,
  ctx,
  env,
  signUp,
  type Client,
} from './harness.js';

const PHONE = '+2348031234567';

const incoming = (businessId: string, text = 'How much?', overrides: object = {}) => ({
  businessId: new Types.ObjectId(businessId),
  channel: 'whatsapp' as const,
  externalId: randomUUID(),
  contact: { id: PHONE, name: 'Zainab', phone: PHONE },
  text,
  ...overrides,
});
const from = (phone: string, name: string) => ({ contact: { id: phone, name, phone } });

async function setup() {
  const owner = await signUp('owner@example.com', 'Owner');
  const id = await createBusiness(owner);
  const base = `/businesses/${id}/conversations`;
  const list = async (client: Client = owner, query = '') =>
    (await client.get(`${base}?${query}`).expect(200)).body.data.items as ConversationDto[];
  const start = async (text?: string) => {
    await receiveMessage(ctx, incoming(id, text));
    const [conversation] = await list();
    if (!conversation) throw new Error('No conversation');
    return { conversation, path: `${base}/${conversation.id}` };
  };
  const messages = async (path: string) =>
    ((await owner.get(`${path}/messages`).expect(200)).body.data.items as MessageDto[]).reverse();
  return { owner, id, base, list, start, messages };
}
const reply = (text = 'Hello') => ({ text, idempotencyKey: randomUUID() });

describe('receiving messages', () => {
  it('creates the customer and conversation once, and ignores repeated deliveries', async () => {
    const { id, list } = await setup();
    const message = incoming(id);
    const results = await Promise.all([1, 2, 3].map(() => receiveMessage(ctx, message)));
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
    expect(await receiveMessage(ctx, message)).toEqual({ duplicate: true });
    expect(await list()).toMatchObject([
      {
        customer: { name: 'Zainab', phone: PHONE },
        status: 'open',
        unreadCount: 1,
        lastMessage: { text: 'How much?', fromCustomer: true },
      },
    ]);
    expect(changes).toHaveLength(1);
  });

  it('keeps simultaneous first messages together in one conversation', async () => {
    const { id, list } = await setup();
    await Promise.all(['a', 'b', 'c'].map((text) => receiveMessage(ctx, incoming(id, text))));
    const [conversation, ...others] = await list();
    expect(others).toEqual([]);
    expect(conversation?.unreadCount).toBe(3);
    expect(await MessageModel.countDocuments({ businessId: id })).toBe(3);
    expect(await CustomerModel.countDocuments({ businessId: id })).toBe(1);
  });

  it('recognises an existing customer by phone, and keeps the name the team gave them', async () => {
    const { owner, id, start } = await setup();
    const customer = await createCustomer(owner, id, { name: 'Hajiya Zainab' });
    const { conversation } = await start();
    expect(conversation.customer).toMatchObject({ id: customer.id, name: 'Hajiya Zainab' });
  });

  it('separates the same contact and message ID in two businesses', async () => {
    const { owner, id, list } = await setup();
    const other = await createBusiness(owner, 'Second');
    const message = incoming(id);
    await receiveMessage(ctx, message);
    const second = { ...message, businessId: new Types.ObjectId(other) };
    expect(await receiveMessage(ctx, second)).toEqual({ duplicate: false });
    expect(await list()).toHaveLength(1);
  });

  it('reopens a resolved conversation when the customer writes again', async () => {
    const { owner, start, list } = await setup();
    const { path } = await start();
    await owner.patch(path, { status: 'resolved' }).expect(200);
    await start('Are you there?');
    expect(await list(owner, 'status=open')).toHaveLength(1);
  });
});

describe('replying', () => {
  it('sends once, takes the conversation and keeps the history', async () => {
    const { owner, start, messages, list } = await setup();
    const { path } = await start();
    const body = reply('N15,000');
    const results = await Promise.all([1, 2, 3].map(() => owner.post(`${path}/messages`, body)));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(channel.sent).toEqual([{ to: PHONE, text: 'N15,000' }]);
    await owner.post(`${path}/messages`, { ...body, text: 'Other' }).expect(409);

    expect(await messages(path)).toMatchObject([
      { kind: 'inbound', text: 'How much?' },
      { kind: 'event', text: 'took the conversation', authorName: 'Owner' },
      { kind: 'outbound', text: 'N15,000', status: 'sent', authorName: 'Owner' },
    ]);
    expect(await list()).toMatchObject([
      { assignee: { name: 'Owner' }, lastMessage: { fromCustomer: false } },
    ]);
  });

  it('shows failures, hides technical details and sends again on request', async () => {
    const { owner, start, messages } = await setup();
    const { path } = await start();
    channel.failure = new Error('token abc123 rejected');
    const failed = await owner.post(`${path}/messages`, reply()).expect(201);
    expect(failed.body.data).toMatchObject({
      status: 'failed',
      error: 'The channel did not accept the message',
    });
    const retry = `${path}/messages/${failed.body.data.id}/retry`;
    channel.failure = new ChannelError('The reply window has closed');
    expect((await owner.post(retry).expect(200)).body.data.error).toBe(
      'The reply window has closed',
    );
    channel.failure = null;
    const retries = await Promise.all([owner.post(retry), owner.post(retry)]);
    expect(retries.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(channel.sent).toHaveLength(1);
    expect((await messages(path)).at(-1)).toMatchObject({ status: 'sent', error: null });
  });

  it('admits uncertainty about a message that was interrupted', async () => {
    const { owner, id, start, messages } = await setup();
    const { path } = await start();
    const sent = await owner.post(`${path}/messages`, reply()).expect(201);
    const filter = { businessId: id, _id: sent.body.data.id as string };
    const retry = `${path}/messages/${sent.body.data.id}/retry`;
    await MessageModel.updateOne(filter, { status: 'sending' });
    await owner.post(retry).expect(409);
    await MessageModel.updateOne(filter, { attemptedAt: new Date(Date.now() - 120_000) });
    const shown = (await messages(path)).at(-1);
    expect(shown?.status).toBe('failed');
    expect(shown?.error).toContain('may or may not');
    await owner.post(retry).expect(200);
  });

  it('refuses when the channel is not connected', async () => {
    const { owner, id, base, list } = await setup();
    await receiveMessage(ctx, incoming(id, 'Hi', { channel: 'instagram' }));
    const [conversation] = await list();
    const res = await owner.post(`${base}/${conversation?.id}/messages`, reply()).expect(409);
    expect(res.body.error.code).toBe('CHANNEL_UNAVAILABLE');
  });

  it('never sends notes to the customer', async () => {
    const { owner, start, messages } = await setup();
    const { path } = await start();
    await owner.post(`${path}/notes`, { text: 'Difficult customer' }).expect(201);
    expect(channel.sent).toEqual([]);
    expect((await messages(path)).at(-1)).toMatchObject({ kind: 'note', status: null });
  });
});

describe('organising the inbox', () => {
  it('assigns only to people who can answer, and records each change', async () => {
    const { owner, id, start, list, messages } = await setup();
    const { path } = await start();
    const agent = await addMember(owner, id, 'agent@example.com', 'support_agent');
    const viewer = await addMember(owner, id, 'viewer@example.com', 'viewer');
    const stranger = await signUp('stranger@example.com');
    const assign = (client: Client) => owner.patch(path, { assigneeId: client.state.user.id });

    await assign(viewer.client).expect(400);
    await assign(stranger).expect(400);
    await assign(agent.client).expect(200);
    await owner.patch(path, { priority: 'high', tags: ['Delivery'] }).expect(200);
    expect((await messages(path)).map((m) => m.text)).toEqual([
      'How much?',
      'assigned it to Test User',
      'set the priority to high',
      'set the tags to delivery',
    ]);
    expect(await list(agent.client, 'assignee=me&priority=high&tag=delivery')).toHaveLength(1);
    expect(await list(owner, 'assignee=me')).toHaveLength(0);

    // Losing the right to answer, or leaving, returns the conversation to the team.
    const member = `/businesses/${id}/members/${agent.memberId}`;
    await owner.patch(member, { role: 'viewer' }).expect(200);
    expect(await list(owner, 'assignee=none')).toHaveLength(1);
    await owner.patch(member, { role: 'manager' }).expect(200);
    await assign(agent.client).expect(200);
    await owner.delete(member).expect(200);
    expect(await list(owner, 'assignee=none')).toHaveLength(1);
  });

  it('lets viewers read without changing anything', async () => {
    const { owner, id, start } = await setup();
    const { path } = await start();
    const { client } = await addMember(owner, id, 'viewer@example.com', 'viewer');
    await client.get(`${path}/messages`).expect(200);
    await client.post(`${path}/messages`, reply()).expect(403);
    await client.post(`${path}/notes`, { text: 'X' }).expect(403);
    await client.post(`${path}/read`).expect(403);
    await client.patch(path, { status: 'resolved' }).expect(403);
  });

  it('tracks unread messages', async () => {
    const { owner, id, start, list } = await setup();
    const { path } = await start();
    const summary = async () =>
      (await owner.get(`/businesses/${id}/sales-summary`).expect(200)).body.data;
    expect(await summary()).toMatchObject({ openConversations: 1, unreadConversations: 1 });
    // Reading is explicit: a reply does not hide a message that arrived at the same moment.
    await owner.post(`${path}/messages`, reply()).expect(201);
    expect(await list(owner, 'unread=true')).toHaveLength(1);
    await owner.post(`${path}/read`).expect(200);
    expect(await list(owner, 'unread=true')).toHaveLength(0);
    expect(await summary()).toMatchObject({ openConversations: 1, unreadConversations: 0 });
  });

  it('pages by latest message without skipping equal times, and searches customers', async () => {
    const { owner, id, base, list } = await setup();
    for (const [i, name] of ['Ada', 'Bola', 'Chidi', 'Dauda'].entries()) {
      await receiveMessage(ctx, incoming(id, 'Hi', from(`+23480300000${i}0`, name)));
    }
    await ConversationModel.updateMany({ businessId: id }, { lastMessageAt: new Date(1000) });
    const names: string[] = [];
    let cursor = '';
    do {
      const res = await owner.get(`${base}?limit=1${cursor && `&cursor=${cursor}`}`).expect(200);
      names.push(...(res.body.data.items as ConversationDto[]).map((c) => c.customer.name));
      cursor = (res.body.data.nextCursor as string | null) ?? '';
    } while (cursor);
    expect(names).toEqual(['Dauda', 'Chidi', 'Bola', 'Ada']);
    expect((await list(owner, 'search=bol')).map((c) => c.customer.name)).toEqual(['Bola']);
    await owner.get(`${base}?cursor=broken`).expect(400);
  });

  it('erases conversations together with the customer', async () => {
    const { owner, id, start } = await setup();
    const { conversation, path } = await start('My address is 1 Zoo Road');
    await owner.delete(`/businesses/${id}/customers/${conversation.customer.id}`).expect(200);
    await owner.get(path).expect(404);
    expect(await MessageModel.countDocuments({ businessId: id })).toBe(0);
  });
});

describe('isolation and environments', () => {
  it('hides conversations from other businesses', async () => {
    const { start, id } = await setup();
    const { conversation, path } = await start();
    const thief = await signUp('thief@example.com');
    const own = await createBusiness(thief, 'Thief Ltd');
    const [message] = await MessageModel.find({ businessId: id }).lean();
    for (const target of [path, `/businesses/${own}/conversations/${conversation.id}`]) {
      const attempts = [
        thief.get(target),
        thief.patch(target, { status: 'resolved' }),
        thief.post(`${target}/read`),
        thief.get(`${target}/messages`),
        thief.post(`${target}/messages`, reply()),
        thief.post(`${target}/messages/${message?._id.toString()}/retry`),
        thief.post(`${target}/notes`, { text: 'X' }),
      ];
      for (const attempt of attempts) expect((await attempt).status).toBe(404);
    }
    await thief.get(`/businesses/${id}/conversations`).expect(404);
    await thief.post(`/businesses/${id}/realtime-ticket`).expect(404);
    const simulated = { phone: PHONE, name: 'X', text: 'X' };
    await thief.post(`/businesses/${id}/simulated-messages`, simulated).expect(404);
    expect(channel.sent).toEqual([]);
  });

  it('has no simulator in production', () => {
    expect(createChannels({ ...env, NODE_ENV: 'production' })).toEqual({});
  });
});
