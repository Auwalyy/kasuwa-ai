'use client';

import type { Page } from '@kasuwa/shared-types';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** Loads a list endpoint page by page. Empty filters are left out of the request. */
export function useList<T>(
  queryKey: string[],
  path: string,
  filters: Record<string, string> = {},
  /** Shows the old rows until the new ones arrive. For rows with dialogs, which would close. */
  keepRows = false,
) {
  const query = useInfiniteQuery({
    queryKey: [...queryKey, filters],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
      if (pageParam) params.set('cursor', pageParam);
      return api<Page<T>>('GET', `${path}?${params}`);
    },
    ...(keepRows && { placeholderData: keepPreviousData }),
    initialPageParam: '',
    getNextPageParam: (page) => page.nextCursor,
  });
  return { ...query, items: query.data?.pages.flatMap((page) => page.items) };
}

/** The same for a list of one business. */
export const usePages = <T>(
  businessId: string,
  resource: string,
  filters: Record<string, string>,
) => useList<T>([resource, businessId], `/businesses/${businessId}/${resource}`, filters);
