import type { Channel } from '@kasuwa/shared-types';
import { randomUUID } from 'node:crypto';
import type { Types } from 'mongoose';
import type { Env } from '../config/env.js';

export interface OutgoingMessage {
  businessId: Types.ObjectId;
  /** The customer's address in the channel, such as a phone number. */
  to: string;
  text: string;
  signal: AbortSignal;
}

/** Sends messages through one provider. Resolves once the provider has accepted the message. */
export interface ChannelAdapter {
  send(message: OutgoingMessage): Promise<{ externalId: string }>;
}

/** A refusal whose message helps the team member, such as a closed reply window. */
export class ChannelError extends Error {}

export type ChannelRegistry = Partial<Record<Channel, ChannelAdapter>>;

export function createChannels(env: Env): ChannelRegistry {
  if (env.NODE_ENV === 'production') return {};
  return { simulator: { send: async () => ({ externalId: randomUUID() }) } };
}
