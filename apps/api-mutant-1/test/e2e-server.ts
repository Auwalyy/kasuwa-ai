/** The real API with a throwaway database. Sent emails can be read at :4101/<address>. */
import { createServer } from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import type { AiProvider } from '../src/ai/provider.js';
import { createApp } from '../src/app.js';
import { createChannels } from '../src/channels/channel.js';
import { loadEnv } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { connectDatabase } from '../src/database/connection.js';
import { BackgroundTasks } from '../src/services/background-tasks.js';
import { SocketRealtime } from '../src/services/realtime.js';
import { fakeEmbedder } from './fake-embedder.js';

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

const realtime = new SocketRealtime(env, logger);
const server = createApp({
  env,
  channels: createChannels(env),
  ai: { gemini: ai },
  embedder: fakeEmbedder(),
  realtime,
  logger,
  background: new BackgroundTasks(logger),
  mailer: { send: async ({ to, text }) => void outbox.set(to, text) },
}).listen(env.PORT);
realtime.attach(server);

createServer((req, res) => {
  const text = outbox.get(decodeURIComponent(req.url?.slice(1) ?? ''));
  res.writeHead(text ? 200 : 404).end(text);
}).listen(4101);
