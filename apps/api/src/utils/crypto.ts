import { hash, verify } from '@node-rs/argon2';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** 256-bit random token. Only its hash is ever stored. */
export const generateToken = () => randomBytes(32).toString('base64url');

/** A fast hash is sufficient here because the inputs are high-entropy random tokens. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

// OWASP-recommended argon2id parameters (argon2id is the library default algorithm).
const ARGON_OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export const hashPassword = (password: string) => hash(password, ARGON_OPTIONS);

let dummyHash: Promise<string> | undefined;

/** Does the same work when no hash exists, so timing does not reveal whether an account exists. */
export async function verifyPassword(passwordHash: string | undefined, password: string) {
  if (passwordHash) return verify(passwordHash, password);
  dummyHash ??= hashPassword(generateToken());
  await verify(await dummyHash, password);
  return false;
}

/** Prefix the value with its purpose, so that a signature cannot be reused for another one. */
export const sign = (secret: string, value: string) =>
  createHmac('sha256', secret).update(value).digest('base64url');

/** CSRF tokens are derived from the session token, so they need no storage and rotate with it. */
export const deriveCsrfToken = (secret: string, sessionToken: string) =>
  sign(secret, `csrf:${sessionToken}`);

export function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
