'use client';

import type { PlatformUserDto } from '@kasuwa/shared-types';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { ReasonDialog, useIsAdmin } from '@/components/admin/parts';
import { AdminList } from '@/components/admin/search-list';
import { Badge, PageHeader } from '@/components/ui/list';
import { formatDate } from '@/lib/utils';

export default function UsersPage() {
  const isAdmin = useIsAdmin();
  const client = useQueryClient();
  return (
    <>
      <PageHeader title="Users" />
      <AdminList<PlatformUserDto> resource="users" searchLabel="Search by name or email address">
        {(u) => {
          const isDisabled = u.disabledAt !== null;
          return (
            <>
              <div className="min-w-0 text-sm">
                <p className="font-semibold">{u.name}</p>
                <p className="break-all">{u.email}</p>
                <p className="text-muted">
                  Since {formatDate(u.createdAt)}
                  {u.businesses.map((b) => (
                    <span key={b.id}>
                      {' · '}
                      <Link href={`/admin/businesses/${b.id}`} className="underline">
                        {b.name}
                      </Link>{' '}
                      ({b.role.replace('_', ' ')})
                    </span>
                  ))}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {u.platformRole && <Badge>Staff: {u.platformRole}</Badge>}
                {!u.emailVerified && <Badge>Email not confirmed</Badge>}
                {isDisabled && <Badge tone="bad">Disabled</Badge>}
                {isAdmin && !u.platformRole && (
                  <ReasonDialog
                    key={String(isDisabled)}
                    label={isDisabled ? 'Enable' : 'Disable'}
                    danger={!isDisabled}
                    title={isDisabled ? `Enable ${u.name} again?` : `Disable ${u.name}?`}
                    description={
                      isDisabled
                        ? 'The person can sign in again.'
                        : 'The person is signed out everywhere and cannot sign in. Their businesses keep working for others.'
                    }
                    path={`/platform/users/${u.id}/${isDisabled ? 'enable' : 'disable'}`}
                    onDone={() => client.invalidateQueries({ queryKey: ['platform', 'users'] })}
                  />
                )}
              </div>
            </>
          );
        }}
      </AdminList>
    </>
  );
}
