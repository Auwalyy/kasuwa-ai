import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Types } from 'mongoose';
import { io, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createLogger } from '../src/config/logger.js';
import { SocketRealtime, createTicket } from '../src/services/realtime.js';
import { WEB_ORIGIN, env } from './harness.js';

let server: Server;
let realtime: SocketRealtime;
const sockets: Socket[] = [];

beforeEach(async () => {
  server = createServer();
  realtime = new SocketRealtime(env, createLogger(env));
  realtime.attach(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));
});
afterEach(async () => {
  vi.useRealTimers();
  for (const socket of sockets.splice(0)) socket.disconnect();
  await realtime.close();
});

/** Resolves to the socket, or to the reason why it was refused. */
function connect(ticket: string | undefined, origin = WEB_ORIGIN): Promise<Socket | string> {
  const { port } = server.address() as AddressInfo;
  const socket = io(`http://localhost:${port}`, {
    transports: ['websocket'],
    reconnection: false,
    auth: { ticket },
    extraHeaders: { origin },
  });
  sockets.push(socket);
  return new Promise((resolve) => {
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', (err) => resolve(err.message));
  });
}

it('delivers changes only to clients of the same business', async () => {
  const [mine, theirs] = [new Types.ObjectId(), new Types.ObjectId()];
  const a = await connect(createTicket(env, mine));
  const b = await connect(createTicket(env, theirs));
  if (typeof a === 'string' || typeof b === 'string') throw new Error('Not connected');
  const leaked = vi.fn();
  b.on('conversation', leaked);
  const received = new Promise((resolve) => a.on('conversation', resolve));
  const conversationId = new Types.ObjectId();
  realtime.conversationChanged(mine, conversationId);
  expect(await received).toEqual({ conversationId: conversationId.toString() });

  // Once the second business has received its own event, a leaked one would have arrived too.
  const own = new Promise((resolve) => b.once('conversation', resolve));
  realtime.conversationChanged(theirs, conversationId);
  await own;
  expect(leaked).toHaveBeenCalledTimes(1);
});

it('refuses missing, forged and expired tickets, and other origins', async () => {
  const businessId = new Types.ObjectId();
  const [, signature] = createTicket(env, businessId).split('.');
  const forged = Buffer.from(
    JSON.stringify({ businessId: new Types.ObjectId().toString(), expiresAt: Date.now() + 1e6 }),
  ).toString('base64url');
  expect(await connect(undefined)).toBe('UNAUTHENTICATED');
  expect(await connect(`${forged}.${signature}`)).toBe('UNAUTHENTICATED');
  expect(typeof (await connect(createTicket(env, businessId), 'https://evil.example'))).toBe(
    'string',
  );

  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 120_000 });
  const old = createTicket(env, businessId);
  vi.useRealTimers();
  expect(await connect(old)).toBe('UNAUTHENTICATED');
});
