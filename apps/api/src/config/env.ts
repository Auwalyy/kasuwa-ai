import { z } from 'zod';
import { MODELS } from '../ai/catalogue.js';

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
    /** Encrypts credentials that businesses enter, such as WhatsApp tokens. */
    ENCRYPTION_KEY: z
      .string()
      .refine((key) => Buffer.from(key, 'base64').length === 32, 'must be 32 bytes in base64')
      .optional(),
    /** The platform's own account, for subscriptions. It is never used for sales of businesses. */
    BILLING_PAYSTACK_SECRET_KEY: z
      .string()
      .regex(/^[sr]k_(test|live)_/, 'must be a secret key of Paystack')
      .optional(),
    BILLING_PAYSTACK_SIGNING_SECRET: z.string().optional(),
    GEMINI_API_KEY: z.string().optional(),
    /**
     * Confirms that the key belongs to a project with billing. Google may use and read what is sent
     * on the free tier, and its terms forbid sending personal data there.
     */
    GEMINI_PAID_TIER: z.stringbool().default(false),
    ANTHROPIC_API_KEY: z.string().optional(),
    OPENAI_API_KEY: z.string().optional(),
    AI_DEFAULT_MODEL: z
      .string()
      .refine((id) => id in MODELS, 'is not a known model')
      .optional(),
    /** Agents of a business stop when its model costs reach this in a calendar month. */
    AI_MONTHLY_BUDGET_USD: z.coerce.number().min(0).default(5),
    /** Waits for customers who spread one question over several messages. */
    AI_REPLY_DELAY_MS: z.coerce.number().int().min(0).max(60_000).default(3_000),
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
      // A test key accepts test cards, so anyone could have a plan for free.
      if (env.BILLING_PAYSTACK_SECRET_KEY && !/^.k_live_/.test(env.BILLING_PAYSTACK_SECRET_KEY))
        fail('BILLING_PAYSTACK_SECRET_KEY', 'must be a live key in production');
      if (env.GEMINI_API_KEY && !env.GEMINI_PAID_TIER)
        fail('GEMINI_PAID_TIER', 'must be true in production, see docs/security.md');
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
