'use client';

import type { SessionStateDto } from '@kasuwa/shared-types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, setCsrfToken } from '@/lib/api';

export const SESSION_KEY = ['session'];

/** `data` is null when signed out and undefined while loading. */
export function useSession() {
  return useQuery({
    queryKey: SESSION_KEY,
    queryFn: async (): Promise<SessionStateDto | null> => {
      try {
        const session = await api<SessionStateDto>('GET', '/auth/session');
        setCsrfToken(session.csrfToken);
        return session;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: 60_000,
  });
}

export function useSessionActions() {
  const client = useQueryClient();
  return {
    /** Clears cached data first, so nothing from a previous account stays visible. */
    start: (session: SessionStateDto) => {
      client.clear();
      setCsrfToken(session.csrfToken);
      client.setQueryData(SESSION_KEY, session);
    },
    end: () => {
      client.clear();
      setCsrfToken(null);
      client.setQueryData(SESSION_KEY, null);
    },
    refresh: () => client.invalidateQueries({ queryKey: SESSION_KEY }),
  };
}
