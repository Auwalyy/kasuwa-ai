'use client';

import type { AutomationDto } from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import { AutomationForm } from '@/components/automations/automation-form';
import { RunHistory } from '@/components/automations/run-history';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { LoadError, Notice, Skeleton } from '@/components/ui/feedback';
import { Badge, PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';
import type { AutomationDraft } from '@/lib/automations';

export default function AutomationPage() {
  const { automationId } = useParams<{ automationId: string }>();
  const { business, can } = useBusiness();
  const client = useQueryClient();
  const router = useRouter();
  const path = `/businesses/${business.id}/automations/${automationId}`;
  const key = ['automation', business.id, automationId];
  const {
    data: automation,
    error,
    refetch,
  } = useQuery({ queryKey: key, queryFn: () => api<AutomationDto>('GET', path) });
  const saved = (updated: AutomationDto) => {
    client.setQueryData(key, updated);
    return client.invalidateQueries({ queryKey: ['automations', business.id] });
  };
  const status = useMutation({
    mutationFn: (action: 'activate' | 'pause') => api<AutomationDto>('POST', `${path}/${action}`),
    onSuccess: saved,
  });
  if (error && !automation) return <LoadError error={error} retry={() => void refetch()} />;
  if (!automation) return <Skeleton className="h-96" />;
  const active = automation.status === 'active';
  const writable = can('automations:write');
  return (
    <div className="space-y-6">
      <PageHeader title={automation.name}>
        <Badge tone={active ? 'good' : 'neutral'}>{active ? 'Active' : 'Paused'}</Badge>
        {writable && (
          <>
            <ConfirmButton
              label="Delete"
              title={`Delete “${automation.name}”?`}
              description="Its history is deleted too. What it already did stays."
              onConfirm={async () => {
                await api('DELETE', path);
                router.replace(`/dashboard/${business.id}/automations`);
                await client.invalidateQueries({ queryKey: ['automations', business.id] });
              }}
            />
            <Button
              size="sm"
              variant={active ? 'outline' : 'primary'}
              pending={status.isPending}
              onClick={() => status.mutate(active ? 'pause' : 'activate')}
            >
              {active ? 'Pause' : 'Activate'}
            </Button>
          </>
        )}
      </PageHeader>
      {status.error && <Notice tone="error">{status.error.message}</Notice>}
      {writable && !active && (
        <Notice>It does nothing until you activate it. It then applies to new events only.</Notice>
      )}
      {writable && (
        <AutomationForm
          initial={automation}
          submitLabel="Save automation"
          onSubmit={async (draft: AutomationDraft) =>
            saved(await api<AutomationDto>('PATCH', path, draft))
          }
        />
      )}
      <RunHistory automationId={automationId} />
    </div>
  );
}
