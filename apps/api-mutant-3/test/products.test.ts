import type { ProductDto } from '@kasuwa/shared-types';
import { describe, expect, it } from 'vitest';
import { StockMovementModel } from '../src/modules/products/product.model.js';
import { addMember, createBusiness, createProduct, productInput, signUp } from './harness.js';

async function setup() {
  const owner = await signUp('owner@example.com', 'Owner');
  const id = await createBusiness(owner);
  return { owner, id, base: `/businesses/${id}/products` };
}
const variantOf = (product: ProductDto) => product.variants[0]?.id ?? '';

describe('products', () => {
  it('creates, finds, updates, archives and restores', async () => {
    const { owner, id, base } = await setup();
    const product = await createProduct(owner, id, {
      attributes: [{ name: 'Fabric', value: 'Cotton' }],
      variants: [
        { name: 'Small', sku: 'A-S', price: 1000, salePrice: 900, quantity: 1 },
        { name: 'Large', sku: 'A-L', price: 1200, quantity: 0 },
      ],
    });
    expect(product.variants.map((v) => v.name)).toEqual(['Small', 'Large']);
    const count = async (query: string) =>
      ((await owner.get(`${base}?${query}`).expect(200)).body.data.items as unknown[]).length;
    expect(await count('search=ankara')).toBe(1);
    expect(await count('search=a-l')).toBe(1);
    expect(await count('search=nothing')).toBe(0);

    const updated = await owner.patch(`${base}/${product.id}`, { description: 'New' }).expect(200);
    expect(updated.body.data).toMatchObject({
      description: 'New',
      category: 'Dresses',
      attributes: [{ name: 'Fabric', value: 'Cotton' }],
    });
    await owner.post(`${base}/${product.id}/archive`).expect(200);
    expect(await count('')).toBe(0);
    expect(await count('status=archived')).toBe(1);
    await owner.post(`${base}/${product.id}/restore`).expect(200);
    expect(await count('')).toBe(1);
  });

  it('rejects amounts that are not whole, positive or sensible', async () => {
    const { owner, base } = await setup();
    const variant = productInput.variants[0];
    const create = (change: object) =>
      owner.post(base, { ...productInput, variants: [{ ...variant, ...change }] });
    await create({ price: 10.5 }).expect(400);
    await create({ price: -1 }).expect(400);
    await create({ price: '100' }).expect(400);
    await create({ salePrice: variant?.price }).expect(400);
    await create({ quantity: -1 }).expect(400);
    await owner.post(base, { ...productInput, variants: [] }).expect(400);
  });

  it('keeps SKUs unique, leaving nothing behind when creation fails', async () => {
    const { owner, id, base } = await setup();
    await createProduct(owner, id);
    await owner.post(base, { ...productInput, name: 'Copy' }).expect(409);
    const list = await owner.get(base).expect(200);
    expect(list.body.data.items).toHaveLength(1);
  });

  it('checks the sale price against the stored price', async () => {
    const { owner, id, base } = await setup();
    const product = await createProduct(owner, id);
    const path = `${base}/${product.id}/variants/${variantOf(product)}`;
    await owner.patch(path, { salePrice: 1_500_000 }).expect(400);
    await owner.patch(path, { salePrice: 1_000_000 }).expect(200);
    await owner.patch(path, { price: 900_000 }).expect(400);
    const res = await owner.get(`${base}/${product.id}`).expect(200);
    expect(res.body.data.variants[0]).toMatchObject({ price: 1_500_000, salePrice: 1_000_000 });
    await owner.patch(path, { quantity: 999 }).expect(400);
  });

  it('explains every stock change and never goes below zero', async () => {
    const { owner, id, base } = await setup();
    const product = await createProduct(owner, id);
    const stock = (change: number) =>
      owner.post(`${base}/${product.id}/variants/${variantOf(product)}/stock`, {
        change,
        reason: 'Stock count',
      });
    await stock(5).expect(200);
    expect((await stock(-16).expect(409)).body.error.code).toBe('OUT_OF_STOCK');
    const results = await Promise.all([stock(-10), stock(-10)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);

    const movements = await StockMovementModel.find({ businessId: id }).lean();
    expect(movements.reduce((sum, m) => sum + m.change, 0)).toBe(5);
    const res = await owner.get(`${base}/${product.id}`).expect(200);
    expect(res.body.data.variants[0].quantity).toBe(5);
  });

  it('imports rows and reports bad ones', async () => {
    const { owner, base } = await setup();
    const rows = [
      { name: 'Bag', price: 500_000, quantity: 3, sku: 'B1' },
      { name: 'Shoe', price: 'free', quantity: 3 },
      { name: 'Bag two', price: 500_000, quantity: 3, sku: 'B1' },
    ];
    const res = await owner.post(`${base}/import`, { rows }).expect(200);
    expect(res.body.data).toMatchObject({ created: 1, errors: [{ row: 2 }, { row: 3 }] });
  });

  it('locks the currency once there are prices', async () => {
    const { owner, id } = await setup();
    await owner.patch(`/businesses/${id}`, { country: 'GH' }).expect(200);
    await createProduct(owner, id);
    await owner.patch(`/businesses/${id}`, { country: 'NG' }).expect(409);
    await owner.patch(`/businesses/${id}`, { country: 'GH', city: 'Accra' }).expect(200);
  });

  it('lets sales agents read but not change products', async () => {
    const { owner, id, base } = await setup();
    const product = await createProduct(owner, id);
    const { client } = await addMember(owner, id, 'agent@example.com', 'sales_agent');
    await client.get(`${base}/${product.id}`).expect(200);
    await client.patch(`${base}/${product.id}`, { name: 'Cheap' }).expect(403);
    await client
      .patch(`${base}/${product.id}/variants/${variantOf(product)}`, { price: 1 })
      .expect(403);
  });
});
