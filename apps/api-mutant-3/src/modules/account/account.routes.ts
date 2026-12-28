import type { SessionDto } from '@kasuwa/shared-types';
import { changePasswordSchema, updateProfileSchema } from '@kasuwa/validators';
import type { AppContext } from '../../context.js';
import { withTransaction } from '../../database/connection.js';
import type { ApiRouter } from '../../http/route.js';
import { sharedLimiter } from '../../middleware/rate-limit.js';
import { hashPassword, verifyPassword } from '../../utils/crypto.js';
import { AppError, notFound } from '../../utils/errors.js';
import { describeSession } from '../auth/auth.service.js';
import { SessionModel } from '../auth/session.model.js';
import { createSession, setSessionCookie } from '../auth/session.service.js';
import { toUserDto } from '../users/user.dto.js';
import { UserModel } from '../users/user.model.js';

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
      const stored = await UserModel.findById(user._id).select('+passwordHash').orFail();
      if (!(await verifyPassword(stored.passwordHash, body.currentPassword))) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Current password is incorrect', [
          { path: 'currentPassword', message: 'Current password is incorrect' },
        ]);
      }
      const passwordHash = await hashPassword(body.newPassword);
      const sessionToken = await withTransaction(async (session) => {
        await UserModel.updateOne({ _id: user._id }, { passwordHash }, { session });
        await SessionModel.deleteMany({ userId: user._id }, { session });
        return createSession(user._id, req, session);
      });
      setSessionCookie(ctx.env, res, sessionToken);
      return describeSession(ctx, { user, sessionToken });
    },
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
