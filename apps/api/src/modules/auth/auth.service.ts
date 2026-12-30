import type { SessionStateDto } from '@kasuwa/shared-types';
import type {
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
  VerifyEmailInput,
} from '@kasuwa/validators';
import type { Request } from 'express';
import type { Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { isDuplicateKeyError, withTransaction } from '../../database/connection.js';
import type { AuthContext } from '../../middleware/request-types.js';
import {
  accountExistsEmail,
  passwordResetEmail,
  verificationEmail,
} from '../../services/email-templates.js';
import {
  deriveCsrfToken,
  generateToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../../utils/crypto.js';
import { AppError, forbidden, invalidToken } from '../../utils/errors.js';
import { listBusinessesForUser } from '../businesses/business.service.js';
import { recordAccountEvent } from '../account/account-event.service.js';
import { notifyOwner, requireCode } from '../account/two-factor.service.js';
import { InvitationModel } from '../invitations/invitation.model.js';
import { getSettings } from '../platform/settings.model.js';
import { toUserDto } from '../users/user.dto.js';
import { UserModel, type UserDocument } from '../users/user.model.js';
import { SessionModel } from './session.model.js';
import { createSession } from './session.service.js';
import { UserTokenModel, type UserTokenPurpose } from './user-token.model.js';

const HOUR = 3_600_000;
const TOKEN_LIFETIME: Record<UserTokenPurpose, number> = {
  verify_email: 24 * HOUR,
  reset_password: HOUR,
};

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');

/** Issues a fresh token and invalidates earlier ones with the same purpose. */
async function issueToken(userId: Types.ObjectId, purpose: UserTokenPurpose): Promise<string> {
  const token = generateToken();
  await UserTokenModel.deleteMany({ userId, purpose });
  await UserTokenModel.create({
    userId,
    purpose,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + TOKEN_LIFETIME[purpose]),
  });
  return token;
}

const activeToken = (token: string, purpose: UserTokenPurpose) => ({
  tokenHash: hashToken(token),
  purpose,
  expiresAt: { $gt: new Date() },
});

/**
 * Registration, resend and forgot-password respond identically whether or not the account exists.
 * Emails are sent in the background so that response time does not reveal it either.
 */
export async function register({ env, mailer, background }: AppContext, input: RegisterInput) {
  if (!(await getSettings()).registrationOpen) {
    // crossTenant: only answers whether this person was invited.
    const isInvited = await InvitationModel.exists({
      email: input.email,
      status: 'pending',
      expiresAt: { $gt: new Date() },
    }).setOptions({ crossTenant: true });
    if (!isInvited) throw forbidden('KASUWA AI does not take new accounts at the moment');
  }
  const passwordHash = await hashPassword(input.password);
  let user: UserDocument | null;
  try {
    user = await UserModel.create({ name: input.name, email: input.email, passwordHash });
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
    user = await UserModel.findOne({ email: input.email, disabledAt: null });
  }
  if (!user) return;
  const account = user;
  background.run('registration email', async () => {
    await mailer.send(
      account.emailVerifiedAt
        ? accountExistsEmail(env.WEB_ORIGIN, account.email, account.name)
        : verificationEmail(
            env.WEB_ORIGIN,
            account.email,
            account.name,
            await issueToken(account._id, 'verify_email'),
          ),
    );
  });
}

export function resendVerification({ env, mailer, background }: AppContext, email: string) {
  background.run('verification email', async () => {
    const user = await UserModel.findOne({ email, disabledAt: null, emailVerifiedAt: null });
    if (!user) return;
    const token = await issueToken(user._id, 'verify_email');
    await mailer.send(verificationEmail(env.WEB_ORIGIN, user.email, user.name, token));
  });
}

/**
 * Requires the password as well as the emailed token. Otherwise an attacker could register a
 * victim's address, have the victim click the link, and share the resulting account.
 * A victim without the password resets it instead, which replaces the attacker's password.
 */
export async function verifyEmail(
  { token, password }: VerifyEmailInput,
  req: Request,
): Promise<{ user: UserDocument; sessionToken: string }> {
  const record = await UserTokenModel.findOne(activeToken(token, 'verify_email')).lean();
  if (!record) throw invalidToken();
  const user = await UserModel.findOne({ _id: record.userId, disabledAt: null }).select(
    '+passwordHash',
  );
  if (!user) throw invalidToken();
  if (!(await verifyPassword(user.passwordHash, password))) throw invalidCredentials();

  const verified = await withTransaction(async (session) => {
    const consumed = await UserTokenModel.findOneAndDelete({ _id: record._id }, { session });
    // The hash is part of the filter in case a password reset completed in the meantime.
    const updated = await UserModel.findOneAndUpdate(
      { _id: user._id, passwordHash: user.passwordHash },
      { emailVerifiedAt: new Date() },
      { session, returnDocument: 'after' },
    );
    if (!consumed || !updated) throw invalidToken();
    return updated;
  });
  await recordAccountEvent(user._id, 'signed_in', req);
  return { user: verified, sessionToken: await createSession(user._id, req) };
}

export async function login(
  ctx: AppContext,
  { email, password, code }: LoginInput,
  req: Request,
): Promise<{ user: UserDocument; sessionToken: string }> {
  const user = await UserModel.findOne({ email }).select('+passwordHash');
  if (!(await verifyPassword(user?.passwordHash, password)) || !user) {
    // In the background, so that the time of the answer does not reveal the account.
    if (user) {
      ctx.background.run('record failed sign-in', () =>
        recordAccountEvent(user._id, 'sign_in_failed', req),
      );
    }
    throw invalidCredentials();
  }
  // Account state is revealed only to someone who knows the password.
  if (user.disabledAt) {
    throw new AppError(403, 'ACCOUNT_DISABLED', 'This account is disabled. Contact support.');
  }
  if (!user.emailVerifiedAt) {
    throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Confirm your email address before signing in');
  }
  if (user.twoFactorAt) {
    if (!code) {
      throw new AppError(403, 'TWO_FACTOR_REQUIRED', 'Enter the code from your authenticator app');
    }
    try {
      await requireCode(ctx, user._id, code, req);
    } catch (err) {
      await recordAccountEvent(user._id, 'sign_in_failed', req);
      throw err;
    }
  }
  await recordAccountEvent(user._id, 'signed_in', req);
  return { user, sessionToken: await createSession(user._id, req) };
}

export function requestPasswordReset({ env, mailer, background }: AppContext, email: string) {
  background.run('password reset email', async () => {
    const user = await UserModel.findOne({ email, disabledAt: null });
    if (!user) return;
    const token = await issueToken(user._id, 'reset_password');
    await mailer.send(passwordResetEmail(env.WEB_ORIGIN, user.email, user.name, token));
  });
}

export async function resetPassword(
  ctx: AppContext,
  { token, password }: ResetPasswordInput,
  req: Request,
) {
  const passwordHash = await hashPassword(password);
  const changed = await withTransaction(async (session) => {
    const record = await UserTokenModel.findOneAndDelete(activeToken(token, 'reset_password'), {
      session,
    });
    if (!record) throw invalidToken();
    // Receiving the emailed token also proves ownership of the address.
    const user = await UserModel.findOneAndUpdate(
      { _id: record.userId, disabledAt: null },
      { passwordHash, emailVerifiedAt: new Date() },
      { session },
    );
    if (!user) throw invalidToken();
    await UserTokenModel.deleteMany({ userId: user._id }, { session });
    await SessionModel.deleteMany({ userId: user._id }, { session });
    await recordAccountEvent(user._id, 'password_reset', req, session);
    return user;
  });
  notifyOwner(ctx, changed, 'Your password was reset.');
}

export async function describeSession(
  { env }: AppContext,
  { user, sessionToken }: Pick<AuthContext, 'user' | 'sessionToken'>,
): Promise<SessionStateDto> {
  return {
    user: toUserDto(user),
    csrfToken: deriveCsrfToken(env.SESSION_SECRET, sessionToken),
    ...(await listBusinessesForUser(user._id)),
  };
}
