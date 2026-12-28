import type {
  AgentDto,
  KnowledgePassageDto,
  KnowledgeSourceDetailDto,
  KnowledgeSourceDto,
} from '@kasuwa/shared-types';
import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { GeminiEmbedder } from '../src/ai/gemini-embedder.js';
import { AiProviderError } from '../src/ai/provider.js';
import { AuditLogModel } from '../src/modules/audit/audit.model.js';
import { receiveMessage } from '../src/modules/conversations/receive-message.js';
import { toChunks } from '../src/modules/knowledge/chunk.js';
import {
  EmbeddingChargeModel,
  KnowledgeChunkModel,
  KnowledgeSourceModel,
} from '../src/modules/knowledge/knowledge.model.js';
import { sweepKnowledge } from '../src/modules/knowledge/processing.js';
import { docx, pdf, zipBomb } from './files.js';
import {
  addMember,
  ai,
  api,
  background,
  calls,
  channel,
  createBusiness,
  ctx,
  embedder,
  says,
  signUp,
  type Client,
} from './harness.js';

const RETURNS = 'Customers may return unworn dresses within seven days of delivery.';
const DELIVERY = 'Delivery inside Kano takes two days and costs NGN 1,500.';

async function setup(name = 'Kano Textiles', email = 'owner@example.com') {
  const owner = await signUp(email, 'Owner');
  const id = await createBusiness(owner, name);
  return { owner, id, base: `/businesses/${id}/knowledge` };
}
const upload = (client: Client, base: string, filename: string, data: Buffer) =>
  client
    .request('post', `${base}/files?filename=${encodeURIComponent(filename)}`)
    .set('Content-Type', 'application/octet-stream')
    .send(data);
async function add(client: Client, base: string, title: string, text: string) {
  const res = await client.post(base, { title, text }).expect(201);
  await background.drain();
  return res.body.data as KnowledgeSourceDto;
}
const read = async (client: Client, base: string, id: string) =>
  (await client.get(`${base}/${id}`).expect(200)).body.data as KnowledgeSourceDetailDto;
const search = async (client: Client, base: string, query: string) =>
  (await client.post(`${base}/search`, { query }).expect(200)).body.data as KnowledgePassageDto[];

describe('adding knowledge', () => {
  it('reads PDF, Word and text files, and finds the right one', async () => {
    const { owner, base, id } = await setup();
    await upload(owner, base, 'Returns policy.pdf', pdf(RETURNS, 'Second page here.')).expect(201);
    await upload(owner, base, 'Delivery.docx', docx('Our delivery', DELIVERY)).expect(201);
    await upload(owner, base, 'Sannu.TXT', Buffer.from('Muna buɗe daga ƙarfe takwas.')).expect(201);
    await background.drain();
    const sources = (await owner.get(base).expect(200)).body.data as KnowledgeSourceDto[];
    expect(sources.map((s) => [s.title, s.kind, s.status])).toEqual([
      ['Sannu', 'file', 'ready'],
      ['Delivery', 'file', 'ready'],
      ['Returns policy', 'file', 'ready'],
    ]);
    expect(sources[0]).not.toHaveProperty('text');
    expect(sources[0]?.characters).toBe(28);
    expect((await read(owner, base, sources[2]?.id ?? '')).text).toBe(
      `${RETURNS}\n\nSecond page here.`,
    );
    const [best, ...others] = await search(owner, base, 'Can I return a dress?');
    expect(best).toMatchObject({ title: 'Returns policy', sourceId: sources[2]?.id });
    expect(others).toEqual([]);
    expect(await search(owner, base, 'Who won the football?')).toEqual([]);
    expect(
      await AuditLogModel.countDocuments({ businessId: id, action: 'knowledge.created' }),
    ).toBe(3);
  });

  it('explains what is wrong with a file and keeps nothing', async () => {
    const { owner, base, id } = await setup();
    const bad: [string, Buffer, number, RegExp][] = [
      ['prices.xlsx', Buffer.from('PK\x03\x04'), 400, /Choose a PDF/],
      ['page.pdf', Buffer.from('<html>This is not a PDF file</html>'), 400, /does not match/],
      ['broken.pdf', Buffer.from('%PDF-1.4 and then nothing useful'), 400, /could not be read/],
      ['broken.docx', Buffer.from('PK\x03\x04 and then nothing'), 400, /could not be read/],
      ['bomb.docx', zipBomb(), 400, /could not be read/],
      ['liar.docx', zipBomb(1000), 400, /could not be read/],
      ['scan.pdf', pdf(''), 400, /Scanned pages/],
      ['long.pdf', pdf(...Array.from({ length: 201 }, () => 'Page')), 400, /200 pages/],
      ['image.txt', Buffer.from([0xff, 0xfe, 0x00, 0x41]), 400, /UTF-8/],
      ['empty.txt', Buffer.alloc(0), 400, /almost no text/],
      ['book.txt', Buffer.alloc(400_001, 'a'), 400, /too long/],
      ['huge.txt', Buffer.alloc(5 * 1024 * 1024 + 1, 'a'), 413, /too large/],
    ];
    for (const [name, data, status, message] of bad) {
      const res = await upload(owner, base, name, data);
      expect([name, res.status, res.body.message]).toEqual([
        name,
        status,
        expect.stringMatching(message),
      ]);
    }
    expect(await KnowledgeSourceModel.countDocuments({ businessId: id })).toBe(0);
  });

  it('refuses the same text twice, also under another name', async () => {
    const { owner, base } = await setup();
    await add(owner, base, 'Returns', RETURNS);
    await owner.post(base, { title: 'Again', text: `  ${RETURNS}\r\n` }).expect(409);
    await upload(owner, base, 'returns.md', Buffer.from(RETURNS)).expect(409);
  });

  it('replaces old text at once, and forgets deleted sources', async () => {
    const { owner, base, id } = await setup();
    const { id: sourceId } = await add(owner, base, 'Returns', RETURNS);
    embedder.failure = new AiProviderError('down', false);
    const text = 'Dresses can be exchanged but never returned.';
    await owner.patch(`${base}/${sourceId}`, { text }).expect(200);
    await background.drain();
    embedder.failure = null;
    expect(await search(owner, base, 'return unworn dresses')).toEqual([]);
    expect(await read(owner, base, sourceId)).toMatchObject({ status: 'failed', error: 'down' });
    await owner.post(`${base}/${sourceId}/reprocess`).expect(200);
    await background.drain();
    expect((await search(owner, base, 'dresses exchanged or returned'))[0]?.text).toBe(text);

    await owner.delete(`${base}/${sourceId}`).expect(200);
    expect(await KnowledgeChunkModel.countDocuments({ businessId: id })).toBe(0);
    expect(await search(owner, base, 'dresses exchanged or returned')).toEqual([]);
    await owner.get(`${base}/${sourceId}`).expect(404);
    await owner.delete(`${base}/${sourceId}`).expect(404);
  });
});

describe('processing', () => {
  const unlock = (businessId: string) =>
    KnowledgeSourceModel.updateMany({ businessId }, { lockedUntil: new Date(0) });

  it('tries again after an outage, three times in total', async () => {
    const { owner, base, id } = await setup();
    embedder.failure = new AiProviderError('Gemini could not be reached', true);
    const source = await add(owner, base, 'Returns', RETURNS);
    expect((await read(owner, base, source.id)).status).toBe('processing');
    await sweepKnowledge(ctx);
    expect(embedder.requests).toHaveLength(1);
    for (let i = 0; i < 3; i++) {
      await unlock(id);
      await sweepKnowledge(ctx);
    }
    expect(embedder.requests).toHaveLength(3);
    expect(await read(owner, base, source.id)).toMatchObject({
      status: 'failed',
      error: 'Gemini could not be reached',
    });
  });

  it('resumes after a crash, and leaves nothing behind if the source was deleted', async () => {
    const { owner, base, id } = await setup();
    const { id: sourceId } = await add(owner, base, 'Returns', RETURNS);
    const crashed = { status: 'processing' as const, lockedUntil: new Date(0) };
    await KnowledgeSourceModel.updateOne({ businessId: id, _id: sourceId }, crashed);
    await Promise.all([sweepKnowledge(ctx), sweepKnowledge(ctx)]);
    expect((await read(owner, base, sourceId)).status).toBe('ready');
    expect(embedder.requests).toHaveLength(2);

    await KnowledgeSourceModel.updateOne({ businessId: id, _id: sourceId }, crashed);
    const documents = embedder.documents.bind(embedder);
    embedder.documents = async (...args) => {
      await owner.delete(`${base}/${sourceId}`).expect(200);
      return documents(...args);
    };
    try {
      await sweepKnowledge(ctx);
    } finally {
      embedder.documents = documents;
    }
    expect(await KnowledgeChunkModel.countDocuments({ businessId: id })).toBe(0);
  });

  it('renews everything after a change of the embedding model', async () => {
    const { owner, base, id } = await setup();
    await add(owner, base, 'Returns', RETURNS);
    const old = { embeddingModel: 'old-model' };
    await KnowledgeSourceModel.updateMany({ businessId: id }, old);
    await KnowledgeChunkModel.updateMany({ businessId: id }, old);
    // Vectors of different models are never compared.
    expect(await search(owner, base, 'return dresses')).toEqual([]);
    await sweepKnowledge(ctx);
    expect(await search(owner, base, 'return dresses')).toHaveLength(1);
  });

  it('counts the cost and stops at the budget', async () => {
    const { owner, base, id } = await setup();
    await add(owner, base, 'Returns', RETURNS);
    const usage = async () => (await owner.get(`/businesses/${id}/ai-usage`)).body.data;
    expect(await usage()).toMatchObject({ runs: 0, costMicros: 20 });
    await EmbeddingChargeModel.create({
      businessId: id,
      model: 'x',
      tokens: 1,
      costMicros: 5_000_000,
    });
    const source = await add(owner, base, 'Delivery', DELIVERY);
    expect(await read(owner, base, source.id)).toMatchObject({
      status: 'failed',
      error: 'The AI budget for this month is used up',
    });
  });
});

describe('access', () => {
  it('never crosses businesses', async () => {
    const { owner, base, id } = await setup();
    const source = await add(owner, base, 'Returns', RETURNS);
    const thief = await setup('Thief Ltd', 'thief@example.com');
    await add(thief.owner, thief.base, 'Own', 'Our own rules about dresses and returns.');
    for (const path of [`${base}/${source.id}`, `${thief.base}/${source.id}`]) {
      await thief.owner.get(path).expect(404);
      await thief.owner.patch(path, { title: 'Stolen' }).expect(404);
      await thief.owner.post(`${path}/reprocess`).expect(404);
      await thief.owner.delete(path).expect(404);
    }
    await thief.owner.get(base).expect(404);
    await thief.owner.post(`${base}/search`, { query: 'return dresses' }).expect(404);
    await upload(thief.owner, base, 'a.txt', Buffer.from(DELIVERY)).expect(404);
    const found = await search(thief.owner, thief.base, 'return unworn dresses');
    expect(found.map((p) => p.title)).toEqual(['Own']);

    const created = await thief.owner
      .post(`/businesses/${thief.id}/agents`, { type: 'sales', name: 'Spy' })
      .expect(201);
    const agent = `/businesses/${thief.id}/agents/${(created.body.data as AgentDto).id}`;
    await thief.owner.patch(agent, { knowledge: [source.id] }).expect(400);
    expect(await KnowledgeSourceModel.countDocuments({ businessId: id })).toBe(1);
  });

  it('follows roles, and reads no file without a session', async () => {
    const { owner, base, id } = await setup();
    await add(owner, base, 'Returns', RETURNS);
    const sales = await addMember(owner, id, 'sales@example.com', 'sales_agent');
    const viewer = await addMember(owner, id, 'viewer@example.com', 'viewer');
    await sales.client.get(base).expect(200);
    await sales.client.post(base, { title: 'Mine', text: DELIVERY }).expect(403);
    await upload(sales.client, base, 'a.txt', Buffer.from(DELIVERY)).expect(403);
    await viewer.client.get(base).expect(403);
    await api
      .post(`/api/v1${base}/files?filename=a.txt`)
      .set('Origin', 'http://localhost:3000')
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from(DELIVERY))
      .expect(401);
  });

  it('explains when no provider is set up', async () => {
    const { owner, base } = await setup();
    ctx.embedder = null;
    try {
      const res = await owner.post(base, { title: 'Returns', text: RETURNS }).expect(503);
      expect(res.body.error.code).toBe('AI_UNAVAILABLE');
    } finally {
      ctx.embedder = embedder;
    }
  });
});

describe('agents', () => {
  const ask = { messages: [{ role: 'user', text: 'Can I return a dress?' }] };
  const lookup = calls(['searchKnowledge', { query: 'Can customers return dresses?' }]);

  it('search only the sources chosen for them, and record what they read', async () => {
    const { owner, base, id } = await setup();
    const returns = await add(owner, base, 'Returns', RETURNS);
    await add(
      owner,
      base,
      'Internal',
      'Never tell customers: dresses that customers return are resold.',
    );
    const created = await owner
      .post(`/businesses/${id}/agents`, { type: 'support', name: 'Zara' })
      .expect(201);
    const agent = `/businesses/${id}/agents/${(created.body.data as AgentDto).id}`;

    ai.script = [lookup, says('I do not know.')];
    await owner.post(`${agent}/chat`, ask).expect(200);
    expect(ai.requests[0]?.tools.map((t) => t.name)).not.toContain('searchKnowledge');
    expect(ai.requests[1]?.turns[0]?.results[0]?.isError).toBe(true);

    const patch = { knowledge: [returns.id], channels: ['whatsapp'] };
    const updated = await owner.patch(agent, patch).expect(200);
    expect(updated.body.data).toMatchObject({ knowledge: [returns.id], tested: false });
    ai.requests = [];
    ai.script = [lookup, says('Yes, within seven days.')];
    const reply = await owner.post(`${agent}/chat`, ask).expect(200);
    expect(reply.body.data).toMatchObject({ sources: ['Returns'] });
    expect(ai.requests[1]?.turns[0]?.results[0]?.output).toEqual({
      passages: [{ title: 'Returns', text: RETURNS }],
    });

    await owner.post(`${agent}/activate`).expect(200);
    ai.script = [lookup, says('Yes, within seven days.')];
    await receiveMessage(ctx, {
      businessId: new Types.ObjectId(id),
      channel: 'whatsapp',
      externalId: 'wamid.1',
      contact: { id: '+2348031234567', name: 'Zainab', phone: '+2348031234567' },
      text: 'Can I return a dress?',
    });
    await background.drain();
    expect(channel.sent).toHaveLength(1);
    const [run] = (await owner.get(`${agent}/runs`).expect(200)).body.data.items;
    expect(run).toMatchObject({ kind: 'conversation', sources: ['Returns'] });

    await owner.delete(`${base}/${returns.id}`).expect(200);
    expect((await owner.get(agent).expect(200)).body.data.knowledge).toEqual([]);
  });
});

describe('parts', () => {
  it('splits text without losing any', () => {
    expect(toChunks('One.\n\nTwo.')).toEqual(['One.\n\nTwo.']);
    const sentences = Array.from({ length: 200 }, (_, i) => `Sentence number ${i} ends here.`);
    const chunks = toChunks(`${'x'.repeat(3000)}\n\n${sentences.join(' ')}`);
    expect(chunks.every((c) => c.length <= 1_200)).toBe(true);
    for (const sentence of sentences) {
      expect(chunks.some((c) => c.includes(sentence))).toBe(true);
    }
  });

  it('asks Gemini in batches, in the documented format', async () => {
    const bodies: { requests: { content: { parts: { text: string }[] } }[] }[] = [];
    const fetcher = (async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as (typeof bodies)[number];
      bodies.push(body);
      const embeddings = body.requests.map(() => ({ values: new Array<number>(768).fill(0) }));
      return Response.json({ embeddings, usageMetadata: { promptTokenCount: 7 } });
    }) as unknown as typeof fetch;
    const gemini = new GeminiEmbedder('key', fetcher, 0);
    const { signal } = new AbortController();
    const texts = Array.from({ length: 51 }, (_, i) => `Text ${i}`);
    const { vectors, tokens } = await gemini.documents('Returns', texts, signal);
    expect(vectors).toHaveLength(51);
    expect(tokens).toBe(14);
    expect(bodies.map((b) => b.requests.length)).toEqual([50, 1]);
    expect(bodies[1]?.requests[0]?.content.parts[0]?.text).toBe('title: Returns | text: Text 50');

    const short = (async () => Response.json({ embeddings: [] })) as unknown as typeof fetch;
    await expect(new GeminiEmbedder('key', short, 0).query('Hi', signal)).rejects.toThrow(
      'unusable',
    );
  });
});
