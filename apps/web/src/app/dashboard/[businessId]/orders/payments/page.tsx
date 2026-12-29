'use client';

import {
  PAYMENT_PROVIDER_LABELS,
  type PaymentDto,
  type PaymentProblemDto,
} from '@kasuwa/shared-types';
import { useQuery } from '@tanstack/react-query';
import { useBusiness } from '@/components/dashboard/business-context';
import { PaymentProblem } from '@/components/orders/payment-problem';
import { LoadError } from '@/components/ui/feedback';
import { Badge, LinkList, PageHeader } from '@/components/ui/list';
import { usePages } from '@/hooks/use-pages';
import { api } from '@/lib/api';
import { PAYMENT_METHOD_LABELS } from '@/lib/labels';
import { formatMoney } from '@/lib/money';
import { formatDateTime } from '@/lib/utils';

const howPaid = (p: PaymentDto) =>
  p.kind === 'refund'
    ? 'Refund, recorded by your team'
    : p.provider
      ? `Confirmed by ${PAYMENT_PROVIDER_LABELS[p.provider]}`
      : `${PAYMENT_METHOD_LABELS[p.method ?? ''] ?? 'Payment'}, recorded by your team`;

export default function PaymentsPage() {
  const { business } = useBusiness();
  const list = usePages<PaymentDto>(business.id, 'payments', {});
  const problems = useQuery({
    queryKey: ['payment-problems', business.id],
    queryFn: () => api<PaymentProblemDto[]>('GET', `/businesses/${business.id}/payment-problems`),
  });
  return (
    <div className="space-y-6">
      <PageHeader title="Payments" />
      {problems.error && <LoadError error={problems.error} retry={() => void problems.refetch()} />}
      {problems.data?.map((problem) => (
        <PaymentProblem key={problem.id} problem={problem} onSolved={() => problems.refetch()} />
      ))}
      <LinkList
        list={list}
        href={(p) => `/dashboard/${business.id}/orders/${p.orderId}`}
        empty="No payments yet."
      >
        {(p) => (
          <>
            <span className="min-w-0">
              <span className="block font-medium">Order #{p.orderNumber}</span>
              <span className="text-muted block text-sm">
                {howPaid(p)}, {formatDateTime(p.createdAt)}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-3">
              {p.test && <Badge>Test</Badge>}
              {p.kind === 'refund' && <Badge>Refund</Badge>}
              <span className="font-semibold tabular-nums">
                {p.kind === 'refund' && '-'}
                {formatMoney(p.amount, p.currency)}
              </span>
            </span>
          </>
        )}
      </LinkList>
    </div>
  );
}
