import type { BusinessRole, CustomerDto, ProductDto, SessionStateDto } from '@kasuwa/shared-types';
import { randomBytes, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import supertest from 'supertest';
import { afterAll, beforeAll, beforeEach, inject } from 'vitest';
import type { AiProvider, GenerateRequest, GenerateResult } from '../src/ai/provider.js';
import { createApp } from '../src/app.js';
import type { OutgoingMessage } from '../src/channels/channel.js';
import { loadEnv } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import type { AppContext } from '../src/context.js';
import { connectDatabase, disconnectDatabase } from '../src/database/connection.js';
import { BackgroundTasks } from '../src/services/background-tasks.js';
import type { EmailMessage, Mailer } from '../src/services/mailer.js';
import { SecretBox } from '../src/utils/secret-box.js';
import { fakeEmbedder } from './fake-embedder.js';

export const WEB_ORIGIN = 'http://localhost:3000';
export const PASSWORD = 'correct horse battery';

class FakeMailer implements Mailer {
  sent: EmailMessage[] = [];
  failing = false;
  async send(message: EmailMessage) {
    if (this.failing) throw new Error('SMTP unavailable');
    this.sent.push(message);
  }
}

const uri = new URL(inject('mongoUri'));
uri.pathname = `/test_${randomUUID().slice(0, 8)}`;

export const env = loadEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  MONGODB_URI: uri.toString(),
  SESSION_SECRET: 'test-only-secret-that-is-long-enough',
  WEB_ORIGIN,
  API_RATE_LIMIT_PER_MINUTE: '100000',
  AI_REPLY_DELAY_MS: '0',
});
const logger = createLogger(env);
export const mailer = new FakeMailer();
export const background = new BackgroundTasks(logger);
/** Stands in for a provider. `failure` makes the next messages fail. */
export const channel = {
  sent: [] as { to: string; text: string }[],
  failure: null as Error | null,
  async send({ to, text }: OutgoingMessage) {
    if (channel.failure) throw channel.failure;
    channel.sent.push({ to, text });
    return { externalId: randomUUID() };
  },
};
type Step = (
  request: GenerateRequest,
) => Partial<GenerateResult> | Promise<Partial<GenerateResult>>;
/** Stands in for a model. Each request takes the next step of the script. */
export const ai: AiProvider & { script: Step[]; requests: GenerateRequest[] } = {
  script: [],
  requests: [],
  async generate(request: GenerateRequest) {
    // Copied, because the engine keeps adding to the same list.
    ai.requests.push({ ...request, turns: [...request.turns] });
    const step = ai.script.shift();
    if (!step) throw new Error('The script has no step for this request');
    const usage = { input: 1000, cachedInput: 0, output: 100 };
    return {
      text: '',
      toolCalls: [],
      stop: 'complete' as const,
      usage,
      raw: {},
      ...(await step(request)),
    };
  },
};
export const calls =
  (...list: [name: string, input: object][]): Step =>
  () => ({ toolCalls: list.map(([name, input]) => ({ id: randomUUID(), name, input })) });
export const says = (message: string, language = 'en'): Step =>
  calls(['respond', { message, language, intent: 'other' }]);

export const embedder = fakeEmbedder();
export const changes: string[] = [];
export const ctx: AppContext = {
  env,
  logger,
  mailer,
  background,
  channels: { whatsapp: channel, simulator: channel },
  ai: { gemini: ai },
  embedder,
  whatsapp: null,
  payments: null,
  billing: null,
  accountSecrets: new SecretBox(randomBytes(32).toString('base64')),
  realtime: { conversationChanged: (_business, id) => void changes.push(id.toString()) },
};
export const app = createApp(ctx);
export const api = supertest(app);

beforeAll(async () => {
  await connectDatabase(env);
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
});
beforeEach(async () => {
  await background.drain();
  mailer.sent = [];
  mailer.failing = false;
  channel.sent = [];
  channel.failure = null;
  ai.script = [];
  ai.requests = [];
  embedder.requests = [];
  embedder.failure = null;
  changes.length = 0;
  const collections = Object.values(mongoose.connection.collections);
  await Promise.all(collections.map((c) => c.deleteMany({})));
});
afterAll(async () => {
  await background.drain();
  await mongoose.connection.dropDatabase();
  await disconnectDatabase();
});

export async function lastEmail(to: string): Promise<EmailMessage> {
  await background.drain();
  const message = mailer.sent.filter((m) => m.to === to).at(-1);
  if (!message) throw new Error(`No email sent to ${to}`);
  return message;
}

export async function emailedToken(to: string): Promise<string> {
  const token = /#token=([\w-]+)/.exec((await lastEmail(to)).text)?.[1];
  if (!token) throw new Error('Email contains no token');
  return token;
}

type Method = 'get' | 'post' | 'patch' | 'delete';

/** A signed-in browser: sends its session cookie, CSRF token and Origin. */
export class Client {
  constructor(
    readonly email: string,
    public cookie: string,
    public state: SessionStateDto,
  ) {}

  request(method: Method, path: string, body?: object) {
    const req = api[method](`/api/v1${path}`)
      .set('Cookie', this.cookie)
      .set('Origin', WEB_ORIGIN)
      .set('X-CSRF-Token', this.state.csrfToken);
    return body ? req.send(body) : req;
  }
  get = (path: string) => this.request('get', path);
  post = (path: string, body?: object) => this.request('post', path, body);
  patch = (path: string, body?: object) => this.request('patch', path, body);
  delete = (path: string) => this.request('delete', path);
}

export function sessionCookie(res: supertest.Response): string {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = header?.find((c) => c.startsWith('kasuwa_session='))?.split(';')[0];
  if (!cookie) throw new Error('No session cookie was set');
  return cookie;
}

const clientFrom = (email: string, res: supertest.Response) =>
  new Client(email, sessionCookie(res), res.body.data as SessionStateDto);

export async function signUp(email: string, name = 'Test User'): Promise<Client> {
  await api.post('/api/v1/auth/register').send({ name, email, password: PASSWORD }).expect(202);
  const token = await emailedToken(email);
  const res = await api
    .post('/api/v1/auth/verify-email')
    .send({ token, password: PASSWORD })
    .expect(200);
  return clientFrom(email, res);
}

export async function signIn(email: string, password = PASSWORD): Promise<Client> {
  return clientFrom(
    email,
    await api.post('/api/v1/auth/login').send({ email, password }).expect(200),
  );
}

export const businessInput = { name: 'Kano Textiles', industry: 'fashion', country: 'NG' };

export async function createBusiness(owner: Client, name = businessInput.name): Promise<string> {
  const res = await owner.post('/businesses', { ...businessInput, name }).expect(201);
  return res.body.data.business.id as string;
}

export const productInput = {
  name: 'Ankara dress',
  category: 'Dresses',
  variants: [{ name: 'Default', sku: 'ANK-1', price: 1_500_000, quantity: 10 }],
};

export async function createProduct(client: Client, businessId: string, overrides: object = {}) {
  const res = await client
    .post(`/businesses/${businessId}/products`, { ...productInput, ...overrides })
    .expect(201);
  return res.body.data as ProductDto;
}

export async function createCustomer(client: Client, businessId: string, input: object = {}) {
  const res = await client
    .post(`/businesses/${businessId}/customers`, { name: 'Zainab', phone: '08031234567', ...input })
    .expect(201);
  return res.body.data as CustomerDto;
}

/** Goes through the real invitation flow. Returns the new member and their membership ID. */
export async function addMember(
  owner: Client,
  businessId: string,
  email: string,
  role: BusinessRole,
): Promise<{ client: Client; memberId: string }> {
  const client = await signUp(email);
  await owner.post(`/businesses/${businessId}/invitations`, { email, role }).expect(201);
  await client.post('/invitations/accept', { token: await emailedToken(email) }).expect(200);
  const members = await owner.get(`/businesses/${businessId}/members`).expect(200);
  const member = (members.body.data as { id: string; email: string }[]).find(
    (m) => m.email === email,
  );
  if (!member) throw new Error('Member was not added');
  return { client, memberId: member.id };
}
