import type { BusinessRole, SessionStateDto } from '@kasuwa/shared-types';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import supertest from 'supertest';
import { afterAll, beforeAll, beforeEach, inject } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { connectDatabase, disconnectDatabase } from '../src/database/connection.js';
import { BackgroundTasks } from '../src/services/background-tasks.js';
import type { EmailMessage, Mailer } from '../src/services/mailer.js';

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
});
const logger = createLogger(env);
export const mailer = new FakeMailer();
export const background = new BackgroundTasks(logger);
export const app = createApp({ env, logger, mailer, background });
export const api = supertest(app);

beforeAll(async () => {
  await connectDatabase(env);
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
});
beforeEach(async () => {
  await background.drain();
  mailer.sent = [];
  mailer.failing = false;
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
