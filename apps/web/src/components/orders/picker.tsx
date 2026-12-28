'use client';

import { useState, type ReactNode } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { TextField } from '@/components/ui/field';
import { useDebounced } from '@/hooks/use-debounced';
import { usePages } from '@/hooks/use-pages';

interface Props<T> {
  label: string;
  placeholder: string;
  resource: 'customers' | 'products';
  empty: ReactNode;
  children: (item: T) => ReactNode;
}

/** A search box with a short list of results. The results decide what can be clicked. */
export function Picker<T extends { id: string }>({
  label,
  placeholder,
  resource,
  empty,
  children,
}: Props<T>) {
  const { business } = useBusiness();
  const [search, setSearch] = useState('');
  const { items, error } = usePages<T>(business.id, resource, {
    search: useDebounced(search.trim()),
    limit: '8',
  });
  return (
    <div>
      <TextField
        label={label}
        type="search"
        placeholder={placeholder}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        error={error?.message}
      />
      <ul
        aria-label={`${label} results`}
        className="divide-line border-line mt-2 divide-y rounded-lg border"
      >
        {items?.map((item) => (
          <li key={item.id}>{children(item)}</li>
        ))}
        {items?.length === 0 && <li className="text-muted p-3 text-sm">{empty}</li>}
      </ul>
    </div>
  );
}
