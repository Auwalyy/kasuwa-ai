import type { ConversationChangedEvent } from '@kasuwa/shared-types';
import type { Server as HttpServer } from 'node:http';
import type { Types } from 'mongoose';
import type { Logger } from 'pino';
import { Server } from 'socket.io';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { safeEqual, sign } from '../utils/crypto.js';

export interface Realtime {
  conversationChanged(businessId: Types.ObjectId, conversationId: Types.ObjectId): void;
}

const TICKET_LIFETIME = 60_000;
/** Afterwards the client needs a new ticket, which checks its session and membership again. */
const CONNECTION_LIFETIME = 15 * 60_000;

const ticketSchema = z.object({ businessId: z.string(), expiresAt: z.number() });
const signTicket = (env: Env, payload: string) => sign(env.SESSION_SECRET, `realtime:${payload}`);

/**
 * Browsers connect to the API directly, because web hosts such as Vercel do not forward WebSockets.
 * The session cookie belongs to the web origin, so a short-lived signed ticket replaces it.
 */
export function createTicket(env: Env, businessId: Types.ObjectId): string {
  const data = { businessId: businessId.toString(), expiresAt: Date.now() + TICKET_LIFETIME };
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${payload}.${signTicket(env, payload)}`;
}

function readTicket(env: Env, ticket: unknown): string | null {
  if (typeof ticket !== 'string') return null;
  const [payload = '', signature = ''] = ticket.split('.');
  if (!safeEqual(signature, signTicket(env, payload))) return null;
  const data = ticketSchema.parse(JSON.parse(Buffer.from(payload, 'base64url').toString()));
  return data.expiresAt > Date.now() ? data.businessId : null;
}

/** Reaches clients of this API instance only. Clients also poll, so a missed event only delays. */
export class SocketRealtime implements Realtime {
  private readonly io: Server;

  constructor(env: Env, logger: Logger) {
    this.io = new Server({
      transports: ['websocket'],
      serveClient: false,
      maxHttpBufferSize: 10_000,
      allowRequest: (req, done) => done(null, req.headers.origin === env.WEB_ORIGIN),
    });
    this.io.use((socket, next) => {
      const businessId = readTicket(env, (socket.handshake.auth as { ticket?: unknown }).ticket);
      if (!businessId) {
        next(new Error('UNAUTHENTICATED'));
        return;
      }
      void socket.join(businessId);
      next();
    });
    this.io.on('connection', (socket) => {
      const timer = setTimeout(() => socket.disconnect(true), CONNECTION_LIFETIME);
      socket.on('disconnect', () => clearTimeout(timer));
      socket.on('error', (err) => logger.warn({ err }, 'Socket error'));
    });
  }

  attach(server: HttpServer) {
    this.io.attach(server);
  }

  conversationChanged(businessId: Types.ObjectId, conversationId: Types.ObjectId) {
    const event: ConversationChangedEvent = { conversationId: conversationId.toString() };
    this.io.to(businessId.toString()).emit('conversation', event);
  }

  close = () => this.io.close();
}
