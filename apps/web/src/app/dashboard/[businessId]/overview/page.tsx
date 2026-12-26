'use client';

import type { AuditLogDto, InvitationDto, MemberDto, Page } from '@kasuwa/shared-types';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, Circle } from 'lucide-react';
import Link from 'next/link';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { useSessionActions } from '@/hooks/use-session';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

const ACTION_LABELS: Record<string, string> = {
  'business.created': 'created the business',
  'business.updated': 'updated the business details',
  'business.onboarding_completed': 'finished setup',
  'invitation.created': 'invited someone to the team',
  'invitation.revoked': 'revoked an invitation',
  'invitation.accepted': 'joined the team',
  'member.role_changed': 'changed a role',
  'member.removed': 'removed a team member',
  'member.left': 'left the team',
};

function SetupPanel() {
  const { business, can } = useBusiness();
  const { refresh } = useSessionActions();
  const base = `/businesses/${business.id}`;
  const enabled = can('team:invite');
  const members = useQuery({
    queryKey: ['members', business.id],
    queryFn: () => api<MemberDto[]>('GET', `${base}/members`),
    enabled,
  });
  const invitations = useQuery({
    queryKey: ['invitations', business.id],
    queryFn: () => api<InvitationDto[]>('GET', `${base}/invitations`),
    enabled,
  });
  const finish = useMutation({
    mutationFn: () => api('POST', `${base}/complete-onboarding`),
    onSuccess: refresh,
  });

  const steps = [
    {
      label: 'Add your city, phone number and description',
      done: Boolean(business.city && business.phone && business.description),
      path: 'settings',
    },
    {
      label: 'Invite a colleague',
      done: (members.data?.length ?? 0) > 1 || (invitations.data?.length ?? 0) > 0,
      path: 'team',
    },
  ];
  return (
    <Panel title="Set up your workspace" description="Both steps are optional.">
      <ul className="space-y-3">
        {steps.map(({ label, done, path }) => (
          <li key={label} className="flex items-center gap-3">
            {done ? (
              <Check className="text-brand size-5" aria-label="Done" />
            ) : (
              <Circle className="text-muted size-5" aria-label="To do" />
            )}
            <Link href={`/dashboard/${business.id}/${path}`} className="hover:underline">
              {label}
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-6 space-y-3">
        {finish.error && <Notice tone="error">{finish.error.message}</Notice>}
        <Button size="sm" pending={finish.isPending} onClick={() => finish.mutate()}>
          Finish setup
        </Button>
      </div>
    </Panel>
  );
}

function ActivityPanel() {
  const { business } = useBusiness();
  const { data, error, refetch } = useQuery({
    queryKey: ['audit', business.id],
    queryFn: () => api<Page<AuditLogDto>>('GET', `/businesses/${business.id}/audit-logs?limit=10`),
  });
  return (
    <Panel title="Recent activity">
      {error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !data ? (
        <Skeleton className="h-32" />
      ) : (
        <ul className="divide-line divide-y text-sm">
          {data.items.map((item) => (
            <li key={item.id} className="flex flex-wrap justify-between gap-x-4 py-3">
              <span>
                <strong className="font-semibold">{item.actorName}</strong>{' '}
                {ACTION_LABELS[item.action] ?? item.action}
              </span>
              <time dateTime={item.createdAt} className="text-muted">
                {formatDateTime(item.createdAt)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export default function OverviewPage() {
  const { business, can } = useBusiness();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{business.name}</h1>
      <p className="text-muted">
        Sales and conversation figures will appear here once orders and the inbox are available.
      </p>
      {!business.onboardingCompletedAt && can('business:update') && <SetupPanel />}
      {can('audit:read') && <ActivityPanel />}
    </div>
  );
}
