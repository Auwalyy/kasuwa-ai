import { createEmbedder } from './ai/embedder.js';
import { createAiProviders } from './ai/providers.js';
import { KEEP_ALIVE_MS, createApp } from './app.js';
import { createChannels } from './channels/channel.js';
import { loadEnv } from './config/env.js';
import { createLogger } from './config/logger.js';
import type { AppContext } from './context.js';
import { connectDatabase, disconnectDatabase } from './database/connection.js';
import { upgradeData } from './database/upgrade.js';
import { createBillingAccount } from './modules/billing/account.js';
import { sweepInvoices } from './modules/billing/billing.service.js';
import { ensurePlans } from './modules/billing/plans.js';
import { sweepReminders } from './modules/billing/reminders.js';
import { sweepConversations } from './modules/agents/conversation-runner.js';
import { sweepAutomations } from './modules/automations/engine.js';
import { sweepFollowUps } from './modules/follow-ups/follow-up.service.js';
import { sweepKnowledge } from './modules/knowledge/processing.js';
import { sweepPayments } from './modules/payments/confirm.js';
import { createPayments } from './modules/payments/payments.js';
import { sweepPrivacy } from './modules/privacy/deletion.js';
import { WhatsAppAdapter, createWhatsApp } from './modules/whatsapp/whatsapp.js';
import { BackgroundTasks } from './services/background-tasks.js';
import { createMailer } from './services/mailer.js';
import { SecretBox } from './utils/secret-box.js';
import { SocketRealtime } from './services/realtime.js';

// Cloud Run sends SIGKILL 10 seconds after SIGTERM.
const SHUTDOWN_TIMEOUT_MS = 9_000;
const SWEEP_INTERVAL_MS = 15_000;
const REMINDER_INTERVAL_MS = 3_600_000;

const env = loadEnv();
const logger = createLogger(env);
const background = new BackgroundTasks(logger);

await connectDatabase(env);
// In production, this belongs to the release step.
if (env.NODE_ENV !== 'production') {
  await upgradeData(logger);
  await ensurePlans();
}
const realtime = new SocketRealtime(env, logger);
const whatsapp = createWhatsApp(env);
const ctx: AppContext = {
  env,
  logger,
  background,
  mailer: createMailer(env, logger),
  channels: createChannels(env, whatsapp && new WhatsAppAdapter(whatsapp, logger)),
  whatsapp,
  payments: createPayments(env),
  billing: createBillingAccount(env),
  ai: createAiProviders(env),
  embedder: createEmbedder(env),
  accountSecrets: env.ENCRYPTION_KEY ? new SecretBox(env.ENCRYPTION_KEY) : null,
  realtime,
};
const app = createApp(ctx);
const server = app.listen(env.PORT, (err?: Error) => {
  if (err) {
    logger.fatal({ err }, 'Could not start the API');
    process.exit(1);
  }
  logger.info({ port: env.PORT }, 'API listening');
});

server.keepAliveTimeout = KEEP_ALIVE_MS;
realtime.attach(server);

// Picks up work that a restart or an outage of the AI provider left behind.
const sweep = setInterval(() => {
  background.run('sweep conversations', () => sweepConversations(ctx));
  background.run('sweep knowledge', () => sweepKnowledge(ctx));
  background.run('sweep payments', () => sweepPayments(ctx));
  background.run('sweep follow-ups', () => sweepFollowUps(ctx));
  background.run('sweep automations', () => sweepAutomations(ctx));
  background.run('sweep invoices', () => sweepInvoices(ctx));
}, SWEEP_INTERVAL_MS);
const remind = () => {
  background.run('sweep reminders', () => sweepReminders(ctx));
  background.run('sweep privacy', () => sweepPrivacy(ctx));
};
const reminders = setInterval(remind, REMINDER_INTERVAL_MS);
remind();

let stopping = false;
async function shutdown(reason: string, exitCode: number) {
  if (stopping) return;
  stopping = true;
  logger.info({ reason }, 'Shutting down');
  setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
  clearInterval(sweep);
  clearInterval(reminders);
  // Also stops the HTTP server. Open sockets would otherwise keep it running.
  await realtime.close();
  await background.drain();
  await disconnectDatabase();
  process.exit(exitCode);
}

process.on('SIGTERM', () => void shutdown('SIGTERM', 0));
process.on('SIGINT', () => void shutdown('SIGINT', 0));
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  void shutdown('uncaughtException', 1);
});
process.on('unhandledRejection', (err) => {
  logger.fatal({ err }, 'Unhandled rejection');
  void shutdown('unhandledRejection', 1);
});
