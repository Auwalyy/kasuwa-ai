import { describe, expect, it } from 'vitest';
import { CustomerNoteModel } from '../src/modules/customers/customer.model.js';
import { normalizePhone } from '../src/utils/phone.js';
import { addMember, createBusiness, createCustomer, signUp } from './harness.js';

async function setup() {
  const owner = await signUp('owner@example.com', 'Owner');
  const id = await createBusiness(owner);
  return { owner, id, base: `/businesses/${id}/customers` };
}

describe('phone numbers', () => {
  it.each([
    ['0803 123 4567', '+2348031234567'],
    ['+234 803 123 4567', '+2348031234567'],
    ['+234 (0) 803-123-4567', '+2348031234567'],
    ['002348031234567', '+2348031234567'],
    ['2348031234567', '+2348031234567'],
    ['8031234567', '+2348031234567'],
    ['+44 20 7946 0958', '+442079460958'],
    ['12', null],
    ['0803abc4567', null],
  ])('%s becomes %s', (input, expected) => {
    expect(normalizePhone(input, 'NG')).toBe(expected);
  });
});

describe('customers', () => {
  it('recognises the same person however the phone or email is written', async () => {
    const { owner, base, id } = await setup();
    const customer = await createCustomer(owner, id, { email: 'Zainab@Example.com' });
    expect(customer).toMatchObject({
      phone: '+2348031234567',
      email: 'zainab@example.com',
      leadStatus: 'new',
    });
    await owner.post(base, { name: 'Z', phone: '+234 803 123 4567' }).expect(409);
    await owner.post(base, { name: 'Z', email: 'ZAINAB@example.com' }).expect(409);
    // People without contact details are not duplicates of each other.
    await owner.post(base, { name: 'Walk-in', phone: '' }).expect(201);
    await owner.post(base, { name: 'Walk-in' }).expect(201);

    const both = await Promise.all([
      owner.post(base, { name: 'A', phone: '08099999999' }),
      owner.post(base, { name: 'B', phone: '08099999999' }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('searches safely, filters and paginates', async () => {
    const { owner, base, id } = await setup();
    await createCustomer(owner, id, { tags: ['VIP'], leadStatus: 'qualified' });
    await createCustomer(owner, id, { name: 'Musa (Lagos)', phone: '08020000000' });
    const names = async (query: string) =>
      ((await owner.get(`${base}?${query}`).expect(200)).body.data.items as { name: string }[]).map(
        (c) => c.name,
      );
    expect(await names('search=zain')).toEqual(['Zainab']);
    expect(await names('search=0803%20123%204567')).toEqual(['Zainab']);
    expect(await names('search=(lagos)')).toEqual(['Musa (Lagos)']);
    expect(await names('search=.*')).toEqual([]);
    expect(await names('tag=vip&leadStatus=qualified')).toEqual(['Zainab']);
    const first = await owner.get(`${base}?limit=1`).expect(200);
    expect(await names(`limit=1&cursor=${first.body.data.nextCursor}`)).toEqual(['Zainab']);
  });

  it('updates only the fields that were sent', async () => {
    const { owner, base, id } = await setup();
    const { id: customerId } = await createCustomer(owner, id, {
      tags: ['vip'],
      language: 'ha',
      leadStatus: 'qualified',
    });
    const res = await owner.patch(`${base}/${customerId}`, { location: 'Kano' }).expect(200);
    expect(res.body.data).toMatchObject({
      location: 'Kano',
      tags: ['vip'],
      language: 'ha',
      leadStatus: 'qualified',
      phone: '+2348031234567',
    });
    await owner.patch(`${base}/${customerId}`, { phone: '12' }).expect(400);
  });

  it('keeps notes with their author, and erases them with the customer', async () => {
    const { owner, base, id } = await setup();
    const { id: customerId } = await createCustomer(owner, id);
    await owner.post(`${base}/${customerId}/notes`, { text: 'Prefers blue' }).expect(201);
    const notes = await owner.get(`${base}/${customerId}/notes`).expect(200);
    expect(notes.body.data).toMatchObject([{ text: 'Prefers blue', authorName: 'Owner' }]);
    await owner.delete(`${base}/${customerId}`).expect(200);
    await owner.get(`${base}/${customerId}`).expect(404);
    await owner.post(`${base}/${customerId}/notes`, { text: 'Late' }).expect(404);
    expect(await CustomerNoteModel.countDocuments({ businessId: id })).toBe(0);
  });

  it('imports good rows, reports bad ones and records the export', async () => {
    const { owner, base, id } = await setup();
    const rows = [
      { name: 'One', phone: '08011111111' },
      { name: '', phone: '08022222222' },
      { name: 'Repeat', phone: '+2348011111111' },
      { name: 'Two', email: 'two@example.com' },
    ];
    const res = await owner.post(`${base}/import`, { rows }).expect(200);
    expect(res.body.data.created).toBe(2);
    expect((res.body.data.errors as { row: number }[]).map((e) => e.row)).toEqual([2, 3]);

    const exported = await owner.post(`${base}/export`).expect(200);
    expect(exported.body.data.customers).toHaveLength(2);
    const logs = await owner.get(`/businesses/${id}/audit-logs?limit=2`).expect(200);
    expect((logs.body.data.items as { action: string }[]).map((l) => l.action)).toEqual([
      'customers.exported',
      'customers.imported',
    ]);
  });

  it('accepts a full-size import, although other requests are limited to 100 kB', async () => {
    const { owner, base } = await setup();
    const rows = Array.from({ length: 500 }, () => ({ name: 'x'.repeat(300) }));
    const res = await owner.post(`${base}/import`, { rows }).expect(200);
    expect(res.body.data.errors).toHaveLength(500);
    await owner.post(base, { name: 'x'.repeat(150_000) }).expect(413);
  });

  it('limits import, export and deletion to managers', async () => {
    const { owner, base, id } = await setup();
    const customer = await createCustomer(owner, id);
    const { client } = await addMember(owner, id, 'agent@example.com', 'sales_agent');
    await client.patch(`${base}/${customer.id}`, { name: 'Zainab B' }).expect(200);
    await client.post(`${base}/export`).expect(403);
    await client.post(`${base}/import`, { rows: [{ name: 'X' }] }).expect(403);
    await client.delete(`${base}/${customer.id}`).expect(403);
  });
});
