'use client';

import type { Page } from '@kasuwa/shared-types';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** Loads a list endpoint page by page. Empty filters are left out of the request. */
export function usePages<T>(businessId: string, resource: string, filters: Record<string, string>) {
  const query = useInfiniteQuery({
    queryKey: [resource, businessId, filters],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
      if (pageParam) params.set('cursor', pageParam);
      return api<Page<T>>('GET', `/businesses/${businessId}/${resource}?${params}`);
    },
    initialPageParam: '',
    getNextPageParam: (page) => page.nextCursor,
  });
  return { ...query, items: query.data?.pages.flatMap((page) => page.items) };
}
