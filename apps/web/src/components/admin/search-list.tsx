'use client';

import type { ReactNode } from 'react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { LoadError, Skeleton } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { useDebounced } from '@/hooks/use-debounced';
import { useList } from '@/hooks/use-pages';

interface Props<T> {
  resource: string;
  filters?: Record<string, string>;
  /** Shows a search field with this label. */
  searchLabel?: string;
  children: (item: T) => ReactNode;
}

export function AdminList<T extends { id: string }>({
  resource,
  filters = {},
  searchLabel,
  children,
}: Props<T>) {
  const [search, setSearch] = useState('');
  const applied = useDebounced(search);
  const list = useList<T>(
    ['platform', resource],
    `/platform/${resource}`,
    { ...filters, search: applied },
    true,
  );
  return (
    <div className="space-y-4">
      {searchLabel && (
        <div className="max-w-md">
          <TextField
            label={searchLabel}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      )}
      {list.error && <LoadError error={list.error} retry={() => void list.refetch()} />}
      {!list.items && !list.error && <Skeleton className="h-48" />}
      {list.items?.length === 0 && <p className="text-muted">Nothing found.</p>}
      {list.items && list.items.length > 0 && (
        <ul className="border-line divide-line bg-surface divide-y rounded-xl border">
          {list.items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3.5"
            >
              {children(item)}
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <Button
          variant="outline"
          size="sm"
          pending={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          Show more
        </Button>
      )}
    </div>
  );
}
