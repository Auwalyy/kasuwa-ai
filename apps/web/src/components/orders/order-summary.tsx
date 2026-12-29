import type { OrderDto } from '@kasuwa/shared-types';
import { Badge } from '@/components/ui/list';
import { FULFILMENT_LABELS, PAYMENT_LABELS } from '@/lib/labels';
import { formatMoney } from '@/lib/money';
import { formatDate } from '@/lib/utils';

export function OrderBadges({ order }: { order: OrderDto }) {
  if (order.status === 'cancelled') {
    return (
      <span className="flex flex-wrap gap-2">
        <Badge tone="bad">Cancelled</Badge>
        {order.paymentStatus === 'refunded' && <Badge>Refunded</Badge>}
      </span>
    );
  }
  return (
    <span className="flex flex-wrap gap-2">
      <Badge tone={order.paymentStatus === 'paid' ? 'good' : 'neutral'}>
        {PAYMENT_LABELS[order.paymentStatus]}
        {order.testPayment && ' (test)'}
      </Badge>
      <Badge
        tone={
          order.fulfilmentStatus === 'delivered'
            ? 'good'
            : order.fulfilmentStatus === 'delivery_failed'
              ? 'bad'
              : 'neutral'
        }
      >
        {FULFILMENT_LABELS[order.fulfilmentStatus]}
      </Badge>
    </span>
  );
}

export function OrderSummary({ order }: { order: OrderDto }) {
  return (
    <>
      <span className="min-w-0">
        <span className="block truncate font-medium">
          #{order.number} {order.customer.name}
        </span>
        <span className="text-muted block text-sm">{formatDate(order.createdAt)}</span>
      </span>
      <span className="flex flex-wrap items-center gap-3">
        <OrderBadges order={order} />
        <span className="font-semibold tabular-nums">
          {formatMoney(order.total, order.currency)}
        </span>
      </span>
    </>
  );
}
