'use client';

import { NOT_SHIPPED, type OrderDetailDto } from '@kasuwa/shared-types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useBusiness } from '@/components/dashboard/business-context';
import { DeliveryPanel } from '@/components/orders/delivery-panel';
import { FulfilmentActions, type Act } from '@/components/orders/fulfilment-actions';
import { RecordPayment, RecordRefund } from '@/components/orders/money-actions';
import { OnlinePayment } from '@/components/orders/online-payment';
import { OrderBadges } from '@/components/orders/order-summary';
import { LoadError, Panel, Skeleton } from '@/components/ui/feedback';
import { PageHeader } from '@/components/ui/list';
import { ReasonButton } from '@/components/ui/reason-button';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { formatDateTime } from '@/lib/utils';

const EVENT_LABELS: Record<string, string> = {
  created: 'created the order',
  payment_link: 'created the payment link',
  payment_recorded: 'recorded payment',
  payment_confirmed: 'confirmed the payment',
  payment_problem: 'reported',
  payment_resolved: 'solved a payment problem',
  refund_recorded: 'recorded a refund',
  processing: 'started packing',
  ready: 'marked it as ready for dispatch',
  shipped: 'marked it as shipped',
  delivery_failed: 'reported a failed delivery',
  returned: 'recorded a return',
  delivery_updated: 'changed the delivery',
  delivered: 'marked it as delivered',
  cancelled: 'cancelled the order',
};
export default function OrderPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const { business, can } = useBusiness();
  const client = useQueryClient();
  const path = `/businesses/${business.id}/orders/${orderId}`;
  const key = ['order', business.id, orderId];
  const {
    data: order,
    error,
    refetch,
  } = useQuery({
    queryKey: key,
    queryFn: () => api<OrderDetailDto>('GET', path),
  });
  const refreshOthers = () =>
    Promise.all(
      [
        'orders',
        'products',
        'product',
        'customers',
        'customer',
        'sales-summary',
        'operations',
        'payments',
      ].map((resource) => client.invalidateQueries({ queryKey: [resource, business.id] })),
    );
  const act: Act = async (action, body) => {
    client.setQueryData(key, await api<OrderDetailDto>('POST', `${path}/${action}`, body));
    await refreshOthers();
  };

  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!order) return <Skeleton className="h-64" />;
  const money = (amount: number) => formatMoney(amount, order.currency);
  const { status, paymentStatus, fulfilmentStatus, customer } = order;
  const open = status === 'open';
  const writable = can('orders:write') && open;
  const isHere = NOT_SHIPPED.includes(fulfilmentStatus);
  const holdsMoney = order.paidAmount > order.refundedAmount;
  const isExpected =
    open && ['unpaid', 'partially_paid'].includes(paymentStatus) && fulfilmentStatus !== 'returned';
  const totals = [
    ['Subtotal', money(order.subtotal)],
    ...(order.discount ? [['Discount', `-${money(order.discount)}`]] : []),
    ...(order.deliveryFee ? [['Delivery', money(order.deliveryFee)]] : []),
  ];
  return (
    <div className="space-y-6">
      <PageHeader title={`Order #${order.number}`}>
        <OrderBadges order={order} />
      </PageHeader>
      <div className="flex flex-wrap items-center gap-2">
        {writable && <FulfilmentActions order={order} act={act} />}
        {can('payments:record') && holdsMoney && <RecordRefund order={order} act={act} />}
        {writable && isHere && !holdsMoney && (
          <ReasonButton
            label="Cancel order"
            title={`Cancel order #${order.number}?`}
            description="The products go back into stock. This cannot be undone."
            onConfirm={(reason) => act('cancel', { reason })}
          />
        )}
      </div>
      <Panel title="Products">
        <ul className="divide-line divide-y">
          {order.items.map((item) => (
            <li key={item.variantId} className="flex justify-between gap-4 py-3">
              <span>
                {item.quantity} × {item.name}
                <span className="text-muted block text-sm">
                  {money(item.unitPrice)} each
                  {item.returnedQuantity > 0 && `, ${item.returnedQuantity} came back`}
                </span>
              </span>
              <span className="tabular-nums">{money(item.total)}</span>
            </li>
          ))}
        </ul>
        <dl className="border-line space-y-1 border-t pt-4">
          {totals.map(([label, value]) => (
            <div key={label} className="text-muted flex justify-between">
              <dt>{label}</dt>
              <dd className="tabular-nums">{value}</dd>
            </div>
          ))}
          <div className="flex justify-between text-lg font-semibold">
            <dt>Total</dt>
            <dd className="tabular-nums">{money(order.total)}</dd>
          </div>
          {(order.paidAmount > 0 || order.refundedAmount > 0) &&
            [
              ['Received', money(order.paidAmount)],
              ...(order.refundedAmount ? [['Refunded', `-${money(order.refundedAmount)}`]] : []),
              ...(order.balance ? [['Still to pay', money(order.balance)]] : []),
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between">
                <dt>{label}</dt>
                <dd className="tabular-nums">{value}</dd>
              </div>
            ))}
        </dl>
      </Panel>
      <OnlinePayment
        order={order}
        path={path}
        onChange={async () => {
          await refetch();
          await refreshOthers();
        }}
      />
      {isExpected && can('payments:record') && (
        // The key starts the form again with the new amount.
        <RecordPayment key={order.balance} order={order} act={act} />
      )}
      <DeliveryPanel
        order={order}
        editable={writable && (isHere || fulfilmentStatus === 'delivery_failed')}
        onSave={async (body) => {
          client.setQueryData(key, await api<OrderDetailDto>('PATCH', `${path}/delivery`, body));
          await refreshOthers();
        }}
      />
      <Panel title="Customer">
        <p>
          {customer.id ? (
            <Link
              href={`/dashboard/${business.id}/customers/${customer.id}`}
              className="text-brand font-semibold hover:underline"
            >
              {customer.name}
            </Link>
          ) : (
            customer.name
          )}{' '}
          <span className="text-muted">{customer.phone}</span>
        </p>
        <p className="text-muted mt-2 text-sm">
          Created by {order.source === 'agent' ? 'an AI agent' : 'your team'}
          {order.conversationId && (
            <>
              {' from '}
              <Link
                href={`/dashboard/${business.id}/inbox/${order.conversationId}`}
                className="text-brand font-semibold hover:underline"
              >
                this conversation
              </Link>
            </>
          )}
        </p>
        {order.note && <p className="text-muted mt-2 whitespace-pre-wrap">{order.note}</p>}
      </Panel>
      <Panel title="History">
        <ul className="divide-line divide-y text-sm">
          {order.events.map((event) => (
            <li key={event.id} className="flex flex-wrap justify-between gap-x-4 py-3">
              <span>
                <strong className="font-semibold">{event.actorName}</strong>{' '}
                {EVENT_LABELS[event.type] ?? event.type}
                {event.detail && `: ${event.detail}`}
              </span>
              <time dateTime={event.createdAt} className="text-muted">
                {formatDateTime(event.createdAt)}
              </time>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
