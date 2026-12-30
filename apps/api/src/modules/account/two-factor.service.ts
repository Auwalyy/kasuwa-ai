import type { TwoFactorDto, TwoFactorSetupDto } from '@kasuwa/shared-types';
import type { Request } from 'express';
import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { withTransaction } from '../../database/connection.js';
import { attemptCounter } from '../../middleware/rate-limit.js';
import type { AuthContext } from '../../middleware/request-types.js';
import { securityEmail } from '../../services/email-templates.js';
import { hashToken, verifyPassword } from '../../utils/crypto.js';
import { AppError, conflict } from '../../utils/errors.js';
import { findStep, generateSecret, toBase32 } from '../../utils/totp.js';
import { SessionModel } from '../auth/session.model.js';
import { UserModel, type UserDocument } from '../users/user.model.js';
import { recordAccountEvent } from './account-event.service.js';

const RECOVERY_CODES = 10;
const HIDDEN = '+passwordHash +twoFactorSecret +recoveryHashes';
/** Per account and not per address, because an attacker can have many addresses. */
const attempts = attemptCounter('two-factor-code', 60);
const MAX_ATTEMPTS = 10;

const contextOf = (userId: Types.ObjectId) => `two-factor:${userId.toString()}`;
const hashRecovery = (userId: Types.ObjectId, code: string) =>
  hashToken(`${userId.toString()}:${code}`);

function requireSecrets({ accountSecrets }: AppContext) {
  if (!accountSecrets) {
    throw new AppError(
      503,
      'SERVICE_UNAVAILABLE',
      'Two-step sign-in is not set up on this server: ENCRYPTION_KEY is missing',
    );
  }
  return accountSecrets;
}
const fieldError = (path: string, message: string) =>
  new AppError(400, 'VALIDATION_ERROR', message, [{ path, message }]);

const load = (userId: Types.ObjectId) => UserModel.findById(userId).select(HIDDEN).orFail();

/** For changes that an open computer alone must not be able to make. */
export async function requirePassword(
  userId: Types.ObjectId,
  password: string,
  path = 'password',
): Promise<void> {
  const { passwordHash } = await load(userId);
  if (!(await verifyPassword(passwordHash, password))) {
    throw fieldError(
      path,
      path === 'password' ? 'Password is incorrect' : 'Current password is incorrect',
    );
  }
}

/** Accepts a code of the app or a recovery code. Each works once. */
export async function requireCode(
  ctx: AppContext,
  userId: Types.ObjectId,
  input: string,
  req: Request,
): Promise<void> {
  if ((await attempts.count(userId.toString())) > MAX_ATTEMPTS) {
    throw new AppError(429, 'RATE_LIMITED', 'Too many wrong codes. Please wait an hour.');
  }
  const user = await load(userId);
  const code = input.replace(/[\s-]/g, '').toUpperCase();
  let isValid = false;
  if (/^\d{6}$/.test(code)) {
    const sealed = user.twoFactorSecret;
    const step = sealed && findStep(requireSecrets(ctx).open(sealed, contextOf(userId)), code);
    // The condition makes a code that someone has seen or copied worthless after its use.
    const used =
      step &&
      (await UserModel.updateOne(
        { _id: userId, twoFactorAt: { $ne: null }, twoFactorStep: { $lt: step } },
        { twoFactorStep: step },
      ));
    isValid = used ? used.modifiedCount === 1 : false;
  } else {
    const hash = hashRecovery(userId, code);
    const used = await UserModel.updateOne(
      { _id: userId, twoFactorAt: { $ne: null }, recoveryHashes: hash },
      { $pull: { recoveryHashes: hash } },
    );
    isValid = used.modifiedCount === 1;
    if (isValid) {
      await recordAccountEvent(userId, 'recovery_code_used', req);
      const left = user.recoveryHashes.length - 1;
      notifyOwner(
        ctx,
        user,
        `A recovery code was used to sign in or to change your account. ${left} are left.`,
      );
    }
  }
  if (!isValid) throw fieldError('code', 'This code is not correct, or it was already used');
  await attempts.reset(userId.toString());
}

/** So that a person learns of a change that someone else made. */
export function notifyOwner(
  { env, mailer, background }: AppContext,
  user: Pick<UserDocument, 'email' | 'name'>,
  text: string,
) {
  background.run('security email', () =>
    mailer.send(securityEmail(env.WEB_ORIGIN, user.email, user.name, text)),
  );
}

export async function getTwoFactor(ctx: AppContext, userId: Types.ObjectId): Promise<TwoFactorDto> {
  const { twoFactorAt, recoveryHashes } = await load(userId);
  return {
    available: ctx.accountSecrets !== null,
    enabledAt: twoFactorAt?.toISOString() ?? null,
    recoveryCodesLeft: twoFactorAt ? recoveryHashes.length : 0,
  };
}

/** Nothing changes for the person until `enable` proves that the app has the secret. */
export async function setUp(
  ctx: AppContext,
  { _id: userId, email }: UserDocument,
  password: string,
): Promise<TwoFactorSetupDto> {
  const secrets = requireSecrets(ctx);
  await requirePassword(userId, password);
  const secret = generateSecret();
  const saved = await UserModel.updateOne(
    { _id: userId, twoFactorAt: null },
    { twoFactorSecret: secrets.seal(secret, contextOf(userId)), twoFactorStep: 0 },
  );
  if (saved.matchedCount === 0) throw conflict('Two-step sign-in is already on');
  const label = encodeURIComponent(`KASUWA AI:${email}`);
  return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=KASUWA%20AI` };
}

export async function enable(
  ctx: AppContext,
  { user, sessionId }: AuthContext,
  code: string,
  req: Request,
): Promise<{ recoveryCodes: string[] }> {
  const { twoFactorSecret } = await load(user._id);
  if (!twoFactorSecret || user.twoFactorAt) throw conflict('Start the setup again');
  const step = findStep(requireSecrets(ctx).open(twoFactorSecret, contextOf(user._id)), code);
  if (!step) throw fieldError('code', 'This code is not correct. Check the time of your phone.');

  const codes = Array.from({ length: RECOVERY_CODES }, () => toBase32(randomBytes(10)));
  await withTransaction(async (session) => {
    const changed = await UserModel.updateOne(
      { _id: user._id, twoFactorAt: null, twoFactorSecret },
      {
        twoFactorAt: new Date(),
        twoFactorStep: step,
        recoveryHashes: codes.map((c) => hashRecovery(user._id, c)),
      },
      { session },
    );
    if (changed.modifiedCount === 0) throw conflict('Start the setup again');
    // They were opened with a password alone.
    await SessionModel.deleteMany({ userId: user._id, _id: { $ne: sessionId } }, { session });
    await recordAccountEvent(user._id, 'two_factor_enabled', req, session);
  });
  notifyOwner(ctx, user, 'Two-step sign-in was turned on for your account.');
  return { recoveryCodes: codes.map((c) => c.match(/.{4}/g)?.join('-') ?? c) };
}

export async function disable(
  ctx: AppContext,
  user: UserDocument,
  { password, code }: { password: string; code: string },
  req: Request,
): Promise<void> {
  if (!user.twoFactorAt) throw conflict('Two-step sign-in is already off');
  await requirePassword(user._id, password);
  await requireCode(ctx, user._id, code, req);
  await withTransaction(async (session) => {
    await UserModel.updateOne({ _id: user._id }, NO_TWO_FACTOR, { session });
    await recordAccountEvent(user._id, 'two_factor_disabled', req, session);
  });
  notifyOwner(ctx, user, 'Two-step sign-in was turned off for your account.');
}

export const NO_TWO_FACTOR = {
  twoFactorAt: null,
  twoFactorSecret: null,
  twoFactorStep: 0,
  recoveryHashes: [],
};
