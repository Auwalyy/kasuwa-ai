'use client';

import type { PlatformHealthDto, PlatformOverviewDto } from '@kasuwa/shared-types';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Figures, Lines } from '@/components/reports/parts';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { Badge, PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';
import { STATE_LABELS, count } from '@/lib/billing';
import { formatCost, formatMoney } from '@/lib/money';
import { formatDateTime } from '@/lib/utils';

function Health() {
  const { data, error, refetch } = useQuery({
    queryKey: ['platform', 'health'],
    queryFn: () => api<PlatformHealthDto>('GET', '/platform/health'),
    refetchInterval: 60_000,
  });
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Skeleton className="h-64" />;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <Panel
        title="Services"
        description={`${data.environment}, running since ${formatDateTime(data.startedAt)}`}
      >
        <ul className="divide-line divide-y">
          {data.services.map(({ name, ok, status }) => (
            <li key={name} className="flex items-center justify-between gap-4 py-3">
              <span>
                {name}
                <span className="text-muted block text-sm">{status}</span>
              </span>
              <Badge tone={ok ? 'good' : 'bad'}>{ok ? 'OK' : 'Look at this'}</Badge>
            </li>
          ))}
        </ul>
      </Panel>
      <div className="space-y-6">
        <Panel title="Work that is late" description="Should have been done 5 minutes ago or more.">
          <Lines
            items={data.backlog.map(({ name, waiting }) => ({
              label: name,
              value: count(waiting),
            }))}
          />
        </Panel>
        <Panel title="Failures in the last 24 hours">
          <Lines items={data.failures.map((f) => ({ label: f.name, value: count(f.count) }))} />
        </Panel>
      </div>
    </div>
  );
}

export default function AdminOverview() {
  const { data, error, refetch } = useQuery({
    queryKey: ['platform', 'overview'],
    queryFn: () => api<PlatformOverviewDto>('GET', '/platform/overview'),
  });
  return (
    <>
      <PageHeader title="Overview" />
      {error && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-48" />}
      {data && (
        <>
          {data.invoicesToReview > 0 && (
            <Notice tone="error">
              {data.invoicesToReview} payments need a decision.{' '}
              <Link href="/admin/invoices" className="font-semibold underline">
                Open invoices
              </Link>
            </Notice>
          )}
          <Figures
            items={[
              {
                label: 'Businesses',
                value: count(data.businesses),
                note: `${count(data.newBusinesses)} new in 30 days`,
              },
              {
                label: 'Active',
                value: count(data.activeBusinesses),
                note: 'With an order or a customer message in 30 days',
              },
              {
                label: 'Received this month',
                value: formatMoney(data.income, data.currency),
                note: 'Without test payments',
              },
              {
                label: 'AI costs this month',
                value: formatCost(data.aiCostMicros),
                note: `${count(data.users)} confirmed users`,
              },
            ]}
          />
          <Panel title="Plans">
            <Lines
              items={[
                ...Object.entries(data.states).map(([state, value]) => ({
                  label: STATE_LABELS[state as keyof typeof STATE_LABELS],
                  value: count(value),
                })),
                { label: 'Suspended', value: count(data.suspendedBusinesses) },
              ]}
            />
          </Panel>
        </>
      )}
      <Health />
    </>
  );
}
