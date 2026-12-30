import type { Logger } from 'pino';
import type { Embedder } from './ai/embedder.js';
import type { AiProviders } from './ai/providers.js';
import type { ChannelRegistry } from './channels/channel.js';
import type { Env } from './config/env.js';
import type { BackgroundTasks } from './services/background-tasks.js';
import type { BillingAccount } from './modules/billing/account.js';
import type { Payments } from './modules/payments/payments.js';
import type { WhatsApp } from './modules/whatsapp/whatsapp.js';
import type { Mailer } from './services/mailer.js';
import type { SecretBox } from './utils/secret-box.js';
import type { Realtime } from './services/realtime.js';

/** Process-wide dependencies, created once in server.ts and replaced with fakes in tests. */
export interface AppContext {
  env: Env;
  logger: Logger;
  mailer: Mailer;
  background: BackgroundTasks;
  channels: ChannelRegistry;
  ai: AiProviders;
  /** Null when no provider with embeddings has a key. The knowledge base is then unavailable. */
  embedder: Embedder | null;
  whatsapp: WhatsApp | null;
  payments: Payments | null;
  /** The account that receives the money for subscriptions. Null while there is none. */
  billing: BillingAccount | null;
  /** For what people need to sign in. Null without an encryption key. */
  accountSecrets: SecretBox | null;
  realtime: Realtime;
}
