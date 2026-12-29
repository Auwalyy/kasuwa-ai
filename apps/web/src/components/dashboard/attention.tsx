'use client';

import { ORDER_VIEWS, type OperationsDto } from '@kasuwa/shared-types';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { LoadError, Panel, Skeleton } from '@/components/ui/feedback';
import { Badge } from '@/components/ui/list';
import { api } from '@/lib/api';
import { ORDER_VIEW_LABELS } from '@/lib/labels';
import { formatMoney } from '@/lib/money';
import { useBusiness } from './business-context';

/** Work that is waiting in orders and payments. Each line opens exactly the orders it counts. */
export function Attention() {
  const { business } = useBusiness();
  const { data, error, refetch } = useQuery({
    queryKey: ['operations', business.id],
    queryFn: () => api<OperationsDto>('GET', `/businesses/${business.id}/operations`),
  });
  const base = `/dashboard/${business.id}/orders`;
  const lines = data
    ? [
        {
          href: `${base}/payments`,
          label: 'Payments that need a decision',
          count: data.paymentProblems,
          urgent: true,
        },
        ...ORDER_VIEWS.map((view) => ({
          href: `${base}?view=${view}`,
          label: ORDER_VIEW_LABELS[view],
          count: data.views[view],
          urgent: view === 'delivery_failed' || view === 'to_collect',
        })),
      ].filter((line) => line.count > 0)
    : [];
  return (
    <Panel title="Orders that need you">
      {error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !data ? (
        <Skeleton className="h-20" />
      ) : lines.length === 0 ? (
        <p className="text-muted text-sm">Nothing is waiting.</p>
      ) : (
        <ul className="divide-line divide-y">
          {lines.map(({ href, label, count, urgent }) => (
            <li key={href}>
              <Link
                href={href}
                className="hover:bg-canvas flex items-center justify-between gap-4 rounded-lg px-2 py-3"
              >
                <span>{label}</span>
                <Badge tone={urgent ? 'bad' : 'neutral'}>{count}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data && data.outstanding > 0 && (
        <p className="text-muted mt-3 text-sm">
          Still to be paid on open orders: {formatMoney(data.outstanding, data.currency)}
        </p>
      )}
    </Panel>
  );
}
