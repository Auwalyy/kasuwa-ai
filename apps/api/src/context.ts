import type { Logger } from 'pino';
import type { Env } from './config/env.js';
import type { BackgroundTasks } from './services/background-tasks.js';
import type { Mailer } from './services/mailer.js';

/** Process-wide dependencies, created once in server.ts and replaced with fakes in tests. */
export interface AppContext {
  env: Env;
  logger: Logger;
  mailer: Mailer;
  background: BackgroundTasks;
}
