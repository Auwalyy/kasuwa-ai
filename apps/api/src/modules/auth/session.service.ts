import type { ClientSession, Types } from 'mongoose';
import type { CookieOptions, Request, Response } from 'express';
import type { Env } from '../../config/env.js';
import type { AuthContext } from '../../middleware/request-types.js';
import { generateToken, hashToken } from '../../utils/crypto.js';
import { UserModel } from '../users/user.model.js';
import { SessionModel } from './session.model.js';

const DAY = 86_400_000;
const IDLE_LIFETIME = 7 * DAY;
const ABSOLUTE_LIFETIME = 30 * DAY;
const TOUCH_INTERVAL = 5 * 60_000;

// The __Host- prefix makes browsers insist on Secure, Path=/ and no Domain.
const cookieName = (env: Env) =>
  env.NODE_ENV === 'production' ? '__Host-kasuwa_session' : 'kasuwa_session';

const cookieOptions = (env: Env): CookieOptions => ({
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/',
});

export function setSessionCookie(env: Env, res: Response, token: string) {
  res.cookie(cookieName(env), token, { ...cookieOptions(env), maxAge: ABSOLUTE_LIFETIME });
}

export function clearSessionCookie(env: Env, res: Response) {
  res.clearCookie(cookieName(env), cookieOptions(env));
}

export async function createSession(
  userId: Types.ObjectId,
  req: Request,
  dbSession?: ClientSession,
): Promise<string> {
  const token = generateToken();
  const now = Date.now();
  await SessionModel.create(
    [
      {
        userId,
        tokenHash: hashToken(token),
        userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
        ip: req.ip ?? null,
        lastSeenAt: new Date(now),
        expiresAt: new Date(now + IDLE_LIFETIME),
        absoluteExpiresAt: new Date(now + ABSOLUTE_LIFETIME),
      },
    ],
    { session: dbSession ?? null },
  );
  return token;
}

/** Returns the caller's session, or null if it is missing, expired, revoked or disabled. */
export async function resolveSession(env: Env, req: Request): Promise<AuthContext | null> {
  const token = (req.cookies as Record<string, unknown>)[cookieName(env)];
  if (typeof token !== 'string' || token === '') return null;

  const now = Date.now();
  // The TTL index deletes with a delay, so expiry is also checked here.
  const session = await SessionModel.findOne({
    tokenHash: hashToken(token),
    expiresAt: { $gt: new Date(now) },
  }).lean();
  if (!session) return null;

  const user = await UserModel.findOne({ _id: session.userId, disabledAt: null });
  if (!user) return null;

  if (now - session.lastSeenAt.getTime() > TOUCH_INTERVAL) {
    const expiresAt = Math.min(now + IDLE_LIFETIME, session.absoluteExpiresAt.getTime());
    await SessionModel.updateOne(
      { _id: session._id },
      { lastSeenAt: new Date(now), expiresAt: new Date(expiresAt) },
    );
  }
  return { user, sessionId: session._id, sessionToken: token, signedInAt: session.createdAt };
}
