'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';
import { LoadError, Skeleton } from './feedback';

export function PageHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="min-w-0 text-2xl font-bold tracking-tight break-words">{title}</h1>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: 'good' | 'bad' | 'neutral';
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-block rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap',
        tone === 'good' && 'bg-brand-soft text-brand-strong',
        tone === 'bad' && 'bg-danger-soft text-danger',
        tone === 'neutral' && 'bg-line text-ink',
      )}
    >
      {children}
    </span>
  );
}

interface ListState<T> {
  items: T[] | undefined;
  error: Error | null;
  refetch: () => unknown;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => unknown;
}

interface Props<T> {
  list: ListState<T>;
  empty: ReactNode;
  href: (item: T) => string;
  children: (item: T) => ReactNode;
}

/** A paged list of links, with its loading, empty and error states. */
export function LinkList<T extends { id: string }>({ list, empty, href, children }: Props<T>) {
  const { items } = list;
  if (!items) {
    return list.error ? (
      <LoadError error={list.error} retry={() => void list.refetch()} />
    ) : (
      <Skeleton className="h-48" />
    );
  }
  if (items.length === 0) {
    return (
      <div className="border-line text-muted rounded-xl border border-dashed p-10 text-center">
        {empty}
      </div>
    );
  }
  return (
    <>
      <ul className="border-line divide-line bg-surface divide-y overflow-hidden rounded-xl border">
        {items.map((item) => (
          <li key={item.id}>
            <Link
              href={href(item)}
              className="hover:bg-canvas flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 py-3.5"
            >
              {children(item)}
            </Link>
          </li>
        ))}
      </ul>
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
    </>
  );
}
