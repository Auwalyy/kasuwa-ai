import { describe, expect, it } from 'vitest';
import { SessionModel } from '../src/modules/auth/session.model.js';
import { UserTokenModel } from '../src/modules/auth/user-token.model.js';
import { UserModel } from '../src/modules/users/user.model.js';
import {
  PASSWORD,
  WEB_ORIGIN,
  api,
  background,
  emailedToken,
  lastEmail,
  mailer,
  signIn,
  signUp,
} from './harness.js';

const email = 'amina@example.com';
const post = (path: string, body: object) => api.post(`/api/v1/auth${path}`).send(body);

describe('registration and email confirmation', () => {
  it('registers, blocks login until confirmed, then signs in', async () => {
    await post('/register', {
      name: 'Amina',
      email: ' Amina@Example.com ',
      password: PASSWORD,
    }).expect(202);
    const blocked = await post('/login', { email, password: PASSWORD }).expect(403);
    expect(blocked.body.error.code).toBe('EMAIL_NOT_VERIFIED');

    const res = await post('/verify-email', {
      token: await emailedToken(email),
      password: PASSWORD,
    }).expect(200);
    expect(res.body.data.user).toMatchObject({ email, emailVerified: true });
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    await signIn(email);
  });

  it('never stores or returns secrets in plain text', async () => {
    const client = await signUp(email);
    const user = await UserModel.findOne({ email }).select('+passwordHash').orFail();
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    const session = await SessionModel.findOne().lean().orFail();
    expect(client.cookie).not.toContain(session.tokenHash);
    const res = await client.get('/auth/session').expect(200);
    expect(JSON.stringify(res.body)).not.toMatch(/argon2|passwordHash|tokenHash/);
  });

  it('does not reveal that an email is already registered', async () => {
    await signUp(email);
    const input = { name: 'Other', password: 'another password' };
    const taken = await post('/register', { ...input, email }).expect(202);
    const fresh = await post('/register', { ...input, email: 'new@example.com' }).expect(202);
    expect(taken.body).toEqual(fresh.body);
    expect((await lastEmail(email)).subject).toContain('already have');
    await signIn(email); // the original password still works
  });

  it('does not let a confirmation link alone activate an account someone else registered', async () => {
    await post('/register', { name: 'Attacker', email, password: 'attacker password' });
    const token = await emailedToken(email);
    await post('/verify-email', { token, password: PASSWORD }).expect(401);

    // The real owner takes over through a reset, which replaces the attacker's password.
    await post('/forgot-password', { email }).expect(202);
    await post('/reset-password', { token: await emailedToken(email), password: PASSWORD }).expect(
      200,
    );
    await signIn(email);
    await post('/login', { email, password: 'attacker password' }).expect(401);
  });

  it('rejects used, replaced and expired confirmation links', async () => {
    await post('/register', { name: 'Amina', email, password: PASSWORD });
    const first = await emailedToken(email);
    await post('/resend-verification', { email }).expect(202);
    const second = await emailedToken(email);
    await post('/verify-email', { token: first, password: PASSWORD }).expect(400);

    await UserTokenModel.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
    await post('/verify-email', { token: second, password: PASSWORD }).expect(400);

    await post('/resend-verification', { email });
    const third = await emailedToken(email);
    await post('/verify-email', { token: third, password: PASSWORD }).expect(200);
    await post('/verify-email', { token: third, password: PASSWORD }).expect(400);
  });

  it('survives an email outage, after which the email can be resent', async () => {
    mailer.failing = true;
    await post('/register', { name: 'Amina', email, password: PASSWORD }).expect(202);
    await background.drain();
    mailer.failing = false;
    await post('/resend-verification', { email }).expect(202);
    expect(await emailedToken(email)).toBeTruthy();
  });

  it('reports validation problems by field', async () => {
    const res = await post('/register', { name: 'A', email: 'nope', password: 'short' }).expect(
      400,
    );
    expect(res.body).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    const paths = (res.body.error.details as { path: string }[]).map((d) => d.path);
    expect(paths).toEqual(['name', 'email', 'password']);
  });

  it('escapes user-supplied names in email HTML', async () => {
    await post('/register', { name: '<img src=x>', email, password: PASSWORD });
    const { html } = await lastEmail(email);
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });
});

describe('login', () => {
  it('gives the same answer for a wrong password and an unknown account', async () => {
    await signUp(email);
    const wrong = await post('/login', { email, password: 'wrong password' }).expect(401);
    const unknown = await post('/login', { email: 'x@example.com', password: PASSWORD }).expect(
      401,
    );
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('rejects query operators in place of strings', async () => {
    await signUp(email);
    await post('/login', { email: { $ne: null }, password: { $ne: null } }).expect(400);
  });

  it('limits how many emails one address on the internet can cause', async () => {
    const ask = (n: number) => post('/forgot-password', { email: `person${n}@example.com` });
    for (let n = 0; n < 30; n++) await ask(n).expect(202);
    await ask(30).expect(429);
  });

  it('limits how many links one address on the internet can try', async () => {
    const attempt = () => post('/reset-password', { token: 'a'.repeat(43), password: PASSWORD });
    for (let n = 0; n < 30; n++) await attempt().expect(400);
    await attempt().expect(429);
  });

  it('limits repeated failures without counting successes', async () => {
    await signUp(email);
    for (let i = 0; i < 12; i++) await post('/login', { email, password: PASSWORD }).expect(200);
    for (let i = 0; i < 10; i++)
      await post('/login', { email, password: 'wrong password' }).expect(401);
    const res = await post('/login', { email, password: PASSWORD }).expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });

  it('blocks disabled accounts and their existing sessions', async () => {
    const client = await signUp(email);
    await UserModel.updateOne({ email }, { disabledAt: new Date() });
    await client.get('/auth/session').expect(401);
    await post('/login', { email, password: PASSWORD }).expect(403);
  });
});

describe('sessions', () => {
  it('logs out on the server, not only in the browser', async () => {
    const client = await signUp(email);
    await client.post('/auth/logout').expect(200);
    await client.get('/auth/session').expect(401);
  });

  it('rejects expired sessions before the TTL index removes them', async () => {
    const client = await signUp(email);
    await SessionModel.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
    await client.get('/auth/session').expect(401);
  });

  it('extends active sessions, but never past their absolute lifetime', async () => {
    const client = await signUp(email);
    const cap = new Date(Date.now() + 60_000);
    await SessionModel.updateMany({}, { lastSeenAt: new Date(0), absoluteExpiresAt: cap });
    await client.get('/auth/session').expect(200);
    const session = await SessionModel.findOne().lean().orFail();
    expect(session.expiresAt).toEqual(cap);
    expect(session.lastSeenAt.getTime()).toBeGreaterThan(0);
  });

  it('lists and revokes only the caller’s sessions', async () => {
    const laptop = await signUp(email);
    const phone = await signIn(email);
    const stranger = await signUp('stranger@example.com');
    const list = await laptop.get('/account/sessions').expect(200);
    expect(list.body.data).toHaveLength(2);
    const other = (list.body.data as { id: string; current: boolean }[]).find((s) => !s.current);

    await stranger.delete(`/account/sessions/${other?.id}`).expect(404);
    await phone.get('/auth/session').expect(200);
    await laptop.delete(`/account/sessions/${other?.id}`).expect(200);
    await phone.get('/auth/session').expect(401);

    const tablet = await signIn(email);
    await laptop.delete('/account/sessions').expect(200);
    await tablet.get('/auth/session').expect(401);
    await laptop.get('/auth/session').expect(200);
  });
});

describe('passwords', () => {
  it('resets once, revoking every session', async () => {
    const client = await signUp(email);
    await post('/forgot-password', { email }).expect(202);
    const token = await emailedToken(email);
    await post('/reset-password', { token, password: 'a brand new password' }).expect(200);
    await client.get('/auth/session').expect(401);
    await post('/login', { email, password: PASSWORD }).expect(401);
    await signIn(email, 'a brand new password');
    await post('/reset-password', { token, password: 'yet another password' }).expect(400);
  });

  it('does not reveal unknown addresses or accept a token for another purpose', async () => {
    await post('/forgot-password', { email: 'nobody@example.com' }).expect(202);
    await background.drain();
    expect(mailer.sent).toHaveLength(0);

    await post('/register', { name: 'Amina', email, password: PASSWORD });
    const verifyToken = await emailedToken(email);
    await post('/reset-password', { token: verifyToken, password: 'stolen password' }).expect(400);
  });

  it('changes with the current password, rotating this session and ending others', async () => {
    const client = await signUp(email);
    const other = await signIn(email);
    const newPassword = 'a brand new password';
    await client.post('/account/password', { currentPassword: 'wrong', newPassword }).expect(400);
    const res = await client
      .post('/account/password', { currentPassword: PASSWORD, newPassword })
      .expect(200);
    expect(res.body.data.csrfToken).not.toBe(client.state.csrfToken);
    await client.get('/auth/session').expect(401);
    await other.get('/auth/session').expect(401);
    await signIn(email, newPassword);
  });
});

describe('cross-site requests', () => {
  it('requires a CSRF token that belongs to the session', async () => {
    const client = await signUp(email);
    const attacker = await signUp('attacker@example.com');
    const attempt = (token?: string) => {
      const req = api
        .patch('/api/v1/account')
        .set('Cookie', client.cookie)
        .send({ name: 'Hacked' });
      return token === undefined ? req : req.set('X-CSRF-Token', token);
    };
    expect((await attempt().expect(403)).body.error.code).toBe('CSRF_FAILED');
    await attempt(attacker.state.csrfToken).expect(403);
    await attempt(client.state.csrfToken).expect(200);
  });

  it('rejects state changes from other origins, including login', async () => {
    const send = (origin: string) =>
      post('/login', { email, password: PASSWORD }).set('Origin', origin);
    await send('https://evil.example').expect(403);
    await send('null').expect(403);
    await send(WEB_ORIGIN).expect(401);
  });
});
