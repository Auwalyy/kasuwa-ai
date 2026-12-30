'use client';

import type { PlatformAuditDto } from '@kasuwa/shared-types';
import { AdminList } from '@/components/admin/search-list';
import { PageHeader } from '@/components/ui/list';
import { formatDateTime } from '@/lib/utils';

const LABELS: Record<string, string> = {
  'staff.changed': 'changed staff access of',
  'business.suspended': 'suspended',
  'business.reactivated': 'reactivated',
  'business.diagnostics_viewed': 'saw technical details of',
  'billing.time_granted': 'gave time to',
  'billing.trial_extended': 'extended the trial of',
  'invoice.accepted': 'accepted payment',
  'invoice.returned': 'recorded the return of payment',
  'user.disabled': 'disabled',
  'user.enabled': 'enabled',
  'plan.created': 'added the plan',
  'plan.updated': 'changed the plan',
  'settings.updated': 'changed',
};

export default function AuditPage() {
  return (
    <>
      <PageHeader title="Log" />
      <p className="text-muted">Everything that staff changed or looked at. Nobody can edit it.</p>
      <AdminList<PlatformAuditDto> resource="audit">
        {(a) => (
          <>
            <div className="min-w-0 text-sm">
              <p className="break-words">
                <span className="font-semibold">{a.actorName}</span> {LABELS[a.action] ?? a.action}{' '}
                <span className="font-semibold">{a.target}</span>
              </p>
              {a.reason && <p className="text-muted">{a.reason}</p>}
            </div>
            <p className="text-muted text-sm">{formatDateTime(a.createdAt)}</p>
          </>
        )}
      </AdminList>
    </>
  );
}
