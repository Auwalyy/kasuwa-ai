'use client';

import type { AutomationRunDto } from '@kasuwa/shared-types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { SelectField } from '@/components/ui/field';
import { Badge } from '@/components/ui/list';
import { usePages } from '@/hooks/use-pages';
import { api } from '@/lib/api';
import { RUN_STATUS_LABELS } from '@/lib/automations';
import { toOptions } from '@/lib/labels';
import { formatDateTime } from '@/lib/utils';

export function RunHistory({ automationId }: { automationId: string }) {
  const { business, can } = useBusiness();
  const client = useQueryClient();
  const [status, setStatus] = useState('');
  const resource = `automations/${automationId}/runs`;
  const runs = usePages<AutomationRunDto>(business.id, resource, { status });
  const retry = useMutation({
    mutationFn: (id: string) =>
      api('POST', `/businesses/${business.id}/automation-runs/${id}/retry`),
    onSuccess: () => client.invalidateQueries({ queryKey: [resource, business.id] }),
  });
  const base = `/dashboard/${business.id}`;
  return (
    <Panel title="History" description="Kept for 180 days.">
      <div className="flex flex-wrap items-end gap-3">
        <SelectField
          label="Show"
          options={[{ value: '', label: 'Everything' }, ...toOptions(RUN_STATUS_LABELS)]}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        />
        <Button variant="outline" size="sm" onClick={() => void runs.refetch()}>
          Refresh
        </Button>
      </div>
      {retry.error && <Notice tone="error">{retry.error.message}</Notice>}
      {runs.error ? (
        <LoadError error={runs.error} retry={() => void runs.refetch()} />
      ) : !runs.items ? (
        <Skeleton className="mt-4 h-32" />
      ) : runs.items.length === 0 ? (
        <p className="text-muted mt-4 text-sm">Nothing here yet.</p>
      ) : (
        <ul className="divide-line mt-4 divide-y text-sm">
          {runs.items.map((run) => (
            <li key={run.id} className="space-y-1 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <Badge
                    tone={
                      run.status === 'succeeded'
                        ? 'good'
                        : run.status === 'failed'
                          ? 'bad'
                          : 'neutral'
                    }
                  >
                    {RUN_STATUS_LABELS[run.status]}
                  </Badge>
                  {run.customer && (
                    <Link
                      href={`${base}/customers/${run.customer.id}`}
                      className="font-semibold hover:underline"
                    >
                      {run.customer.name}
                    </Link>
                  )}
                  {run.orderId && (
                    <Link
                      href={`${base}/orders/${run.orderId}`}
                      className="text-brand hover:underline"
                    >
                      Order
                    </Link>
                  )}
                </span>
                <time dateTime={run.createdAt} className="text-muted">
                  {formatDateTime(run.createdAt)}
                </time>
              </div>
              {run.reason && <p className="break-words">{run.reason}</p>}
              {run.status === 'waiting' && (
                <p className="text-muted">Continues {formatDateTime(run.runAt)}</p>
              )}
              {run.results.length > 0 && (
                <ul className="text-muted list-disc pl-5">
                  {run.results.map((r, i) => (
                    <li key={i} className="break-words">
                      {r.detail}
                    </li>
                  ))}
                </ul>
              )}
              {run.status === 'failed' && can('automations:write') && (
                <Button
                  size="sm"
                  variant="outline"
                  pending={retry.isPending && retry.variables === run.id}
                  onClick={() => retry.mutate(run.id)}
                >
                  Try again
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {runs.hasNextPage && (
        <Button
          variant="outline"
          size="sm"
          pending={runs.isFetchingNextPage}
          onClick={() => void runs.fetchNextPage()}
        >
          Show more
        </Button>
      )}
    </Panel>
  );
}
