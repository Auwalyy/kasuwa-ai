'use client';

import type { PlatformBusinessDetailDto, PlatformDiagnosticsDto } from '@kasuwa/shared-types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { ExtendTrial, GrantPeriod } from '@/components/admin/grant-period';
import { ReasonDialog, useIsAdmin } from '@/components/admin/parts';
import { Invoices } from '@/components/billing/invoices';
import { Usage } from '@/components/billing/usage';
import { Figures } from '@/components/reports/parts';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { Badge, PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';
import { STATE_LABELS, count } from '@/lib/billing';
import { formatCost } from '@/lib/money';
import { formatDate, formatDateTime } from '@/lib/utils';

function Diagnostics({ path, until }: { path: string; until: string | null }) {
  const [data, setData] = useState<PlatformDiagnosticsDto | null>(null);
  const isAllowed = until !== null && until > new Date().toISOString();
  return (
    <Panel
      title="Technical details"
      description="Errors and changes, without anything that customers wrote. The business sees that you looked, and why."
    >
      {isAllowed ? (
        <div className="space-y-5">
          <p className="text-sm">The business allows it until {formatDateTime(until)}.</p>
          <ReasonDialog
            label="See details"
            title="See technical details"
            description="Say for which request of the business you need them."
            path={`${path}/diagnostics`}
            onDone={(answer) => setData(answer as PlatformDiagnosticsDto)}
          />
          {data && (
            <div className="grid gap-6 text-sm lg:grid-cols-2">
              <div>
                <h3 className="font-semibold">Problems</h3>
                {data.failures.length === 0 && <p className="text-muted mt-2">None.</p>}
                <ul className="divide-line divide-y">
                  {data.failures.map((f, i) => (
                    <li key={i} className="py-2">
                      <p className="font-medium">
                        {f.area}{' '}
                        <span className="text-muted font-normal">{formatDateTime(f.at)}</span>
                      </p>
                      <p className="break-words">{f.detail}</p>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="font-semibold">Changes</h3>
                <ul className="divide-line divide-y">
                  {data.changes.map((c, i) => (
                    <li key={i} className="py-2">
                      {c.action}, {c.actorName}{' '}
                      <span className="text-muted">{formatDateTime(c.at)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      ) : (
        <Notice>
          The business has not allowed this. Its owner can do so in Settings, under Help from KASUWA
          AI.
        </Notice>
      )}
    </Panel>
  );
}

export default function BusinessPage() {
  const { id } = useParams<{ id: string }>();
  const isAdmin = useIsAdmin();
  const client = useQueryClient();
  const path = `/platform/businesses/${id}`;
  const { data, error, refetch } = useQuery({
    queryKey: ['platform', 'business', id],
    queryFn: () => api<PlatformBusinessDetailDto>('GET', path),
  });
  const reload = () => client.invalidateQueries({ queryKey: ['platform'] });
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Skeleton className="h-96" />;
  const { billing, counts } = data;
  const isSuspended = data.suspendedAt !== null;
  return (
    <>
      <PageHeader title={data.name}>
        {isAdmin && (
          <ReasonDialog
            key={String(isSuspended)}
            label={isSuspended ? 'Reactivate' : 'Suspend'}
            danger={!isSuspended}
            title={isSuspended ? 'Reactivate this business?' : 'Suspend this business?'}
            description={
              isSuspended
                ? 'The team can use it again.'
                : 'The team loses access, and agents and automations stop. All data is kept.'
            }
            path={`${path}/${isSuspended ? 'reactivate' : 'suspend'}`}
            onDone={reload}
          />
        )}
      </PageHeader>
      {data.suspendedAt && (
        <Notice tone="error">
          Suspended since {formatDate(data.suspendedAt)}: {data.suspendedReason}
        </Notice>
      )}
      <p className="text-muted break-words">
        {data.owners.map((o) => `${o.name} (${o.email})`).join(', ')} ·{' '}
        {data.industry.replaceAll('_', ' ')}, {data.country} · since {formatDate(data.createdAt)}
      </p>
      <Figures
        items={[
          { label: 'Customers', value: count(counts.customers) },
          { label: 'Products', value: count(counts.products) },
          { label: 'Orders', value: count(counts.orders) },
          { label: 'Conversations', value: count(counts.conversations) },
        ]}
      />
      <Panel title="Plan">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <p className="flex flex-wrap items-center gap-3">
            <Badge tone={billing.state === 'restricted' ? 'bad' : 'good'}>
              {STATE_LABELS[billing.state]}
            </Badge>
            {billing.planName}
            {billing.until && ` until ${formatDate(billing.until)}`}
          </p>
          {isAdmin && (
            <div className="flex gap-2">
              <ExtendTrial path={path} onDone={reload} />
              <GrantPeriod path={path} onDone={reload} />
            </div>
          )}
        </div>
        <Usage usage={billing.usage} limits={billing.limits} />
        <p className="text-muted mt-5 text-sm">
          AI costs this month: {formatCost(data.aiCostMicros)}
        </p>
      </Panel>
      <Panel title="Invoices">
        <Invoices invoices={billing.invoices} />
      </Panel>
      <Panel title="Connections">
        <ul className="divide-line divide-y">
          {data.integrations.map(({ name, status, ok }) => (
            <li key={name} className="flex items-center justify-between gap-4 py-3">
              {name}
              <Badge tone={ok ? 'neutral' : 'bad'}>{status}</Badge>
            </li>
          ))}
        </ul>
      </Panel>
      <Diagnostics path={path} until={data.supportAccessUntil} />
    </>
  );
}
