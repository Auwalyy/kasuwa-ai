/** The real API with a throwaway database. Sent emails can be read at :4101/<address>. */
import { createServer } from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { connectDatabase } from '../src/database/connection.js';
import { BackgroundTasks } from '../src/services/background-tasks.js';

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
});
const logger = createLogger(env);
const outbox = new Map<string, string>();
await connectDatabase(env);

createApp({
  env,
  logger,
  background: new BackgroundTasks(logger),
  mailer: { send: async ({ to, text }) => void outbox.set(to, text) },
}).listen(env.PORT);

createServer((req, res) => {
  const text = outbox.get(decodeURIComponent(req.url?.slice(1) ?? ''));
  res.writeHead(text ? 200 : 404).end(text);
}).listen(4101);
