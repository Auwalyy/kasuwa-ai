'use client';

import type { ProductDto } from '@kasuwa/shared-types';
import Link from 'next/link';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { ImportCsv } from '@/components/dashboard/import-csv';
import { StockCheck } from '@/components/products/stock-check';
import { buttonVariants } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/field';
import { Badge, LinkList, PageHeader } from '@/components/ui/list';
import { useDebounced } from '@/hooks/use-debounced';
import { usePages } from '@/hooks/use-pages';
import { formatMoney, parseMoney } from '@/lib/money';

function priceRange({ variants }: ProductDto, currency: string) {
  const prices = variants.map((v) => v.salePrice ?? v.price);
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  return low === high
    ? formatMoney(low, currency)
    : `${formatMoney(low, currency)} to ${formatMoney(high, currency)}`;
}

const toImportRow = (row: Record<string, string>) => ({
  name: row.name ?? '',
  description: row.description ?? '',
  category: row.category ?? '',
  sku: row.sku ?? '',
  // Text that is not an amount is sent as it is, so that the server reports the row.
  price: parseMoney(row.price ?? '') ?? row.price,
  quantity: row.quantity ? Number(row.quantity) : undefined,
});

export default function ProductsPage() {
  const { business, can } = useBusiness();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active');
  const list = usePages<ProductDto>(business.id, 'products', {
    search: useDebounced(search.trim()),
    status,
  });
  const base = `/dashboard/${business.id}/products`;
  return (
    <div className="space-y-6">
      <PageHeader title="Products">
        {can('products:write') && (
          <Link href={`${base}/new`} className={buttonVariants({ size: 'sm' })}>
            Add product
          </Link>
        )}
      </PageHeader>
      <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
        <TextField
          label="Search"
          type="search"
          placeholder="Name, category or SKU"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <SelectField
          label="Show"
          options={[
            { value: 'active', label: 'For sale' },
            { value: 'archived', label: 'Archived' },
          ]}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        />
      </div>
      <LinkList
        list={list}
        href={(p) => `${base}/${p.id}`}
        empty={search || status === 'archived' ? 'No products match.' : 'No products yet.'}
      >
        {(product) => {
          const stock = product.variants.reduce((sum, v) => sum + v.quantity, 0);
          return (
            <>
              <span className="min-w-0">
                <span className="block truncate font-medium">{product.name}</span>
                <span className="text-muted block text-sm">
                  {priceRange(product, business.currency)}
                </span>
              </span>
              <Badge tone={stock > 0 ? 'neutral' : 'bad'}>
                {stock > 0 ? `${stock} in stock` : 'Out of stock'}
              </Badge>
            </>
          );
        }}
      </LinkList>
      {can('products:write') && <StockCheck />}
      {can('products:write') && (
        <ImportCsv
          resource="products"
          columns={['name', 'price', 'quantity', 'sku', 'category', 'description']}
          toRow={toImportRow}
        />
      )}
    </div>
  );
}
