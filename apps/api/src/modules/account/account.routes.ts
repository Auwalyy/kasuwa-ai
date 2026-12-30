import type { SessionDto } from '@kasuwa/shared-types';
import {
  changePasswordSchema,
  disableTwoFactorSchema,
  enableTwoFactorSchema,
  passwordOnlySchema,
  updateProfileSchema,
} from '@kasuwa/validators';
import type { AppContext } from '../../context.js';
import { withTransaction } from '../../database/connection.js';
import type { ApiRouter } from '../../http/route.js';
import { sharedLimiter } from '../../middleware/rate-limit.js';
import { hashPassword } from '../../utils/crypto.js';
import { notFound } from '../../utils/errors.js';
import { describeSession } from '../auth/auth.service.js';
import { SessionModel } from '../auth/session.model.js';
import { createSession, setSessionCookie } from '../auth/session.service.js';
import { toUserDto } from '../users/user.dto.js';
import { UserModel } from '../users/user.model.js';
import { listAccountEvents, recordAccountEvent } from './account-event.service.js';
import * as twoFactor from './two-factor.service.js';

export function accountRoutes(api: ApiRouter, ctx: AppContext) {
  api.user(
    'patch',
    '/account',
    { summary: 'Update the current user profile', body: updateProfileSchema },
    async ({ auth: { user }, body }) => {
      user.set(body);
      return toUserDto(await user.save());
    },
  );

  api.user(
    'post',
    '/account/password',
    {
      summary: 'Change the password, revoke every session and start a new one',
      body: changePasswordSchema,
      before: [sharedLimiter({ name: 'password-change', windowMinutes: 15, limit: 10 })],
    },
    async ({ auth: { user }, body, req, res }) => {
      await twoFactor.requirePassword(user._id, body.currentPassword, 'currentPassword');
      const passwordHash = await hashPassword(body.newPassword);
      const sessionToken = await withTransaction(async (session) => {
        await UserModel.updateOne({ _id: user._id }, { passwordHash }, { session });
        await SessionModel.deleteMany({ userId: user._id }, { session });
        await recordAccountEvent(user._id, 'password_changed', req, session);
        return createSession(user._id, req, session);
      });
      twoFactor.notifyOwner(ctx, user, 'Your password was changed.');
      setSessionCookie(ctx.env, res, sessionToken);
      return describeSession(ctx, { user, sessionToken });
    },
  );

  api.user(
    'get',
    '/account/activity',
    { summary: 'Latest sign-ins and changes to the account' },
    ({ auth: { user } }) => listAccountEvents(user._id),
  );

  const guarded = [sharedLimiter({ name: 'two-factor', windowMinutes: 15, limit: 20 })];
  api.user(
    'get',
    '/account/two-factor',
    { summary: 'Whether two-step sign-in is on' },
    ({ auth: { user } }) => twoFactor.getTwoFactor(ctx, user._id),
  );
  api.user(
    'post',
    '/account/two-factor/setup',
    { summary: 'Get a secret for an authenticator app', body: passwordOnlySchema, before: guarded },
    ({ auth: { user }, body }) => twoFactor.setUp(ctx, user, body.password),
  );
  api.user(
    'post',
    '/account/two-factor/enable',
    {
      summary: 'Turn on two-step sign-in with a first code, and get recovery codes',
      body: enableTwoFactorSchema,
      before: guarded,
    },
    ({ auth, body, req }) => twoFactor.enable(ctx, auth, body.code, req),
  );
  api.user(
    'post',
    '/account/two-factor/disable',
    { summary: 'Turn off two-step sign-in', body: disableTwoFactorSchema, before: guarded },
    ({ auth: { user }, body, req }) => twoFactor.disable(ctx, user, body, req),
  );

  api.user(
    'get',
    '/account/sessions',
    { summary: 'List active sessions' },
    async ({ auth: { user, sessionId } }): Promise<SessionDto[]> => {
      const sessions = await SessionModel.find({
        userId: user._id,
        expiresAt: { $gt: new Date() },
      })
        .sort({ lastSeenAt: -1 })
        .lean();
      return sessions.map((s) => ({
        id: s._id.toString(),
        current: s._id.equals(sessionId),
        userAgent: s.userAgent ?? null,
        ip: s.ip ?? null,
        createdAt: s.createdAt.toISOString(),
        lastSeenAt: s.lastSeenAt.toISOString(),
      }));
    },
  );

  api.user(
    'delete',
    '/account/sessions',
    { summary: 'Revoke every session except the current one' },
    async ({ auth: { user, sessionId } }) => {
      await SessionModel.deleteMany({ userId: user._id, _id: { $ne: sessionId } });
    },
  );

  api.user(
    'delete',
    '/account/sessions/:sessionId',
    { summary: 'Revoke one session' },
    async ({ auth: { user }, id }) => {
      const result = await SessionModel.deleteOne({ _id: id('sessionId'), userId: user._id });
      if (result.deletedCount === 0) throw notFound('Session');
    },
  );
}
