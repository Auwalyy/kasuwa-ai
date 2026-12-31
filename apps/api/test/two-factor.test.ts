import type { AccountEventDto, TwoFactorDto, TwoFactorSetupDto } from '@kasuwa/shared-types';
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimitModel } from '../src/middleware/rate-limit.js';
import { AccountEventModel } from '../src/modules/account/account-event.model.js';
import { SessionModel } from '../src/modules/auth/session.model.js';
import { UserModel } from '../src/modules/users/user.model.js';
import { codeAt, currentStep, findStep, toBase32 } from '../src/utils/totp.js';
import {
  PASSWORD,
  api,
  background,
  ctx,
  emailedToken,
  lastEmail,
  mailer,
  signIn,
  signUp,
  type Client,
} from './harness.js';

// The clock stands still, because a test that crosses a step of 30 seconds would get another code.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: Date.now() }));
afterEach(() => void vi.useRealTimers());

const EMAIL = 'amina@example.com';
const TWO = '/account/two-factor';
const login = (code?: string, password = PASSWORD) =>
  api.post('/api/v1/auth/login').send({ email: EMAIL, password, ...(code && { code }) });
const activity = async (client: Client) => {
  await background.drain();
  return ((await client.get('/account/activity').expect(200)).body.data as AccountEventDto[]).map(
    (e) => e.action,
  );
};
/** An attacker with many addresses avoids these limits. */
const clearSignInLimits = () => RateLimitModel.deleteMany({ _id: /^login-/ });
/** Codes work once. This makes the current one new again, as if 30 seconds had passed. */
const wait = () => UserModel.updateOne({ email: EMAIL }, { twoFactorStep: 0 });

async function enabled() {
  const user = await signUp(EMAIL, 'Amina');
  const setup = (await user.post(`${TWO}/setup`, { password: PASSWORD }).expect(200)).body
    .data as TwoFactorSetupDto;
  const code = (offset = 0) => codeAt(setup.secret, currentStep() + offset);
  const res = await user.post(`${TWO}/enable`, { code: code() }).expect(200);
  return { user, code, recoveryCodes: res.body.data.recoveryCodes as string[], setup };
}

describe('codes', () => {
  it('match the published examples', () => {
    const secret = toBase32(Buffer.from('12345678901234567890'));
    expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    // RFC 6238, appendix B, the last six digits.
    const at = (seconds: number) => codeAt(secret, currentStep(seconds * 1000));
    expect([59, 1111111109, 1234567890, 20000000000].map(at)).toEqual([
      '287082',
      '081804',
      '005924',
      '353130',
    ]);
  });

  it('allow clocks to differ by one step only', () => {
    const secret = toBase32(randomBytes(20));
    const now = Date.now();
    const step = currentStep(now);
    expect([-1, 0, 1].map((o) => findStep(secret, codeAt(secret, step + o), now))).toEqual([
      step - 1,
      step,
      step + 1,
    ]);
    expect(findStep(secret, codeAt(secret, step - 2), now)).toBeNull();
    expect(findStep(secret, codeAt(secret, step + 2), now)).toBeNull();
  });
});

describe('two-step sign-in', () => {
  it('changes nothing until a first code is right', async () => {
    const user = await signUp(EMAIL);
    await user.post(`${TWO}/setup`, { password: 'wrong password' }).expect(400);
    await user.post(`${TWO}/enable`, { code: '123456' }).expect(409);
    const { secret, uri } = (await user.post(`${TWO}/setup`, { password: PASSWORD }).expect(200))
      .body.data as TwoFactorSetupDto;
    expect(uri).toContain(`secret=${secret}`);
    const wrong = codeAt(secret, currentStep() + 50);
    await user.post(`${TWO}/enable`, { code: wrong }).expect(400);
    await login().expect(200);
    expect((await user.get(TWO)).body.data).toEqual({
      available: true,
      enabledAt: null,
      recoveryCodesLeft: 0,
    });
  });

  it('asks for a code only after the right password, and accepts each code once', async () => {
    const { user, code } = await enabled();
    expect((await login().expect(403)).body.error.code).toBe('TWO_FACTOR_REQUIRED');
    expect((await login(undefined, 'wrong password').expect(401)).body.error.code).toBe(
      'INVALID_CREDENTIALS',
    );
    await login(code(), 'wrong password').expect(401);
    // The code that turned it on was seen on the screen, so it is used up.
    await login(code()).expect(400);
    await wait();
    const results = await Promise.all([login(code()), login(code()), login(code())]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400, 400]);
    expect((await user.get('/auth/session')).body.data.user.twoFactor).toBe(true);
  });

  it('accepts each recovery code once, and tells the owner', async () => {
    const { user, recoveryCodes } = await enabled();
    expect(new Set(recoveryCodes).size).toBe(10);
    const [first = ''] = recoveryCodes;
    await login(first.toLowerCase()).expect(200);
    expect((await lastEmail(EMAIL)).text).toContain('A recovery code was used');
    await login(first).expect(400);
    expect(((await user.get(TWO)).body.data as TwoFactorDto).recoveryCodesLeft).toBe(9);
    expect(await activity(user)).toContain('recovery_code_used');
  });

  it('stops guessing for the account, but nobody without the password can cause that', async () => {
    const { code } = await enabled();
    await wait();
    for (let n = 0; n < 12; n += 1) {
      await login('000000', 'wrong password').expect(401);
      await clearSignInLimits();
    }
    await login(code()).expect(200);
    await wait();
    const { _id } = await UserModel.findOne({ email: EMAIL }).orFail();
    for (let n = 0; n < 10; n += 1) {
      await login('ABCDEFGHIJKLMNOP').expect(400);
      await clearSignInLimits();
    }
    await login(code()).expect(429);
    expect(await SessionModel.countDocuments({ userId: _id })).toBe(2);
  });

  it('ends other sessions when it is turned on, and keeps secrets to itself', async () => {
    const other = await signUp(EMAIL);
    const user = await signIn(EMAIL);
    const { secret } = (await user.post(`${TWO}/setup`, { password: PASSWORD })).body
      .data as TwoFactorSetupDto;
    const { body } = await user
      .post(`${TWO}/enable`, { code: codeAt(secret, currentStep()) })
      .expect(200);
    await other.get('/auth/session').expect(401);
    const stored = JSON.stringify(await UserModel.collection.findOne({ email: EMAIL }));
    expect(stored).not.toContain(secret);
    for (const c of body.data.recoveryCodes as string[]) {
      expect(stored).not.toContain(c.replaceAll('-', ''));
    }
    expect(JSON.stringify((await user.get('/auth/session')).body)).not.toMatch(/secret|recovery/i);
    // Whoever takes over the open session cannot replace the phone.
    await user.post(`${TWO}/setup`, { password: PASSWORD }).expect(409);
  });

  it('needs the password and a code to be turned off', async () => {
    const { user, code } = await enabled();
    await wait();
    await user.post(`${TWO}/disable`, { password: 'wrong password', code: code() }).expect(400);
    await user.post(`${TWO}/disable`, { password: PASSWORD, code: 'AAAABBBBCCCCDDDD' }).expect(400);
    await login().expect(403);
    await user.post(`${TWO}/disable`, { password: PASSWORD, code: code() }).expect(200);
    expect((await lastEmail(EMAIL)).text).toContain('turned off');
    await login().expect(200);
    expect(await activity(user)).toContain('two_factor_disabled');
  });

  it('still protects the account after a password reset', async () => {
    const { code } = await enabled();
    await api.post('/api/v1/auth/forgot-password').send({ email: EMAIL }).expect(202);
    const password = 'another long password';
    const token = await emailedToken(EMAIL);
    await api.post('/api/v1/auth/reset-password').send({ token, password }).expect(200);
    await login(undefined, password).expect(403);
    await wait();
    await login(code(), password).expect(200);
  });

  it('is required for the administration', async () => {
    const user = await signUp(EMAIL);
    await UserModel.updateOne({ email: EMAIL }, { platformRole: 'admin' });
    const refused = await user.get('/platform/overview').expect(403);
    expect(refused.body.error.code).toBe('TWO_FACTOR_REQUIRED');
    await UserModel.updateOne({ email: EMAIL }, { twoFactorAt: new Date() });
    await user.get('/platform/overview').expect(200);
  });

  it('says so when the server cannot store secrets', async () => {
    const user = await signUp(EMAIL);
    const { accountSecrets } = ctx;
    ctx.accountSecrets = null;
    try {
      await user.post(`${TWO}/setup`, { password: PASSWORD }).expect(503);
      expect((await user.get(TWO)).body.data.available).toBe(false);
    } finally {
      ctx.accountSecrets = accountSecrets;
    }
  });
});

describe('activity', () => {
  it('shows sign-ins, failures and password changes to their owner only', async () => {
    const user = await signUp(EMAIL);
    const other = await signUp('other@example.com');
    await login(undefined, 'wrong password').expect(401);
    await api.post('/api/v1/auth/login').send({ email: 'nobody@example.com', password: 'x' });
    await login().expect(200);
    const newPassword = 'another long password';
    const changed = await user.post('/account/password', {
      currentPassword: PASSWORD,
      newPassword,
    });
    expect(changed.status).toBe(200);
    await background.drain();
    expect(mailer.sent.at(-1)?.text).toContain('Your password was changed');
    const again = await signIn(EMAIL, newPassword);
    expect(await activity(again)).toEqual([
      'signed_in',
      'password_changed',
      'signed_in',
      'sign_in_failed',
      'signed_in',
    ]);
    expect(await activity(other)).toEqual(['signed_in']);
    expect(await AccountEventModel.countDocuments()).toBe(6);
  });
});
