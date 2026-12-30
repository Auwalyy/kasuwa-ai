import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit, type Options, type Store } from 'express-rate-limit';
import { Schema, model } from 'mongoose';
import { isDuplicateKeyError } from '../database/connection.js';
import { hashToken } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';

const rateLimitSchema = new Schema(
  {
    _id: String,
    hits: { type: Number, required: true },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);
rateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const RateLimitModel = model('RateLimit', rateLimitSchema);

/** Fixed-window counters in MongoDB, so limits hold across several API instances. */
class MongoRateLimitStore implements Store {
  constructor(
    readonly prefix: string,
    private windowMs = 60_000,
  ) {}

  init(options: Options) {
    this.windowMs = options.windowMs;
  }

  private window(key: string) {
    const index = Math.floor(Date.now() / this.windowMs);
    return {
      id: `${this.prefix}:${hashToken(key)}:${index}`,
      resetTime: new Date((index + 1) * this.windowMs),
    };
  }

  async increment(key: string) {
    const { id, resetTime } = this.window(key);
    const hit = () =>
      RateLimitModel.findOneAndUpdate(
        { _id: id },
        { $inc: { hits: 1 }, $setOnInsert: { expiresAt: resetTime } },
        { upsert: true, returnDocument: 'after' },
      ).lean();
    // Two concurrent upserts can collide on _id. The retry then finds the existing counter.
    const counter = await hit().catch((err: unknown) => {
      if (isDuplicateKeyError(err)) return hit();
      throw err;
    });
    return { totalHits: counter?.hits ?? 1, resetTime };
  }

  async decrement(key: string) {
    await RateLimitModel.updateOne({ _id: this.window(key).id }, { $inc: { hits: -1 } });
  }

  async resetKey(key: string) {
    await RateLimitModel.deleteOne({ _id: this.window(key).id });
  }
}

/** For limits that depend on something only a service knows, such as whose code was wrong. */
export function attemptCounter(name: string, windowMinutes: number) {
  const store = new MongoRateLimitStore(name, windowMinutes * 60_000);
  return {
    count: async (key: string) => (await store.increment(key)).totalHits,
    reset: (key: string) => store.resetKey(key),
  };
}

const reject: RequestHandler = () => {
  throw new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait and try again.');
};

export const ipKey = (req: Request) => ipKeyGenerator(req.ip ?? 'unknown');

/** Runs before body validation, so the email may be missing or malformed. */
export const emailKey = (req: Request) => {
  const email = (req.body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' ? `email:${email.trim().toLowerCase()}` : `ip:${ipKey(req)}`;
};

interface SharedLimit {
  name: string;
  windowMinutes: number;
  limit: number;
  key?: (req: Request) => string;
  /** Count only failed attempts, for password checks. */
  failuresOnly?: boolean;
}

export const sharedLimiter = ({
  name,
  windowMinutes,
  limit,
  key = ipKey,
  failuresOnly,
}: SharedLimit) =>
  rateLimit({
    windowMs: windowMinutes * 60_000,
    limit,
    keyGenerator: key,
    skipSuccessfulRequests: failuresOnly ?? false,
    store: new MongoRateLimitStore(name),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: reject,
  });

/** Coarse per-instance protection for the whole API. */
export const apiLimiter = (limit: number) =>
  rateLimit({
    windowMs: 60_000,
    limit,
    keyGenerator: ipKey,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: reject,
  });
