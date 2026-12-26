import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createLogger } from './config/logger.js';
import { connectDatabase, disconnectDatabase } from './database/connection.js';
import { BackgroundTasks } from './services/background-tasks.js';
import { createMailer } from './services/mailer.js';

// Cloud Run sends SIGKILL 10 seconds after SIGTERM.
const SHUTDOWN_TIMEOUT_MS = 9_000;

const env = loadEnv();
const logger = createLogger(env);
const background = new BackgroundTasks(logger);

await connectDatabase(env);
const app = createApp({ env, logger, background, mailer: createMailer(env, logger) });
const server = app.listen(env.PORT, (err?: Error) => {
  if (err) {
    logger.fatal({ err }, 'Could not start the API');
    process.exit(1);
  }
  logger.info({ port: env.PORT }, 'API listening');
});

let stopping = false;
async function shutdown(reason: string, exitCode: number) {
  if (stopping) return;
  stopping = true;
  logger.info({ reason }, 'Shutting down');
  setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
  await new Promise((resolve) => server.close(resolve));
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
