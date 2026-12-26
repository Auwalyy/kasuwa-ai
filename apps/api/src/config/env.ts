import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'silent']).default('info'),
    MONGODB_URI: z
      .string()
      .regex(/^mongodb(\+srv)?:\/\//, 'must be a mongodb:// or mongodb+srv:// URI'),
    SESSION_SECRET: z.string().min(32, 'must be at least 32 characters'),
    WEB_ORIGIN: z.url().transform((value) => new URL(value).origin),
    /** Number of reverse proxies in front of the API. Wrong values let clients spoof their IP. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
    EMAIL_PROVIDER: z.enum(['console', 'smtp']).default('console'),
    EMAIL_FROM: z.string().default('KASUWA AI <no-reply@localhost>'),
    SMTP_URL: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    const fail = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (env.EMAIL_PROVIDER === 'smtp' && !env.SMTP_URL) {
      fail('SMTP_URL', 'is required when EMAIL_PROVIDER=smtp');
    }
    if (env.NODE_ENV === 'production') {
      if (env.EMAIL_PROVIDER === 'console') fail('EMAIL_PROVIDER', 'must be smtp in production');
      if (!env.WEB_ORIGIN.startsWith('https://'))
        fail('WEB_ORIGIN', 'must use https in production');
    }
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Treat blank entries in .env files as unset so that defaults apply.
  const present = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const result = envSchema.safeParse(present);
  if (!result.success) {
    // Only names and reasons are reported, never values: they may be secrets.
    const problems = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
  }
  return result.data;
}
