/** The real API with a throwaway database. Sent emails can be read at :4101/<address>. */
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import type { AiProvider } from '../src/ai/provider.js';
import { KEEP_ALIVE_MS, createApp } from '../src/app.js';
import { createChannels } from '../src/channels/channel.js';
import { loadEnv } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { connectDatabase } from '../src/database/connection.js';
import { BackgroundTasks } from '../src/services/background-tasks.js';
import { RateLimitModel } from '../src/middleware/rate-limit.js';
import { SocketRealtime } from '../src/services/realtime.js';
import { GraphApi } from '../src/modules/whatsapp/graph-api.js';
import { WhatsAppAdapter } from '../src/modules/whatsapp/whatsapp.js';
import { SecretBox } from '../src/utils/secret-box.js';
import { fakeEmbedder } from './fake-embedder.js';
import { flutterwave } from '../src/modules/payments/flutterwave.js';
import { paystack } from '../src/modules/payments/paystack.js';
import type { AppContext } from '../src/context.js';
import { ensurePlans } from '../src/modules/billing/plans.js';
import { PlatformSettingsModel } from '../src/modules/platform/settings.model.js';
import { UserModel } from '../src/modules/users/user.model.js';
import { sweepAutomations } from '../src/modules/automations/engine.js';
import { FakeGraph } from './fake-graph.js';
import { FakePay, PAYSTACK_KEY } from './fake-pay.js';

const replSet = await MongoMemoryReplSet.create({
  replSet: { count: 1, storageEngine: 'wiredTiger' },
});
const env = loadEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'error',
  PORT: '4100',
  MONGODB_URI: replSet.getUri('e2e'),
  SESSION_SECRET: 'e2e-only-secret-that-is-long-enough',
  WEB_ORIGIN: 'http://localhost:3100',
  // Every test shares one IP address.
  API_RATE_LIMIT_PER_MINUTE: '10000',
  AI_REPLY_DELAY_MS: '100',
});
const logger = createLogger(env);
const outbox = new Map<string, string>();
await connectDatabase(env);
// With plans and limits, as in production. Every business starts with a free trial.
await ensurePlans();
await PlatformSettingsModel.create({ charging: true, chargingSince: new Date() });

/** Follows a fixed plan instead of asking a model: search, order after a "yes", and answer. */
const ai: AiProvider = {
  async generate({ history, turns }) {
    const text = history.at(-1)?.text ?? '';
    const found = turns[0]?.results[0]?.output as
      | { products: { name: string; variants: { variantId: string; price: string }[] }[] }
      | undefined;
    const product = found?.products[0];
    const variant = product?.variants[0];
    const respond = (message: string) => ({
      name: 'respond',
      input: { message, language: 'en', intent: 'purchase' },
    });
    let call: { name: string; input: object };
    if (text.startsWith('(Automatic notice')) call = respond('Your order is confirmed.');
    else if (!found) call = { name: 'searchProducts', input: { query: null } };
    else if (!product || !variant) call = respond('Sorry, we have no products.');
    else if (!/yes/i.test(text)) call = respond(`${product.name} costs ${variant.price}.`);
    else if (turns.length === 1) {
      const items = [{ variantId: variant.variantId, quantity: 2 }];
      const input = { items, deliveryAddress: '1 Zoo Road', customerConfirmed: true };
      call = { name: 'createOrder', input };
    } else call = respond('Thank you. The team will confirm your order.');
    return {
      text: '',
      toolCalls: [{ id: `call-${turns.length}`, ...call }],
      stop: 'complete',
      usage: { input: 1000, cachedInput: 0, output: 100 },
      raw: null,
    };
  },
};

/** Tests run at the same time, so each has its own number at "Meta". Its token names it. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const graphs = new Map<string, FakeGraph>();
const graphFetch = ((input: string, init?: RequestInit) => {
  const token = new Headers(init?.headers).get('authorization')?.slice(7) ?? '';
  const number = /^EAA-e2e-token-for-(\d+)$/.exec(token)?.[1] ?? '';
  let graph = graphs.get(number);
  if (!graph) {
    graph = new FakeGraph(`EAA-e2e-token-for-${number}`, number);
    graph.numberStatus = 'PENDING';
    graph.media = PIXEL;
    graphs.set(number, graph);
  }
  return graph.fetch(input, init);
}) as typeof fetch;
const pay = new FakePay();
const whatsapp = {
  graph: new GraphApi(graphFetch),
  secrets: new SecretBox(randomBytes(32).toString('base64')),
};

const realtime = new SocketRealtime(env, logger);
const ctx = {
  env,
  channels: { ...createChannels(env), whatsapp: new WhatsAppAdapter(whatsapp, logger) },
  ai: { gemini: ai },
  embedder: fakeEmbedder(),
  whatsapp,
  payments: {
    providers: { paystack: paystack(pay.fetch), flutterwave: flutterwave(pay.fetch) },
    secrets: whatsapp.secrets,
  },
  billing: {
    api: paystack(pay.fetch),
    secretKey: PAYSTACK_KEY,
    webhookSecret: null,
    mode: 'test',
  },
  accountSecrets: whatsapp.secrets,
  realtime,
  logger,
  background: new BackgroundTasks(logger),
  mailer: {
    send: async ({ to, text }) => {
      outbox.set(to, text);
      // All tests share one IP address, and together exceed its limits. `auth.test.ts` tests those.
      await RateLimitModel.deleteMany({ _id: /^(email|token)-ip:/ });
    },
  },
} satisfies AppContext;
const server = createApp(ctx).listen(env.PORT);
setInterval(() => ctx.background.run('sweep automations', () => sweepAutomations(ctx)), 1_000);
server.keepAliveTimeout = KEEP_ALIVE_MS;
realtime.attach(server);

createServer((req, res) => {
  // Plays the customer on the payment page of the provider.
  const paid = /^\/paid\/([\w-]+)$/.exec(req.url ?? '')?.[1];
  if (paid) {
    const at = pay.transactions.findIndex((t) => t.reference === paid);
    if (at >= 0) pay.pay({}, at);
    res.writeHead(at >= 0 ? 200 : 404).end();
    return;
  }
  // What `npm run platform:access` does on a server.
  const staff = /^\/staff\/(.+)$/.exec(req.url ?? '')?.[1];
  if (staff) {
    const email = decodeURIComponent(staff);
    void UserModel.updateOne({ email }, { platformRole: 'admin' }).then(() =>
      res.writeHead(200).end(),
    );
    return;
  }
  const text = outbox.get(decodeURIComponent(req.url?.slice(1) ?? ''));
  res.writeHead(text ? 200 : 404).end(text);
}).listen(4101);
