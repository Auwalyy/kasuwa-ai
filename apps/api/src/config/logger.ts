import { pino, type Logger } from 'pino';
import type { Env } from './env.js';

export function createLogger(env: Pick<Env, 'LOG_LEVEL'>): Logger {
  return pino({
    level: env.LOG_LEVEL,
    base: { service: 'kasuwa-api' },
    redact: {
      paths: [
        'password',
        '*.password',
        '*.passwordHash',
        '*.token',
        '*.tokenHash',
        '*.apiKey',
        '*.accessToken',
        '*.appSecret',
        '*.secretKey',
        '*.webhookSecret',
        '*.signingSecret',
        '*.verifyToken',
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-csrf-token"]',
        'res.headers["set-cookie"]',
      ],
      censor: '[redacted]',
    },
  });
}
