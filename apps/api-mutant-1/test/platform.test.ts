import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { TenantScopeError } from '../src/database/tenant-plugin.js';
import { MembershipModel } from '../src/modules/memberships/membership.model.js';
import { BusinessModel } from '../src/modules/businesses/business.model.js';
import { api, createBusiness, signUp } from './harness.js';

describe('tenant scope enforcement in the database layer', () => {
  const businessId = new Types.ObjectId();
  const role = 'viewer' as const;

  it.each<[string, () => PromiseLike<unknown>]>([
    ['find', () => MembershipModel.find({})],
    ['findOne', () => MembershipModel.findOne({ role })],
    ['findById', () => MembershipModel.findById(businessId)],
    ['exists', () => MembershipModel.exists({ role })],
    ['countDocuments', () => MembershipModel.countDocuments({})],
    ['distinct', () => MembershipModel.distinct('userId')],
    ['updateOne', () => MembershipModel.updateOne({ role }, { role })],
    ['updateMany', () => MembershipModel.updateMany({}, { role })],
    ['findOneAndUpdate', () => MembershipModel.findOneAndUpdate({ role }, { role })],
    ['deleteOne', () => MembershipModel.deleteOne({ role })],
    ['deleteMany', () => MembershipModel.deleteMany({})],
    ['$ne operator', () => MembershipModel.find({ businessId: { $ne: businessId } })],
    ['$in operator', () => MembershipModel.find({ businessId: { $in: [businessId] } })],
    ['undefined id', () => MembershipModel.find({ businessId: undefined })],
    ['aggregate', () => MembershipModel.aggregate([{ $group: { _id: '$businessId' } }])],
    ['estimatedDocumentCount', () => MembershipModel.estimatedDocumentCount()],
    ['bulkWrite', () => MembershipModel.bulkWrite([{ deleteMany: { filter: {} } }])],
  ])('rejects an unscoped %s', async (_name, query) => {
    await expect((async () => query())()).rejects.toThrow(TenantScopeError);
  });

  it('allows scoped queries and never moves a document between tenants', async () => {
    const [doc] = await MembershipModel.create([
      { businessId, userId: new Types.ObjectId(), role },
    ]);
    await MembershipModel.updateOne(
      { businessId, _id: doc?._id },
      { businessId: new Types.ObjectId() },
    );
    expect(await MembershipModel.countDocuments({ businessId })).toBe(1);
    expect(await MembershipModel.aggregate([{ $match: { businessId } }])).toHaveLength(1);
    await expect(MembershipModel.create([{ userId: new Types.ObjectId(), role }])).rejects.toThrow(
      'businessId',
    );
  });
});

describe('platform endpoints', () => {
  it('reports health, readiness and request IDs', async () => {
    const res = await api.get('/health').expect(200);
    expect(res.headers['x-request-id']).toMatch(/^[\da-f-]{36}$/);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    await api.get('/ready').expect(200);
  });

  it('returns the standard error shape for unknown routes, bad JSON and large bodies', async () => {
    const missing = await api.get('/api/v1/nope').expect(404);
    expect(missing.body).toMatchObject({
      success: false,
      error: { code: 'NOT_FOUND', details: [] },
    });
    const login = () => api.post('/api/v1/auth/login').set('Content-Type', 'application/json');
    expect((await login().send('{oops').expect(400)).body.error.code).toBe('INVALID_JSON');
    const large = JSON.stringify({ email: 'x'.repeat(200_000) });
    await login().send(large).expect(413);
  });

  it('hides internal errors from clients', async () => {
    const client = await signUp('owner@example.com');
    const id = await createBusiness(client);
    const spy = vi.spyOn(BusinessModel, 'findById').mockImplementation(() => {
      throw new Error('connection string mongodb://secret');
    });
    const res = await client.get(`/businesses/${id}`).expect(500);
    spy.mockRestore();
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });

  it('documents every route', async () => {
    const { body } = await api.get('/api/v1/openapi.json').expect(200);
    expect(body.openapi).toBe('3.1.0');
    const invite = body.paths['/businesses/{businessId}/invitations'].post;
    expect(invite.requestBody.content['application/json'].schema.required).toEqual([
      'email',
      'role',
    ]);
    expect(invite.security).toEqual([{ session: [], csrf: [] }]);
    expect(body.paths['/auth/login'].post.security).toEqual([]);
  });
});

describe('environment validation', () => {
  const valid = {
    MONGODB_URI: 'mongodb://localhost/x',
    SESSION_SECRET: 's'.repeat(32),
    WEB_ORIGIN: 'https://kasuwa.example/',
  };

  it('normalises the web origin and treats blanks as unset', () => {
    const env = loadEnv({ ...valid, PORT: '' });
    expect(env).toMatchObject({ WEB_ORIGIN: 'https://kasuwa.example', PORT: 4000 });
  });

  it('rejects unsafe production settings without printing values', () => {
    const load = () =>
      loadEnv({
        ...valid,
        NODE_ENV: 'production',
        WEB_ORIGIN: 'http://x.example',
        SESSION_SECRET: 'tiny',
      });
    expect(load).toThrow(/SESSION_SECRET/);
    expect(load).not.toThrow(/tiny/);
    const insecure = { ...valid, NODE_ENV: 'production', WEB_ORIGIN: 'http://x.example' };
    expect(() => loadEnv(insecure)).toThrow(/EMAIL_PROVIDER[\s\S]*WEB_ORIGIN/);
  });
});
