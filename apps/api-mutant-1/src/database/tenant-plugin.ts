import { Schema, Types, type Query } from 'mongoose';

declare module 'mongoose' {
  interface QueryOptions {
    /** Explicit opt-out of tenant scoping. Each use must explain why it is safe. */
    crossTenant?: boolean;
  }
  interface AggregateOptions {
    crossTenant?: boolean;
  }
}

export class TenantScopeError extends Error {
  constructor(operation: string) {
    super(`${operation} on a tenant-owned collection without an exact businessId`);
    this.name = 'TenantScopeError';
  }
}

const QUERY_OPERATIONS = [
  'find',
  'findOne',
  'findOneAndUpdate',
  'findOneAndReplace',
  'findOneAndDelete',
  'updateOne',
  'updateMany',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'countDocuments',
  'distinct',
] as const;

/** Operators such as $ne or $in are rejected: they could match more than one tenant. */
function isExactId(value: unknown): boolean {
  return (
    value instanceof Types.ObjectId || (typeof value === 'string' && Types.ObjectId.isValid(value))
  );
}

/**
 * Makes a schema tenant-owned. This is a safety net under the membership check: a query that
 * forgets its businessId fails loudly instead of returning another business's data.
 */
export function tenantScoped(schema: Schema): void {
  schema.add({
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true, immutable: true },
  });

  schema.pre(
    [...QUERY_OPERATIONS],
    { query: true, document: false },
    function (this: Query<unknown, unknown>) {
      if (this.getOptions().crossTenant) return;
      if (!isExactId(this.getFilter().businessId)) {
        throw new TenantScopeError((this as unknown as { op: string }).op);
      }
    },
  );

  schema.pre('aggregate', function () {
    if (this.options.crossTenant) return;
    const first = this.pipeline()[0] as { $match?: { businessId?: unknown } } | undefined;
    // Aggregations do not cast, so a string id would silently match nothing: require an ObjectId.
    if (!(first?.$match?.businessId instanceof Types.ObjectId)) {
      throw new TenantScopeError('aggregate');
    }
  });

  schema.pre('bulkWrite', function () {
    throw new TenantScopeError('bulkWrite');
  });
  // estimatedDocumentCount cannot be filtered, so it always counts every tenant.
  schema.pre('estimatedDocumentCount', function () {
    throw new TenantScopeError('estimatedDocumentCount');
  });
}
