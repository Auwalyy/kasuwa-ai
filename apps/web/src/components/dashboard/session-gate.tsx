'use client';

import type { SessionStateDto } from '@kasuwa/shared-types';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { LoadError, Skeleton } from '@/components/ui/feedback';
import { useSession } from '@/hooks/use-session';

/** A convenience redirect only. The API enforces access to all data. */
export function SessionGate({ children }: { children: (session: SessionStateDto) => ReactNode }) {
  const { data, error, refetch } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (data === null) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [data, pathname, router]);

  if (data) return children(data);
  return (
    <div className="mx-auto max-w-md space-y-4 p-10">
      {error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : (
        <>
          <span role="status" className="sr-only">
            Loading your workspace
          </span>
          <Skeleton className="h-8 w-1/2" />
          <Skeleton className="h-32" />
        </>
      )}
    </div>
  );
}
