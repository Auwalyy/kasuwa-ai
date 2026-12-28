'use client';

import type { CustomerDto } from '@kasuwa/shared-types';
import type { LeadStatus } from '@kasuwa/validators';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { ImportCsv } from '@/components/dashboard/import-csv';
import { Button, buttonVariants } from '@/components/ui/button';
import { Notice } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { Badge, LinkList, PageHeader } from '@/components/ui/list';
import { useDebounced } from '@/hooks/use-debounced';
import { usePages } from '@/hooks/use-pages';
import { api } from '@/lib/api';
import { downloadCsv, toCsv } from '@/lib/csv';
import { LEAD_LABELS, toOptions } from '@/lib/labels';

const COLUMNS = ['name', 'phone', 'email', 'location'] as const;

export default function CustomersPage() {
  const { business, can } = useBusiness();
  const [search, setSearch] = useState('');
  const [leadStatus, setLeadStatus] = useState('');
  const filters = { search: useDebounced(search.trim()), leadStatus };
  const list = usePages<CustomerDto>(business.id, 'customers', filters);
  const base = `/dashboard/${business.id}/customers`;

  const exportAll = useMutation({
    mutationFn: () =>
      api<{ customers: CustomerDto[]; truncated: boolean }>(
        'POST',
        `/businesses/${business.id}/customers/export`,
      ),
    onSuccess: ({ customers }) =>
      downloadCsv(
        'customers.csv',
        toCsv([[...COLUMNS], ...customers.map((c) => COLUMNS.map((key) => c[key] ?? ''))]),
      ),
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Customers">
        {can('customers:manage') && (
          <Button
            variant="outline"
            size="sm"
            pending={exportAll.isPending}
            onClick={() => exportAll.mutate()}
          >
            Export
          </Button>
        )}
        {can('customers:write') && (
          <Link href={`${base}/new`} className={buttonVariants({ size: 'sm' })}>
            Add customer
          </Link>
        )}
      </PageHeader>
      {exportAll.error && <Notice tone="error">{exportAll.error.message}</Notice>}
      {exportAll.data?.truncated && (
        <Notice>Only the newest 10,000 customers were exported.</Notice>
      )}
      <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
        <TextField
          label="Search"
          type="search"
          placeholder="Name, phone or email"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <SelectField
          label="Status"
          options={[{ value: '', label: 'All' }, ...toOptions(LEAD_LABELS)]}
          value={leadStatus}
          onChange={(e) => setLeadStatus(e.target.value)}
        />
      </div>
      <LinkList
        list={list}
        href={(c) => `${base}/${c.id}`}
        empty={search || leadStatus ? 'No customers match.' : 'No customers yet.'}
      >
        {(c) => (
          <>
            <span className="min-w-0">
              <span className="block truncate font-medium">{c.name}</span>
              <span className="text-muted block truncate text-sm">
                {c.phone ?? c.email ?? 'No contact details'}
              </span>
            </span>
            <Badge tone={c.leadStatus === 'customer' ? 'good' : 'neutral'}>
              {LEAD_LABELS[c.leadStatus as LeadStatus]}
            </Badge>
          </>
        )}
      </LinkList>
      {can('customers:manage') && (
        <ImportCsv
          resource="customers"
          columns={[...COLUMNS]}
          toRow={(row) => Object.fromEntries(COLUMNS.map((key) => [key, row[key] ?? '']))}
        />
      )}
    </div>
  );
}
