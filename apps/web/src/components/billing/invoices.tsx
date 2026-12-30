import type { InvoiceDto } from '@kasuwa/shared-types';
import { Badge } from '@/components/ui/list';
import { INVOICE_LABELS, monthsLabel } from '@/lib/billing';
import { formatMoney } from '@/lib/money';
import { formatDate } from '@/lib/utils';

export function Invoices({ invoices }: { invoices: InvoiceDto[] }) {
  if (invoices.length === 0) return <p className="text-muted text-sm">No invoices yet.</p>;
  return (
    <ul className="divide-line divide-y text-sm">
      {invoices.map((i) => (
        <li
          key={i.id}
          className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3"
        >
          <div>
            <p className="font-medium">
              {i.planName}, {monthsLabel(i.months)}
              {i.number !== null && <span className="text-muted"> · Invoice {i.number}</span>}
            </p>
            <p className="text-muted">
              {i.from && i.until
                ? `${formatDate(i.from)} to ${formatDate(i.until)}`
                : formatDate(i.createdAt)}
              {i.credit > 0 &&
                ` · ${formatMoney(i.credit, i.currency)} credit from your earlier plan`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {i.test && <Badge>Test</Badge>}
            <Badge tone={i.status === 'paid' ? 'good' : 'neutral'}>
              {INVOICE_LABELS[i.status]}
            </Badge>
            <span className="font-semibold tabular-nums">{formatMoney(i.amount, i.currency)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}
