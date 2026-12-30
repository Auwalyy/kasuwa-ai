import { createHmac, randomBytes } from 'node:crypto';
import { safeEqual } from './crypto.js';

/** Codes of authenticator apps (RFC 6238), with the settings that all of them support. */
const STEP_MS = 30_000;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function toBase32(bytes: Buffer): string {
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  return (bits.match(/.{1,5}/g) ?? [])
    .map((five) => ALPHABET[parseInt(five.padEnd(5, '0'), 2)])
    .join('');
}

function fromBase32(text: string): Buffer {
  let bits = '';
  for (const letter of text) bits += ALPHABET.indexOf(letter).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
}

export const generateSecret = () => toBase32(randomBytes(20));
export const currentStep = (now = Date.now()) => Math.floor(now / STEP_MS);

export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = (digest.at(-1) ?? 0) & 0xf;
  const number = digest.readUInt32BE(offset) & 0x7fffffff;
  return (number % 1_000_000).toString().padStart(6, '0');
}

/** The step to which a code belongs, or null. Clocks may differ by one step. */
export function findStep(secret: string, code: string, now = Date.now()): number | null {
  const middle = currentStep(now);
  return [middle, middle - 1, middle + 1].find((s) => safeEqual(codeAt(secret, s), code)) ?? null;
}
