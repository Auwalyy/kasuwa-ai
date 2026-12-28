/** Creates .env from .env.example with a fresh random secret. Never overwrites an existing file. */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const target = new URL('../.env', import.meta.url);
if (existsSync(target)) {
  console.log('.env already exists, left unchanged.');
} else {
  const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  const secret = randomBytes(48).toString('base64url');
  const key = randomBytes(32).toString('base64');
  writeFileSync(
    target,
    example
      .replace(/^SESSION_SECRET=$/m, `SESSION_SECRET=${secret}`)
      .replace(/^ENCRYPTION_KEY=$/m, `ENCRYPTION_KEY=${key}`),
  );
  console.log('Created .env with a random SESSION_SECRET and ENCRYPTION_KEY.');
}
