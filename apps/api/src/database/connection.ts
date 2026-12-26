import mongoose, { type ClientSession } from 'mongoose';
import type { Env } from '../config/env.js';

mongoose.set('strictQuery', 'throw');

export async function connectDatabase(env: Env): Promise<void> {
  await mongoose.connect(env.MONGODB_URI, {
    // In production, indexes are applied by the db:indexes release step.
    autoIndex: env.NODE_ENV !== 'production',
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 10_000,
    socketTimeoutMS: 45_000,
  });
}

export const disconnectDatabase = () => mongoose.disconnect();

export async function databaseIsReady(): Promise<boolean> {
  const { db } = mongoose.connection;
  if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected || !db) return false;
  try {
    await db.command({ ping: 1 }, { timeoutMS: 2_000 });
    return true;
  } catch {
    return false;
  }
}

/** Runs `work` in a transaction. `work` may be retried, so it must not have external side effects. */
export async function withTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}

export const isDuplicateKeyError = (err: unknown): boolean =>
  err instanceof mongoose.mongo.MongoServerError && err.code === 11000;
