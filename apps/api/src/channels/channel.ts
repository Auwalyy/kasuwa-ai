import type { Channel } from '@kasuwa/shared-types';
import { randomUUID } from 'node:crypto';
import type { Types } from 'mongoose';
import type { Env } from '../config/env.js';
import type { MessageTemplate } from '../modules/conversations/conversation.model.js';

export interface OutgoingMessage {
  businessId: Types.ObjectId;
  /** The customer's address in the channel, such as a phone number. */
  to: string;
  text: string;
  /** An approved template, for channels that have them. `text` is then the finished text. */
  template?: MessageTemplate | null;
  signal: AbortSignal;
}

/** Sends messages through one provider. Resolves once the provider has accepted the message. */
export interface ChannelAdapter {
  send(message: OutgoingMessage): Promise<{ externalId: string }>;
  /** For channels that each business connects by itself. */
  isConnected?(businessId: Types.ObjectId): Promise<boolean>;
}

/** A rule of WhatsApp. The other channels have no such limit yet. */
export const WINDOW_CLOSED =
  'The customer last wrote more than 24 hours ago. WhatsApp now allows only approved templates.';

/** A refusal whose message helps the team member, such as a closed reply window. */
export class ChannelError extends Error {}

export type ChannelRegistry = Partial<Record<Channel, ChannelAdapter>>;

export function createChannels(env: Env, whatsapp?: ChannelAdapter | null): ChannelRegistry {
  return {
    ...(whatsapp && { whatsapp }),
    ...(env.NODE_ENV !== 'production' && {
      simulator: { send: async () => ({ externalId: randomUUID() }) },
    }),
  };
}
