'use client';

import type { SessionStateDto } from '@kasuwa/shared-types';
import Link from 'next/link';
import { notFound, usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { TwoFactorPanel } from '@/components/account/two-factor';
import { StaffContext } from '@/components/admin/parts';
import { SessionGate } from '@/components/dashboard/session-gate';
import { cn } from '@/lib/utils';

const NAVIGATION = [
  ['Overview', '/admin'],
  ['Businesses', '/admin/businesses'],
  ['Invoices', '/admin/invoices'],
  ['Users', '/admin/users'],
  ['Plans', '/admin/plans'],
  ['Settings', '/admin/settings'],
  ['Log', '/admin/audit'],
] as const;

function Area({ user, children }: { user: SessionStateDto['user']; children: ReactNode }) {
  const pathname = usePathname();
  if (!user.platformRole) notFound();
  return (
    <StaffContext value={user}>
      <header className="bg-ink text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-8">
          <p className="font-bold">KASUWA AI administration</p>
          <p className="text-sm">
            {user.name} ({user.platformRole}) ·{' '}
            <Link href="/dashboard" className="underline">
              My workspace
            </Link>
          </p>
        </div>
        <nav aria-label="Administration" className="mx-auto max-w-6xl overflow-x-auto px-2 sm:px-6">
          <ul className="flex text-sm font-medium">
            {NAVIGATION.map(([label, href]) => {
              const active = href === '/admin' ? pathname === href : pathname.startsWith(href);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'block border-b-3 px-3 py-2.5 focus-visible:-outline-offset-2 focus-visible:outline-white',
                      active ? 'border-accent' : 'hover:border-muted border-transparent',
                    )}
                  >
                    {label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 sm:px-8">
        {user.twoFactor ? (
          children
        ) : (
          <TwoFactorPanel>
            <p className="text-sm">
              The administration reaches all businesses, so it opens only with two-step sign-in.
            </p>
          </TwoFactorPanel>
        )}
      </main>
    </StaffContext>
  );
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <SessionGate>{({ user }) => <Area user={user}>{children}</Area>}</SessionGate>;
}
