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

  /**
   * The session is updated in place, because clearing the whole cache would detach the components
   * that are watching it. Everything else is dropped so that no data survives an account change.
   */
  function replace(session: SessionStateDto | null) {
    setCsrfToken(session?.csrfToken ?? null);
    void client.cancelQueries({ queryKey: SESSION_KEY });
    client.setQueryData(SESSION_KEY, session);
    client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== SESSION_KEY[0] });
  }

  return {
    start: (session: SessionStateDto) => replace(session),
    end: () => replace(null),
    refresh: () => client.invalidateQueries({ queryKey: SESSION_KEY }),
  };
}
