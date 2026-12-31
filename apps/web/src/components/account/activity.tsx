'use client';

import type { AccountEvent, AccountEventDto } from '@kasuwa/shared-types';
import { useQuery } from '@tanstack/react-query';
import { LoadError, Panel, Skeleton } from '@/components/ui/feedback';
import { api } from '@/lib/api';
import { cn, formatDateTime } from '@/lib/utils';

const LABELS: Record<AccountEvent, string> = {
  signed_in: 'Signed in',
  sign_in_failed: 'Sign-in failed',
  password_changed: 'Password changed',
  password_reset: 'Password reset by email',
  two_factor_enabled: 'Two-step sign-in turned on',
  two_factor_disabled: 'Two-step sign-in turned off',
  recovery_code_used: 'Recovery code used',
};

export function ActivityPanel() {
  const { data, error, refetch } = useQuery({
    queryKey: ['account-activity'],
    queryFn: () => api<AccountEventDto[]>('GET', '/account/activity'),
  });
  return (
    <Panel
      title="Sign-in activity"
      description="If you do not recognise something here, change your password and turn on two-step sign-in."
    >
      {error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !data ? (
        <Skeleton className="h-20" />
      ) : (
        <ul className="divide-line max-h-80 divide-y overflow-y-auto" tabIndex={0}>
          {data.map((event) => (
            <li key={event.id} className="py-3 text-sm">
              <p className="flex flex-wrap justify-between gap-x-4">
                <span
                  className={cn('font-medium', event.action === 'sign_in_failed' && 'text-danger')}
                >
                  {LABELS[event.action]}
                </span>
                <time dateTime={event.createdAt} className="text-muted">
                  {formatDateTime(event.createdAt)}
                </time>
              </p>
              <p className="text-muted truncate">
                {[event.ip, event.userAgent].filter(Boolean).join(', ') || 'Unknown device'}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
