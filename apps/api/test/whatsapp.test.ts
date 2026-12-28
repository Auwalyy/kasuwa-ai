import type {
  AgentDto,
  ConversationDto,
  MessageDto,
  WhatsAppConnectionDto,
  WhatsAppTemplateDto,
} from '@kasuwa/shared-types';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditLogModel } from '../src/modules/audit/audit.model.js';
import {
  ConversationModel,
  MessageModel,
} from '../src/modules/conversations/conversation.model.js';
import { CustomerModel } from '../src/modules/customers/customer.model.js';
import { WhatsAppConnectionModel } from '../src/modules/whatsapp/connection.model.js';
import { GraphApi } from '../src/modules/whatsapp/graph-api.js';
import { WhatsAppAdapter } from '../src/modules/whatsapp/whatsapp.js';
import { SecretBox } from '../src/utils/secret-box.js';
import {
  APP_SECRET,
  FakeGraph,
  NUMBER,
  PHONE,
  TOKEN,
  USER,
  WABA,
  incoming,
  textMessage,
  webhook,
} from './fake-graph.js';
import {
  addMember,
  ai,
  api,
  background,
  calls,
  channel,
  createBusiness,
  createProduct,
  ctx,
  says,
  signUp,
  type Client,
} from './harness.js';

let graph = new FakeGraph();
beforeAll(() => {
  const secrets = new SecretBox(randomBytes(32).toString('base64'));
  const fetcher = ((...args: Parameters<typeof fetch>) => graph.fetch(...args)) as typeof fetch;
  ctx.whatsapp = { graph: new GraphApi(fetcher, 0), secrets };
  ctx.channels.whatsapp = new WhatsAppAdapter(ctx.whatsapp, ctx.logger);
});
beforeEach(() => {
  graph = new FakeGraph();
});
afterAll(() => {
  ctx.whatsapp = null;
  ctx.channels.whatsapp = channel;
});

const credentials = {
  wabaId: WABA,
  phoneNumberId: NUMBER,
  accessToken: TOKEN,
  appSecret: APP_SECRET,
};
const hook = (connection: WhatsAppConnectionDto) => new URL(connection.webhookUrl).pathname;

async function connect(owner: Client, id: string) {
  const res = await owner.post(`/businesses/${id}/whatsapp`, credentials).expect(200);
  return res.body.data as WhatsAppConnectionDto;
}
const verify = (connection: WhatsAppConnectionDto, token = connection.verifyToken) =>
  api.get(hook(connection)).query({
    'hub.mode': 'subscribe',
    'hub.challenge': '1158201444',
    'hub.verify_token': token,
  });
const post = (connection: WhatsAppConnectionDto, body: object, secret = APP_SECRET) => {
  const text = JSON.stringify(body);
  const signature = createHmac('sha256', secret).update(text).digest('hex');
  return api
    .post(hook(connection))
    .set('Content-Type', 'application/json')
    .set('X-Hub-Signature-256', `sha256=${signature}`)
    .send(text);
};

async function setup() {
  const owner = await signUp('owner@example.com', 'Owner');
  const id = await createBusiness(owner);
  const connection = await connect(owner, id);
  await verify(connection).expect(200);
  const base = `/businesses/${id}`;
  const deliver = async (body: object) => {
    await post(connection, body).expect(200);
    await background.drain();
  };
  const list = async () =>
    (await owner.get(`${base}/conversations`).expect(200)).body.data.items as ConversationDto[];
  const conversation = async () => {
    const [first] = await list();
    if (!first) throw new Error('No conversation');
    return { ...first, path: `${base}/conversations/${first.id}` };
  };
  const messages = async () => {
    const { path } = await conversation();
    const { items } = (await owner.get(`${path}/messages`).expect(200)).body.data;
    return (items as MessageDto[]).reverse();
  };
  const reply = async (text = 'Hello') => {
    const { path } = await conversation();
    return owner.post(`${path}/messages`, { text, idempotencyKey: randomUUID() });
  };
  const status = (id: string, status: string, more: object = {}) =>
    webhook({ statuses: [{ id, status, timestamp: '1', recipient_user_id: USER, ...more }] });
  const externalId = async () => {
    const [m] = await MessageModel.find({ businessId: id, kind: 'outbound' })
      .sort({ _id: -1 })
      .lean();
    return m?.externalId ?? '';
  };
  return {
    owner,
    id,
    base,
    connection,
    deliver,
    list,
    conversation,
    messages,
    reply,
    status,
    externalId,
  };
}
/** As if the customer had last written this long ago. */
const waited = (businessId: string, hours: number) =>
  ConversationModel.updateMany(
    { businessId },
    { lastInboundAt: new Date(Date.now() - hours * 3_600_000) },
  );

describe('connecting', () => {
  it('is connected only after Meta confirmed the webhook, and hides the credentials', async () => {
    const owner = await signUp('owner@example.com');
    const id = await createBusiness(owner);
    const path = `/businesses/${id}/whatsapp`;
    expect((await owner.get(path).expect(200)).body.data).toBeNull();
    const connection = await connect(owner, id);
    expect(connection).toMatchObject({
      status: 'waiting_for_webhook',
      displayPhoneNumber: '+234 803 000 0000',
      verifiedName: 'Kano Textiles',
    });
    expect(graph.requests).toContain(`POST ${WABA}/subscribed_apps`);
    await verify(connection, 'wrong').expect(403);
    expect((await owner.get(path)).body.data.status).toBe('waiting_for_webhook');
    const res = await verify(connection).expect(200);
    expect(res.text).toBe('1158201444');
    expect(res.type).toBe('text/plain');
    const after = (await owner.get(path).expect(200)).body;
    expect(after.data.status).toBe('connected');

    const stored = await WhatsAppConnectionModel.findOne({ businessId: id }).lean();
    const logs = await AuditLogModel.find({ businessId: id }).lean();
    for (const secret of [TOKEN, APP_SECRET]) {
      expect(JSON.stringify([stored, logs, after, connection])).not.toContain(secret);
    }
    expect(logs.map((l) => l.action)).toContain('whatsapp.connected');
  });

  it('refuses credentials that Meta refuses, and keeps nothing', async () => {
    const owner = await signUp('owner@example.com');
    const id = await createBusiness(owner);
    const path = `/businesses/${id}/whatsapp`;
    const wrong = { ...credentials, accessToken: 'EAA-another-token-that-is-wrong' };
    expect((await owner.post(path, wrong).expect(400)).body.message).toMatch(/token/);
    await owner.post(path, { ...credentials, phoneNumberId: '12345678' }).expect(400);
    await owner.post(path, { ...credentials, wabaId: '12345678' }).expect(400);
    graph.numbers = ['111222333'];
    const res = await owner.post(path, credentials).expect(400);
    expect(res.body.error.details[0].path).toBe('phoneNumberId');
    expect(await WhatsAppConnectionModel.countDocuments({ businessId: id })).toBe(0);
  });

  it('gives one number to one business, and only owners and admins manage it', async () => {
    const { owner, id, base } = await setup();
    const other = await signUp('other@example.com');
    const otherId = await createBusiness(other, 'Other');
    await other.post(`/businesses/${otherId}/whatsapp`, credentials).expect(409);
    await other.get(`${base}/whatsapp`).expect(404);
    await other.delete(`${base}/whatsapp`).expect(404);
    const manager = await addMember(owner, id, 'manager@example.com', 'manager');
    await manager.client.get(`${base}/whatsapp`).expect(403);
    await manager.client.post(`${base}/whatsapp`, credentials).expect(403);
    await manager.client.delete(`${base}/whatsapp`).expect(403);
  });

  it('stops everything when it is disconnected', async () => {
    const { owner, base, connection, deliver, reply } = await setup();
    await deliver(textMessage('Hi'));
    await owner.delete(`${base}/whatsapp`).expect(200);
    await background.drain();
    expect(graph.requests).toContain(`DELETE ${WABA}/subscribed_apps`);
    await post(connection, textMessage('Still there?')).expect(404);
    expect((await reply()).status).toBe(409);
    expect((await owner.get(`${base}/whatsapp`)).body.data).toBeNull();
  });

  it('shows an expired token, and recovers with a new one', async () => {
    const { owner, base, deliver, reply, messages } = await setup();
    await deliver(textMessage('Hi'));
    graph.token = 'EAA-a-new-token-that-is-long-enough';
    await reply();
    expect((await messages()).at(-1)).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('token') as string,
    });
    const state = async () => (await owner.get(`${base}/whatsapp`)).body.data.status as string;
    expect(await state()).toBe('error');
    await owner.post(`${base}/whatsapp/check`).expect(200);
    expect(await state()).toBe('error');
    // The same app keeps its confirmed webhook.
    await owner.post(`${base}/whatsapp`, { ...credentials, accessToken: graph.token }).expect(200);
    expect(await state()).toBe('connected');
    const appSecret = 'f'.repeat(32);
    await owner
      .post(`${base}/whatsapp`, { ...credentials, accessToken: graph.token, appSecret })
      .expect(200);
    expect(await state()).toBe('waiting_for_webhook');
  });

  it('registers a number', async () => {
    const { owner, base } = await setup();
    await owner.post(`${base}/whatsapp/register`, { pin: '12' }).expect(400);
    await owner.post(`${base}/whatsapp/register`, { pin: '123456' }).expect(200);
    expect(graph.requests).toContain(`POST ${NUMBER}/register`);
  });
});

describe('receiving', () => {
  it('accepts only requests that Meta signed', async () => {
    const { owner, id, base, connection } = await setup();
    const body = textMessage('Forged');
    await post(connection, body, 'e'.repeat(32)).expect(403);
    await api.post(hook(connection)).send(body).expect(403);
    expect(await MessageModel.countDocuments({ businessId: id })).toBe(0);
    const state = async () => (await owner.get(`${base}/whatsapp`)).body.data.error as string;
    expect(await state()).toMatch(/app secret/);
    await post(connection, textMessage('Real')).expect(200);
    expect(await state()).toBeNull();
    // Once it works, strangers cannot change the state.
    await post(connection, body, 'e'.repeat(32)).expect(403);
    expect(await state()).toBeNull();
    await api.post('/api/v1/webhooks/whatsapp/aaaaaaaaaaaaaaaaaaaaaaaa').send(body).expect(404);
    await post(connection, { nonsense: true }).expect(200);
  });

  it('stores each message once, for the right number only', async () => {
    const { id, connection, deliver, conversation, messages, list } = await setup();
    const body = textMessage('How much is the dress?');
    await Promise.all([post(connection, body), post(connection, body)]);
    await deliver(body);
    expect(await messages()).toHaveLength(1);
    expect(await conversation()).toMatchObject({
      channel: 'whatsapp',
      customer: { name: 'Zainab Musa', phone: `+${PHONE}` },
      unreadCount: 1,
    });
    const another = textMessage('For another number', { from_user_id: 'NG.1' });
    const { metadata, ...value } = another.entry[0]?.changes[0]?.value ?? {};
    expect(metadata).toBeTruthy();
    await deliver(webhook(value, WABA, '111222333'));
    await deliver(webhook(value, '111222333'));
    expect(await list()).toHaveLength(1);
    expect(await messages()).toHaveLength(1);
    expect(await CustomerModel.countDocuments({ businessId: id })).toBe(1);
  });

  it('recognises people who hide their number, and follows a changed identity', async () => {
    const { id, deliver, conversation, list, reply } = await setup();
    await deliver(textMessage('Hi', {}, {}));
    expect((await conversation()).customer).toMatchObject({ name: 'Zainab Musa', phone: null });
    await reply();
    expect(graph.sent[0]).toMatchObject({ recipient: USER });
    expect(graph.sent[0]).not.toHaveProperty('to');

    const system = {
      type: 'user_changed_number',
      previous_user_id: USER,
      user_id: 'NG.999',
      wa_id: '2348039999999',
    };
    await deliver(incoming({ type: 'system', system }));
    await deliver(textMessage('New number', { from_user_id: 'NG.999' }, { user_id: 'NG.999' }));
    expect(await list()).toHaveLength(1);
    expect((await conversation()).customer.phone).toBe('+2348039999999');
    expect(await CustomerModel.countDocuments({ businessId: id })).toBe(1);
  });

  it('describes files, places and taps, and skips what it does not know', async () => {
    const { deliver, messages } = await setup();
    const image = { id: '555', mime_type: 'image/jpeg', caption: 'I paid' };
    await deliver(incoming({ type: 'image', image }));
    await deliver(incoming({ type: 'document', document: { id: '556', filename: 'list.pdf' } }));
    await deliver(incoming({ type: 'audio', audio: { id: '557', voice: true } }));
    await deliver(incoming({ type: 'button', button: { text: 'Yes', payload: 'x' } }));
    const interactive = { type: 'list_reply', list_reply: { id: '1', title: 'Red' } };
    await deliver(incoming({ type: 'interactive', interactive }));
    const location = { latitude: 12, longitude: 8.5, name: 'Shop' };
    await deliver(incoming({ type: 'location', location }));
    await deliver(incoming({ type: 'reaction', reaction: { message_id: 'x', emoji: '👍' } }));
    await deliver(incoming({ type: 'unsupported', errors: [{ code: 131051 }] }));
    await deliver(incoming({ type: 'text', text: { body: 7 } }));
    const all = await messages();
    expect(all.map((m) => m.text)).toEqual([
      '[Image] I paid',
      '[Document: list.pdf]',
      '[Voice message]',
      'Yes',
      'Red',
      '[Location] Shop, 12, 8.5',
      '[A message that cannot be shown here]',
    ]);
    expect(all[0]?.media).toEqual({ kind: 'image', filename: null });
  });

  it('passes files on without storing them, and never sends the token elsewhere', async () => {
    const { owner, base, deliver, conversation, messages } = await setup();
    await deliver(incoming({ type: 'image', image: { id: '555', mime_type: 'image/jpeg' } }));
    const html = { id: '555', mime_type: 'text/html', filename: 'a.html' };
    await deliver(incoming({ type: 'document', document: html }));
    await deliver(textMessage('No file'));
    const { path } = await conversation();
    const [first, second, third] = await messages();
    const file = (m?: MessageDto) => `${path}/messages/${m?.id}/media`;
    const image = await owner.get(file(first)).expect(200);
    expect(image.headers['content-type']).toBe('image/jpeg');
    expect(image.headers['x-content-type-options']).toBe('nosniff');
    expect(image.headers['cache-control']).toBe('no-store');
    expect((image.body as Buffer).toString()).toBe('file content');
    // Could contain scripts, so a browser may only save it.
    const page = await owner.get(file(second)).expect(200);
    expect(page.headers['content-type']).toBe('application/octet-stream');
    expect(page.headers['content-disposition']).toContain('attachment');
    await owner.get(file(third)).expect(404);
    for (const url of ['https://evil.example/fbsbx.com', 'http://lookaside.fbsbx.com/x']) {
      graph.mediaUrl = url;
      await owner.get(file(first)).expect(404);
    }
    const stranger = await signUp('stranger@example.com');
    await stranger.get(file(first)).expect(404);
    expect(base).toBeTruthy();
  });
});

describe('sending', () => {
  it('follows a reply until it is read, in whatever order the reports arrive', async () => {
    const { deliver, reply, messages, status, externalId } = await setup();
    await deliver(textMessage('Hi'));
    expect((await reply('Welcome')).body.data.status).toBe('sent');
    expect(graph.sent).toEqual([
      expect.objectContaining({ recipient: USER, text: { body: 'Welcome', preview_url: false } }),
    ]);
    const wamid = await externalId();
    const last = async () => (await messages()).at(-1)?.status;
    await deliver(status(wamid, 'delivered'));
    expect(await last()).toBe('delivered');
    await deliver(status(wamid, 'read'));
    await deliver(status(wamid, 'delivered'));
    await deliver(status(wamid, 'sent'));
    await deliver(status(wamid, 'failed', { errors: [{ code: 131026 }] }));
    expect(await last()).toBe('read');
  });

  it('keeps a report that is faster than the answer to the request', async () => {
    const { deliver, connection, reply, messages, status } = await setup();
    await deliver(textMessage('Hi'));
    graph.beforeAnswer = (id) => post(connection, status(id, 'delivered')).expect(200);
    await reply();
    expect((await messages()).at(-1)?.status).toBe('delivered');
  });

  it('explains a message that could not be delivered', async () => {
    const { deliver, reply, messages, status, externalId } = await setup();
    await deliver(textMessage('Hi'));
    await reply();
    await deliver(status(await externalId(), 'failed', { errors: [{ code: 130403 }] }));
    expect((await messages()).at(-1)).toMatchObject({
      status: 'failed',
      error: 'This customer has blocked your number.',
    });
  });

  it('repeats only what Meta clearly refused for the moment', async () => {
    const { deliver, reply, messages } = await setup();
    await deliver(textMessage('Hi'));
    graph.failures = [130429, 131056];
    expect((await reply()).body.data.status).toBe('sent');
    expect(graph.sent).toHaveLength(1);

    const attempts = () => graph.requests.filter((r) => r.endsWith('/messages')).length;
    graph.failures = [null];
    let before = attempts();
    await reply('Lost?');
    expect(attempts() - before).toBe(1);
    expect((await messages()).at(-1)?.error).toMatch(/may or may not/);
    graph.failures = [131026];
    before = attempts();
    await reply('Gone?');
    expect(attempts() - before).toBe(1);
  });

  it('allows only templates once 24 hours have passed', async () => {
    const { owner, id, deliver, reply, conversation, messages } = await setup();
    await deliver(textMessage('Hi'));
    graph.failures = [131026];
    await reply('Fails');
    await waited(id, 24.1);
    const { path, replyUntil } = await conversation();
    expect(new Date(replyUntil ?? '').getTime()).toBeLessThan(Date.now());
    const sent = graph.sent.length;
    const refused = await reply();
    expect(refused.status).toBe(409);
    expect(refused.body.message).toMatch(/24 hours/);
    const failed = (await messages()).at(-1);
    const again = await owner.post(`${path}/messages/${failed?.id}/retry`).expect(200);
    expect(again.body.data.error).toMatch(/24 hours/);
    expect(graph.sent).toHaveLength(sent);

    const idempotencyKey = randomUUID();
    const input = {
      idempotencyKey,
      name: 'order_ready',
      language: 'en',
      values: { 1: 'Zainab', 2: '#7' },
    };
    const res = await owner.post(`${path}/template`, input).expect(201);
    await owner.post(`${path}/template`, input).expect(201);
    expect(res.body.data).toMatchObject({
      text: 'Hello Zainab, your order #7 is ready.',
      status: 'sent',
    });
    expect(graph.sent).toHaveLength(sent + 1);
    expect(graph.sent.at(-1)).toMatchObject({
      type: 'template',
      template: {
        name: 'order_ready',
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Zainab' },
              { type: 'text', text: '#7' },
            ],
          },
        ],
      },
    });
    await deliver(textMessage('Thanks'));
    expect((await reply('You are welcome')).status).toBe(201);
  });

  it('offers only approved service templates that it can fill in', async () => {
    const { owner, base, deliver, conversation } = await setup();
    await deliver(textMessage('Hi'));
    const list = (await owner.get(`${base}/whatsapp/templates`).expect(200)).body
      .data as WhatsAppTemplateDto[];
    expect(list.map((t) => [t.name, t.variables])).toEqual([
      ['order_ready', ['1', '2']],
      ['named', ['first_name']],
    ]);
    const { path } = await conversation();
    const send = (name: string, values: object) =>
      owner.post(`${path}/template`, {
        idempotencyKey: randomUUID(),
        name,
        language: 'en',
        values,
      });
    await send('sale', {}).expect(409);
    await send('order_ready', { 1: 'Zainab' }).expect(400);
    await send('named', { first_name: 'Two\nlines' }).expect(400);
    expect(graph.sent).toEqual([]);
    await send('named', { first_name: 'Zainab' }).expect(201);
    expect(JSON.stringify(graph.sent[0]?.template)).toContain('"parameter_name":"first_name"');
  });
});

async function withAgent() {
  const all = await setup();
  const { owner, base } = all;
  const created = await owner.post(`${base}/agents`, { type: 'sales', name: 'Zara' }).expect(201);
  const agent = `${base}/agents/${(created.body.data as AgentDto).id}`;
  await owner.patch(agent, { channels: ['whatsapp'] }).expect(200);
  ai.script = [says('Hello')];
  await owner.post(`${agent}/chat`, { messages: [{ role: 'user', text: 'Hi' }] }).expect(200);
  await owner.post(`${agent}/activate`).expect(200);
  ai.requests = [];
  return all;
}

describe('agents on WhatsApp', () => {
  it('answer, know that they cannot see files, and hand over', async () => {
    const { deliver, conversation, status, externalId, messages } = await withAgent();
    ai.script = [says('I cannot see pictures. What is on it?')];
    await deliver(incoming({ type: 'image', image: { id: '555' } }));
    expect(ai.requests[0]?.history).toEqual([{ role: 'user', text: '[Image]' }]);
    expect(ai.requests[0]?.system).toContain('cannot see or hear');
    expect(graph.sent.map((m) => m.text?.body)).toEqual(['I cannot see pictures. What is on it?']);
    await deliver(status(await externalId(), 'read'));
    expect((await messages()).at(-1)).toMatchObject({ byAgent: true, status: 'read' });
    expect((await conversation()).ai).toBe('active');
  });

  it('leave messages alone that Meta delivered hours late', async () => {
    const { deliver, conversation } = await withAgent();
    const timestamp = String(Math.floor(Date.now() / 1000) - 7 * 3600);
    await deliver(textMessage('Hello?', { timestamp }));
    expect(ai.requests).toEqual([]);
    const { unreadCount, replyUntil } = await conversation();
    expect(unreadCount).toBe(1);
    const hoursLeft = (new Date(replyUntil ?? '').getTime() - Date.now()) / 3_600_000;
    expect(hoursLeft).toBeGreaterThan(16.9);
    expect(hoursLeft).toBeLessThan(17.1);
  });
});

describe('an order approved too late', () => {
  it('is left to a person, because the agent may not write any more', async () => {
    const { owner, id, base, deliver, conversation } = await withAgent();
    const variantId = (await createProduct(owner, id)).variants[0]?.id;
    const order = {
      items: [{ variantId, quantity: 1 }],
      deliveryAddress: '1 Zoo Road',
      customerConfirmed: true,
    };
    ai.script = [calls(['createOrder', order]), says('One moment')];
    await deliver(textMessage('Yes, please'));
    const actions = await owner.get(`${base}/agent-actions?status=pending`).expect(200);
    const [action] = (actions.body.data.items ?? actions.body.data) as { id: string }[];
    expect((await conversation()).handoffReason).toBeNull();
    await waited(id, 25);
    ai.requests = [];
    const before = graph.requests.length;
    await owner.post(`${base}/agent-actions/${action?.id}/approve`).expect(200);
    await background.drain();
    expect(ai.requests).toEqual([]);
    expect(graph.requests).toHaveLength(before);
    expect((await conversation()).handoffReason).toMatch(/templates/);
  });
});

describe('encryption', () => {
  it('opens a value only with the same key, in the same place and unchanged', () => {
    const box = new SecretBox(randomBytes(32).toString('base64'));
    const sealed = box.seal('secret', 'a');
    expect(box.open(sealed, 'a')).toBe('secret');
    expect(box.seal('secret', 'a')).not.toBe(sealed);
    expect(() => box.open(sealed, 'b')).toThrow();
    expect(() => new SecretBox(randomBytes(32).toString('base64')).open(sealed, 'a')).toThrow();
    const parts = sealed.split('.');
    const last = parts.at(-1) ?? '';
    parts[3] = (last.startsWith('A') ? 'B' : 'A') + last.slice(1);
    expect(() => box.open(parts.join('.'), 'a')).toThrow();
    expect(() => new SecretBox('short')).toThrow();
  });
});
