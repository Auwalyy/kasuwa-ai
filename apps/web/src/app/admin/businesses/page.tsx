'use client';

import type { PlatformBusinessDto } from '@kasuwa/shared-types';
import Link from 'next/link';
import { AdminList } from '@/components/admin/search-list';
import { Badge, PageHeader } from '@/components/ui/list';
import { formatDate } from '@/lib/utils';

export default function BusinessesPage() {
  return (
    <>
      <PageHeader title="Businesses" />
      <AdminList<PlatformBusinessDto>
        resource="businesses"
        searchLabel="Search by name or email address of the owner"
      >
        {(b) => (
          <>
            <div className="min-w-0">
              <Link href={`/admin/businesses/${b.id}`} className="font-semibold underline">
                {b.name}
              </Link>
              <p className="text-muted text-sm break-words">
                {b.owners.map((o) => o.email).join(', ')}
              </p>
            </div>
            <p className="text-muted flex items-center gap-3 text-sm">
              {b.suspendedAt && <Badge tone="bad">Suspended</Badge>}
              Since {formatDate(b.createdAt)}
            </p>
          </>
        )}
      </AdminList>
    </>
  );
}
