import type { BusinessRole } from '@kasuwa/shared-types';
import { describe, expect, it } from 'vitest';
import { AuditLogModel } from '../src/modules/audit/audit.model.js';
import { BusinessModel } from '../src/modules/businesses/business.model.js';
import { InvitationModel } from '../src/modules/invitations/invitation.model.js';
import { MembershipModel } from '../src/modules/memberships/membership.model.js';
import {
  addMember,
  api,
  background,
  businessInput,
  createBusiness,
  emailedToken,
  signUp,
} from './harness.js';

const owner = () => signUp('owner@example.com', 'Owner');

describe('businesses', () => {
  it('creates a workspace and completes onboarding', async () => {
    const client = await owner();
    const id = await createBusiness(client);
    const updated = await client
      .patch(`/businesses/${id}`, { city: 'Kano', website: '' })
      .expect(200);
    expect(updated.body.data).toMatchObject({
      city: 'Kano',
      website: null,
      currency: 'NGN',
      timezone: 'Africa/Lagos',
      onboardingCompletedAt: null,
    });
    const first = await client.post(`/businesses/${id}/complete-onboarding`).expect(200);
    const second = await client.post(`/businesses/${id}/complete-onboarding`).expect(200);
    expect(first.body.data.onboardingCompletedAt).toBeTruthy();
    expect(second.body.data).toEqual(first.body.data);

    const session = await client.get('/auth/session').expect(200);
    expect(session.body.data.businesses).toHaveLength(1);
    expect(session.body.data.businesses[0]).toMatchObject({ role: 'owner', business: { id } });
  });

  it('ignores attempts to set protected fields', async () => {
    const client = await owner();
    const res = await client
      .post('/businesses', { ...businessInput, currency: 'USD', onboardingCompletedAt: new Date() })
      .expect(201);
    expect(res.body.data.business).toMatchObject({ currency: 'NGN', onboardingCompletedAt: null });
    await client
      .patch(`/businesses/${res.body.data.business.id}`, { suspendedAt: null })
      .expect(400);
  });

  it('rejects a javascript: website', async () => {
    const client = await owner();
    const id = await createBusiness(client);
    await client.patch(`/businesses/${id}`, { website: 'javascript:alert(1)' }).expect(400);
  });

  it('blocks access to a suspended business', async () => {
    const client = await owner();
    const id = await createBusiness(client);
    await BusinessModel.updateOne({ _id: id }, { suspendedAt: new Date() });
    await client.get(`/businesses/${id}`).expect(403);
  });
});

describe('tenant isolation over HTTP', () => {
  it('hides every business endpoint from non-members', async () => {
    const victim = await owner();
    const id = await createBusiness(victim);
    const { memberId } = await addMember(victim, id, 'staff@example.com', 'manager');
    const invite = await victim
      .post(`/businesses/${id}/invitations`, { email: 'x@example.com', role: 'viewer' })
      .expect(201);
    const attacker = await signUp('attacker@example.com');
    const own = await createBusiness(attacker, 'Attacker Ltd');

    const base = `/businesses/${id}`;
    const attempts = [
      attacker.get(base),
      attacker.patch(base, { name: 'Hacked' }),
      attacker.post(`${base}/complete-onboarding`),
      attacker.get(`${base}/audit-logs`),
      attacker.get(`${base}/members`),
      attacker.patch(`${base}/members/${memberId}`, { role: 'viewer' }),
      attacker.delete(`${base}/members/${memberId}`),
      attacker.post(`${base}/leave`),
      attacker.get(`${base}/invitations`),
      attacker.post(`${base}/invitations`, { email: 'attacker@example.com', role: 'owner' }),
      attacker.delete(`${base}/invitations/${invite.body.data.id}`),
      // Another tenant's IDs under a business the attacker does own.
      attacker.patch(`/businesses/${own}/members/${memberId}`, { role: 'viewer' }),
      attacker.delete(`/businesses/${own}/members/${memberId}`),
      attacker.delete(`/businesses/${own}/invitations/${invite.body.data.id}`),
    ];
    for (const attempt of attempts) expect((await attempt).status).toBe(404);

    const { data } = (await victim.get(base).expect(200)).body;
    expect(data.name).toBe('Kano Textiles');
    expect((await victim.get(`${base}/members`)).body.data).toHaveLength(2);
    expect((await victim.get(`${base}/invitations`)).body.data).toHaveLength(1);
    const logs = await attacker.get(`/businesses/${own}/audit-logs`).expect(200);
    expect(logs.body.data.items).toHaveLength(1);
  });

  it('answers malformed IDs with 404 and signed-out requests with 401', async () => {
    const client = await owner();
    await client.get('/businesses/not-an-id').expect(404);
    const id = await createBusiness(client);
    await api.get(`/api/v1/businesses/${id}`).expect(401);
  });
});

describe('roles', () => {
  it.each<[BusinessRole, number, number, number]>([
    ['admin', 200, 200, 201],
    ['manager', 403, 200, 403],
    ['sales_agent', 403, 200, 403],
    ['support_agent', 403, 200, 403],
    ['viewer', 403, 403, 403],
  ])('%s: update %i, list team %i, invite %i', async (role, update, team, invite) => {
    const boss = await owner();
    const id = await createBusiness(boss);
    const { client } = await addMember(boss, id, 'member@example.com', role);
    await client.get(`/businesses/${id}`).expect(200);
    await client.patch(`/businesses/${id}`, { name: 'Renamed' }).expect(update);
    await client.get(`/businesses/${id}/members`).expect(team);
    await client
      .post(`/businesses/${id}/invitations`, { email: 'n@example.com', role: 'viewer' })
      .expect(invite);
  });

  it('prevents admins from escalating or touching owners and other admins', async () => {
    const boss = await owner();
    const id = await createBusiness(boss);
    const admin = await addMember(boss, id, 'admin@example.com', 'admin');
    const peer = await addMember(boss, id, 'peer@example.com', 'admin');
    const agent = await addMember(boss, id, 'agent@example.com', 'sales_agent');
    const members = (await boss.get(`/businesses/${id}/members`)).body.data as {
      id: string;
      role: string;
    }[];
    const ownerId = members.find((m) => m.role === 'owner')?.id;

    const setRole = (memberId: string | undefined, role: BusinessRole) =>
      admin.client.patch(`/businesses/${id}/members/${memberId}`, { role });
    await setRole(admin.memberId, 'owner').expect(403);
    await setRole(ownerId, 'viewer').expect(403);
    await setRole(peer.memberId, 'viewer').expect(403);
    await setRole(agent.memberId, 'admin').expect(403);
    await setRole(agent.memberId, 'manager').expect(200);
    await admin.client.delete(`/businesses/${id}/members/${ownerId}`).expect(403);
    await admin.client
      .post(`/businesses/${id}/invitations`, { email: 'n@example.com', role: 'admin' })
      .expect(403);
  });

  it('applies a removal immediately', async () => {
    const boss = await owner();
    const id = await createBusiness(boss);
    const { client, memberId } = await addMember(boss, id, 'member@example.com', 'manager');
    await boss.delete(`/businesses/${id}/members/${memberId}`).expect(200);
    await client.get(`/businesses/${id}`).expect(404);
  });

  it('always keeps an owner, even when two owners leave at the same moment', async () => {
    const boss = await owner();
    const id = await createBusiness(boss);
    const alone = await boss.post(`/businesses/${id}/leave`).expect(409);
    expect(alone.body.error.code).toBe('LAST_OWNER');

    const { client } = await addMember(boss, id, 'second@example.com', 'owner');
    const results = await Promise.all([
      boss.post(`/businesses/${id}/leave`),
      client.post(`/businesses/${id}/leave`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await MembershipModel.countDocuments({ businessId: id, role: 'owner' })).toBe(1);
  });
});

describe('invitations', () => {
  it('previews and accepts once, only for the invited address', async () => {
    const boss = await owner();
    const id = await createBusiness(boss);
    const guest = await signUp('guest@example.com');
    const thief = await signUp('thief@example.com');
    await boss
      .post(`/businesses/${id}/invitations`, { email: guest.email, role: 'manager' })
      .expect(201);
    const token = await emailedToken(guest.email);

    const preview = await api.post('/api/v1/invitations/preview').send({ token }).expect(200);
    expect(preview.body.data).toEqual({
      businessName: 'Kano Textiles',
      email: guest.email,
      role: 'manager',
    });
    await thief.post('/invitations/accept', { token }).expect(403);
    const results = await Promise.all([
      guest.post('/invitations/accept', { token }),
      guest.post('/invitations/accept', { token }),
    ]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await MembershipModel.countDocuments({ businessId: id })).toBe(2);
    await boss
      .post(`/businesses/${id}/invitations`, { email: guest.email, role: 'viewer' })
      .expect(409);
  });

  it('rejects replaced, revoked and expired invitations', async () => {
    const boss = await owner();
    const id = await createBusiness(boss);
    const guest = await signUp('guest@example.com');
    const invite = () =>
      boss
        .post(`/businesses/${id}/invitations`, { email: guest.email, role: 'viewer' })
        .expect(201);
    const accept = (token: string) => guest.post('/invitations/accept', { token });

    await invite();
    const replaced = await emailedToken(guest.email);
    const current = await invite();
    await accept(replaced).expect(400);

    const revoked = await emailedToken(guest.email);
    await boss.delete(`/businesses/${id}/invitations/${current.body.data.id}`).expect(200);
    await accept(revoked).expect(400);

    await invite();
    const expired = await emailedToken(guest.email);
    await InvitationModel.updateMany({ businessId: id }, { expiresAt: new Date(0) });
    await accept(expired).expect(400);
    const list = await boss.get(`/businesses/${id}/invitations`).expect(200);
    expect(list.body.data[0].expired).toBe(true);
  });
});

describe('audit log', () => {
  it('records who did what, with pagination and without secrets', async () => {
    const boss = await owner();
    const id = await createBusiness(boss);
    await addMember(boss, id, 'member@example.com', 'manager');
    await background.drain();
    const first = await boss.get(`/businesses/${id}/audit-logs?limit=2`).expect(200);
    const { items, nextCursor } = first.body.data;
    const second = await boss
      .get(`/businesses/${id}/audit-logs?limit=2&cursor=${nextCursor}`)
      .expect(200);
    const actions = [...items, ...second.body.data.items].map((i: { action: string }) => i.action);
    expect(actions).toEqual(['invitation.accepted', 'invitation.created', 'business.created']);
    expect(second.body.data.nextCursor).toBeNull();
    expect(JSON.stringify(first.body)).not.toContain('token');
  });

  it('cannot be modified through the model', async () => {
    const boss = await owner();
    const id = await createBusiness(boss);
    await expect(
      AuditLogModel.updateMany({ businessId: id }, { action: 'forged' }),
    ).rejects.toThrow('append-only');
  });
});
