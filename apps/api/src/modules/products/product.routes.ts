import {
  adjustStockSchema,
  createProductSchema,
  createVariantSchema,
  importSchema,
  productQuerySchema,
  updateProductSchema,
  updateVariantSchema,
} from '@kasuwa/validators';
import type { ApiRouter } from '../../http/route.js';
import * as products from './product.service.js';

export function productRoutes(api: ApiRouter) {
  const base = '/businesses/:businessId/products' as const;
  const one = `${base}/:productId` as const;

  api.tenant(
    'get',
    base,
    'products:read',
    { summary: 'Search products, newest first', query: productQuerySchema },
    ({ tenant, query }) => products.listProducts(tenant, query),
  );
  api.tenant(
    'post',
    base,
    'products:write',
    { summary: 'Add a product with its variants', body: createProductSchema, status: 201 },
    ({ auth, tenant, body }) => products.createProduct(tenant, auth.user, body),
  );
  api.tenant(
    'post',
    `${base}/import`,
    'products:write',
    { summary: 'Import products with one variant each', body: importSchema },
    ({ auth, tenant, body }) => products.importProducts(tenant, auth.user, body),
  );
  api.tenant('get', one, 'products:read', { summary: 'Get a product' }, ({ tenant, id }) =>
    products.getProduct(tenant, id('productId')),
  );
  api.tenant(
    'patch',
    one,
    'products:write',
    { summary: 'Update product details', body: updateProductSchema },
    ({ auth, tenant, id, body }) =>
      products.updateProduct(tenant, auth.user, id('productId'), body),
  );
  api.tenant(
    'post',
    `${one}/archive`,
    'products:write',
    { summary: 'Stop selling a product' },
    ({ auth, tenant, id }) => products.archiveProduct(tenant, auth.user, id('productId')),
  );
  api.tenant(
    'post',
    `${one}/restore`,
    'products:write',
    { summary: 'Sell an archived product again' },
    ({ auth, tenant, id }) => products.restoreProduct(tenant, auth.user, id('productId')),
  );
  api.tenant(
    'post',
    `${one}/variants`,
    'products:write',
    { summary: 'Add a variant', body: createVariantSchema, status: 201 },
    ({ auth, tenant, id, body }) => products.addVariant(tenant, auth.user, id('productId'), body),
  );
  api.tenant(
    'patch',
    `${one}/variants/:variantId`,
    'products:write',
    { summary: "Update a variant's name, SKU or prices", body: updateVariantSchema },
    ({ auth, tenant, id, body }) =>
      products.updateVariant(tenant, auth.user, id('productId'), id('variantId'), body),
  );
  api.tenant(
    'post',
    `${one}/variants/:variantId/stock`,
    'products:write',
    { summary: 'Add or remove stock', body: adjustStockSchema },
    ({ auth, tenant, id, body }) =>
      products.adjustStock(tenant, auth.user, id('productId'), id('variantId'), body),
  );
  api.tenant(
    'get',
    '/businesses/:businessId/stock-check',
    'products:write',
    { summary: 'Compare every quantity with its recorded stock changes' },
    ({ tenant }) => products.checkStock(tenant),
  );
  api.tenant(
    'get',
    `${one}/stock-movements`,
    'products:read',
    { summary: 'List the latest 50 stock changes' },
    ({ tenant, id }) => products.listMovements(tenant, id('productId')),
  );
}
