'use client';

import type { ImportResultDto } from '@kasuwa/shared-types';
import { MAX_IMPORT_ROWS } from '@kasuwa/validators';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/feedback';
import { api } from '@/lib/api';
import { parseCsv } from '@/lib/csv';

interface Props {
  resource: 'customers' | 'products';
  columns: string[];
  toRow: (row: Record<string, string>) => object;
}

export function ImportCsv({ resource, columns, toRow }: Props) {
  const { business } = useBusiness();
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > 900_000)
        throw new Error('The file is too large. Split it into smaller files.');
      const rows = parseCsv(await file.text());
      if (rows.length === 0) throw new Error('The file has no rows below its header.');
      if (rows.length > MAX_IMPORT_ROWS) {
        throw new Error(
          `Import up to ${MAX_IMPORT_ROWS} rows at a time. This file has ${rows.length}.`,
        );
      }
      const path = `/businesses/${business.id}/${resource}/import`;
      return api<ImportResultDto>('POST', path, { rows: rows.map(toRow) });
    },
    onSettled: () => client.invalidateQueries({ queryKey: [resource, business.id] }),
  });
  const { data, error } = upload;

  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold">Import from a CSV file</summary>
      <div className="mt-3 space-y-3">
        <p className="text-muted">
          The first line must name the columns: {columns.join(', ')}. Only name
          {resource === 'products' && ', price and quantity are'}
          {resource === 'customers' && ' is'} required.
        </p>
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          aria-label="CSV file"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) upload.mutate(file);
            e.target.value = '';
          }}
        />
        <Button
          variant="outline"
          size="sm"
          pending={upload.isPending}
          onClick={() => input.current?.click()}
        >
          {upload.isPending ? 'Importing…' : 'Choose file'}
        </Button>
        {error && <Notice tone="error">{error.message}</Notice>}
        {data && (
          <Notice tone={data.errors.length > 0 ? 'error' : 'info'}>
            <p>
              {data.created} added, {data.errors.length} skipped.
            </p>
            {data.errors.length > 0 && (
              <ul className="mt-2 max-h-48 overflow-y-auto">
                {data.errors.map((e) => (
                  <li key={e.row}>
                    Row {e.row}: {e.message}
                  </li>
                ))}
              </ul>
            )}
          </Notice>
        )}
      </div>
    </details>
  );
}
