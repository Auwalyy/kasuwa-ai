import {
  emailOnlySchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from '@kasuwa/validators';
import type { AppContext } from '../../context.js';
import { emailKey, ipKey, sharedLimiter } from '../../middleware/rate-limit.js';
import type { ApiRouter } from '../../http/route.js';
import * as auth from './auth.service.js';
import { SessionModel } from './session.model.js';
import { clearSessionCookie, setSessionCookie } from './session.service.js';

export function authRoutes(api: ApiRouter, ctx: AppContext) {
  const passwordChecks = [
    sharedLimiter({ name: 'login-ip', windowMinutes: 15, limit: 100, failuresOnly: true }),
    sharedLimiter({
      name: 'login-account',
      windowMinutes: 15,
      limit: 10,
      failuresOnly: true,
      // Includes the IP so that an attacker elsewhere cannot easily lock the real owner out.
      key: (req) => `${emailKey(req)}|${ipKey(req)}`,
    }),
  ];
  const emails = [
    sharedLimiter({ name: 'email-ip', windowMinutes: 60, limit: 30 }),
    sharedLimiter({ name: 'email-address', windowMinutes: 60, limit: 5, key: emailKey }),
  ];
  const tokens = [sharedLimiter({ name: 'token-ip', windowMinutes: 15, limit: 30 })];

  api.public_(
    'post',
    '/auth/register',
    {
      summary: 'Create an account and send a confirmation email',
      body: registerSchema,
      status: 202,
      message: 'Check your email to confirm your address',
      before: emails,
    },
    ({ body }) => auth.register(ctx, body),
  );

  api.public_(
    'post',
    '/auth/resend-verification',
    {
      summary: 'Send a new confirmation email',
      body: emailOnlySchema,
      status: 202,
      message: 'If the address needs confirming, an email is on its way',
      before: emails,
    },
    async ({ body }) => auth.resendVerification(ctx, body.email),
  );

  api.public_(
    'post',
    '/auth/verify-email',
    { summary: 'Confirm an email address and sign in', body: verifyEmailSchema, before: tokens },
    async ({ body, req, res }) => {
      const result = await auth.verifyEmail(body, req);
      setSessionCookie(ctx.env, res, result.sessionToken);
      return auth.describeSession(ctx, result);
    },
  );

  api.public_(
    'post',
    '/auth/login',
    { summary: 'Sign in', body: loginSchema, before: passwordChecks },
    async ({ body, req, res }) => {
      const result = await auth.login(ctx, body, req);
      setSessionCookie(ctx.env, res, result.sessionToken);
      return auth.describeSession(ctx, result);
    },
  );

  api.public_(
    'post',
    '/auth/forgot-password',
    {
      summary: 'Send a password reset email',
      body: emailOnlySchema,
      status: 202,
      message: 'If an account exists for this address, an email is on its way',
      before: emails,
    },
    async ({ body }) => auth.requestPasswordReset(ctx, body.email),
  );

  api.public_(
    'post',
    '/auth/reset-password',
    {
      summary: 'Set a new password and revoke every session',
      body: resetPasswordSchema,
      message: 'Password changed. Sign in with your new password.',
      before: tokens,
    },
    ({ body, req }) => auth.resetPassword(ctx, body, req),
  );

  api.user(
    'get',
    '/auth/session',
    { summary: 'Current user, CSRF token and business memberships' },
    ({ auth: current }) => auth.describeSession(ctx, current),
  );

  api.user(
    'post',
    '/auth/logout',
    { summary: 'Revoke the current session' },
    async ({ auth: current, res }) => {
      await SessionModel.deleteOne({ _id: current.sessionId });
      clearSessionCookie(ctx.env, res);
    },
  );
}
