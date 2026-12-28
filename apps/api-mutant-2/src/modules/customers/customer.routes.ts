import {
  createCustomerSchema,
  customerNoteSchema,
  customerQuerySchema,
  importSchema,
  updateCustomerSchema,
} from '@kasuwa/validators';
import type { ApiRouter } from '../../http/route.js';
import * as customers from './customer.service.js';

export function customerRoutes(api: ApiRouter) {
  const base = '/businesses/:businessId/customers' as const;

  api.tenant(
    'get',
    base,
    'customers:read',
    { summary: 'Search customers, newest first', query: customerQuerySchema },
    ({ tenant, query }) => customers.listCustomers(tenant, query),
  );
  api.tenant(
    'post',
    base,
    'customers:write',
    { summary: 'Add a customer', body: createCustomerSchema, status: 201 },
    ({ tenant, body }) => customers.createCustomer(tenant, body),
  );
  api.tenant(
    'post',
    `${base}/import`,
    'customers:manage',
    { summary: 'Import customers', body: importSchema },
    ({ auth, tenant, body }) => customers.importCustomers(tenant, auth.user, body),
  );
  // POST, because it writes an audit entry and must not be triggered by a link.
  api.tenant(
    'post',
    `${base}/export`,
    'customers:manage',
    { summary: 'Export all customers' },
    ({ auth, tenant }) => customers.exportCustomers(tenant, auth.user),
  );
  api.tenant(
    'get',
    `${base}/:customerId`,
    'customers:read',
    { summary: 'Get a customer' },
    ({ tenant, id }) => customers.getCustomer(tenant, id('customerId')),
  );
  api.tenant(
    'patch',
    `${base}/:customerId`,
    'customers:write',
    { summary: 'Update a customer', body: updateCustomerSchema },
    ({ tenant, id, body }) => customers.updateCustomer(tenant, id('customerId'), body),
  );
  api.tenant(
    'delete',
    `${base}/:customerId`,
    'customers:manage',
    { summary: 'Erase a customer and anonymise their orders' },
    ({ auth, tenant, id }) => customers.deleteCustomer(tenant, auth.user, id('customerId')),
  );
  api.tenant(
    'get',
    `${base}/:customerId/notes`,
    'customers:read',
    { summary: 'List the latest 100 notes about a customer' },
    ({ tenant, id }) => customers.listNotes(tenant, id('customerId')),
  );
  api.tenant(
    'post',
    `${base}/:customerId/notes`,
    'customers:write',
    { summary: 'Add a note about a customer', body: customerNoteSchema, status: 201 },
    ({ auth, tenant, id, body }) =>
      customers.addNote(tenant, auth.user, id('customerId'), body.text),
  );
}
