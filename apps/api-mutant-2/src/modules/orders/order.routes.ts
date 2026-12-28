import {
  createOrderSchema,
  orderQuerySchema,
  orderReasonSchema,
  recordPaymentSchema,
  updateFulfilmentSchema,
} from '@kasuwa/validators';
import type { ApiRouter } from '../../http/route.js';
import * as orders from './order.service.js';

export function orderRoutes(api: ApiRouter) {
  const base = '/businesses/:businessId/orders' as const;
  const one = `${base}/:orderId` as const;

  api.tenant(
    'get',
    '/businesses/:businessId/sales-summary',
    'orders:read',
    { summary: 'Sales figures for the last 30 days' },
    ({ tenant }) => orders.getSalesSummary(tenant),
  );
  api.tenant(
    'get',
    base,
    'orders:read',
    { summary: 'Filter orders, newest first', query: orderQuerySchema },
    ({ tenant, query }) => orders.listOrders(tenant, query),
  );
  api.tenant(
    'post',
    base,
    'orders:write',
    {
      summary: 'Create an order and reserve its stock. Safe to retry with the same idempotencyKey.',
      body: createOrderSchema,
      status: 201,
    },
    ({ auth, tenant, body }) => orders.createOrder(tenant, auth.user, body),
  );
  api.tenant(
    'get',
    one,
    'orders:read',
    { summary: 'Get an order with its history' },
    ({ tenant, id }) => orders.getOrder(tenant, id('orderId')),
  );
  api.tenant(
    'post',
    `${one}/fulfilment`,
    'orders:write',
    { summary: 'Mark an order as shipped or delivered', body: updateFulfilmentSchema },
    ({ auth, tenant, id, body }) =>
      orders.updateFulfilment(tenant, auth.user, id('orderId'), body.status),
  );
  api.tenant(
    'post',
    `${one}/cancel`,
    'orders:write',
    { summary: 'Cancel an unpaid or refunded order and return its stock', body: orderReasonSchema },
    ({ auth, tenant, id, body }) =>
      orders.cancelOrder(tenant, auth.user, id('orderId'), body.reason),
  );
  api.tenant(
    'post',
    `${one}/payment`,
    'payments:record',
    { summary: 'Record full payment received outside a provider', body: recordPaymentSchema },
    ({ auth, tenant, id, body }) => orders.recordPayment(tenant, auth.user, id('orderId'), body),
  );
  api.tenant(
    'post',
    `${one}/refund`,
    'payments:record',
    { summary: 'Record a full refund made outside a provider', body: orderReasonSchema },
    ({ auth, tenant, id, body }) =>
      orders.recordRefund(tenant, auth.user, id('orderId'), body.reason),
  );
}
