'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { BusinessContext } from '@/components/dashboard/business-context';
import { SessionGate } from '@/components/dashboard/session-gate';
import { DashboardShell } from '@/components/dashboard/shell';
import { buttonVariants } from '@/components/ui/button';

export default function BusinessLayout({ children }: { children: ReactNode }) {
  const { businessId } = useParams<{ businessId: string }>();
  return (
    <SessionGate>
      {(session) => {
        const current = session.businesses.find((b) => b.business.id === businessId);
        if (!current) {
          return (
            <main className="mx-auto max-w-md px-6 py-24 text-center">
              <h1 className="text-2xl font-bold">You do not have access to this business</h1>
              <p className="text-muted mt-2 mb-6">
                Ask an owner for an invitation, or open one of your own businesses.
              </p>
              <Link href="/dashboard" className={buttonVariants()}>
                Open my dashboard
              </Link>
            </main>
          );
        }
        return (
          // The key resets forms and other local state when switching business.
          <BusinessContext key={businessId} value={{ ...current, session }}>
            <DashboardShell session={session} current={current}>
              {children}
            </DashboardShell>
          </BusinessContext>
        );
      }}
    </SessionGate>
  );
}
