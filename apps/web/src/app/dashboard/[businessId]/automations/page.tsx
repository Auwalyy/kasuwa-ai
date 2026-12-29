'use client';

import type { AutomationDto } from '@kasuwa/shared-types';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useBusiness } from '@/components/dashboard/business-context';
import { buttonVariants } from '@/components/ui/button';
import { Notice, Panel } from '@/components/ui/feedback';
import { Badge, LinkList, PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';
import { RECIPES, TRIGGER_LABELS, formatDelay } from '@/lib/automations';

export default function AutomationsPage() {
  const { business, can } = useBusiness();
  const base = `/dashboard/${business.id}/automations`;
  const readable = can('automations:read');
  const automations = useQuery({
    queryKey: ['automations', business.id],
    queryFn: () => api<AutomationDto[]>('GET', `/businesses/${business.id}/automations`),
    enabled: readable,
  });
  if (!readable) {
    return (
      <div className="space-y-6">
        <PageHeader title="Automations" />
        <Notice>Your role does not include automations. Ask an owner or admin for access.</Notice>
      </div>
    );
  }
  const writable = can('automations:write');
  return (
    <div className="space-y-6">
      <PageHeader title="Automations">
        {writable && (
          <Link href={`${base}/new`} className={buttonVariants({ size: 'sm' })}>
            New automation
          </Link>
        )}
      </PageHeader>
      <LinkList
        list={{
          items: automations.data,
          error: automations.error,
          refetch: automations.refetch,
          hasNextPage: false,
          isFetchingNextPage: false,
          fetchNextPage: () => undefined,
        }}
        href={(a) => `${base}/${a.id}`}
        empty="No automations yet. Start with one of the ideas below."
      >
        {(a) => (
          <>
            <span className="min-w-0">
              <span className="block truncate font-medium">{a.name}</span>
              <span className="text-muted block text-sm">
                {TRIGGER_LABELS[a.trigger]}, {formatDelay(a.delayMinutes)}. In 30 days:{' '}
                {a.runs.succeeded} done, {a.runs.failed} failed
              </span>
            </span>
            <Badge tone={a.status === 'active' ? 'good' : 'neutral'}>
              {a.status === 'active' ? 'Active' : 'Paused'}
            </Badge>
          </>
        )}
      </LinkList>
      {writable && (
        <Panel
          title="Ideas"
          description="Choose one and change it as you like. Nothing is sent before you activate it."
        >
          <ul className="grid gap-3 sm:grid-cols-2">
            {Object.entries(RECIPES).map(([id, { about, draft }]) => (
              <li key={id}>
                <Link
                  href={`${base}/new?idea=${id}`}
                  className="border-line hover:bg-canvas block h-full rounded-lg border p-4"
                >
                  <span className="block font-semibold">{draft.name}</span>
                  <span className="text-muted mt-1 block text-sm">{about}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
