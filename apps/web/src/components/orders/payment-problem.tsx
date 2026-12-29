'use client';

import { PAYMENT_PROVIDER_LABELS, type PaymentProblemDto } from '@kasuwa/shared-types';
import { useBusiness } from '@/components/dashboard/business-context';
import { Notice } from '@/components/ui/feedback';
import { ReasonButton } from '@/components/ui/reason-button';
import { api } from '@/lib/api';
import { PAYMENT_PROBLEM_LABELS } from '@/lib/labels';
import { formatMoney } from '@/lib/money';

export function PaymentProblem({
  problem: p,
  onSolved,
}: {
  problem: PaymentProblemDto;
  onSolved: () => Promise<unknown>;
}) {
  const { business, can } = useBusiness();
  const name = PAYMENT_PROVIDER_LABELS[p.provider];
  return (
    <div className="space-y-3">
      <Notice tone="error">
        <strong className="font-semibold">
          Order #{p.orderNumber}: {PAYMENT_PROBLEM_LABELS[p.problem]}.
        </strong>{' '}
        {p.problem === 'overpaid'
          ? 'To be returned:'
          : `${name} ${p.problem === 'reversed' ? 'returned' : 'received'}`}{' '}
        {formatMoney(p.amount, p.currency)}
        {p.test && ' (test)'}. Reference: <span className="break-all">{p.reference}</span>
      </Notice>
      {can('payments:record') && (
        <ReasonButton
          label="Mark as solved"
          title="How was this solved?"
          description={`This does not move any money. Return money to the customer at ${name}.`}
          onConfirm={async (reason) => {
            const path = `/businesses/${business.id}/payment-problems/${p.id}/resolve`;
            await api('POST', path, { reason });
            await onSolved();
          }}
        />
      )}
    </div>
  );
}
