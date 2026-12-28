'use client';

import type { OrderDetailDto } from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { OnlinePayment } from '@/components/orders/online-payment';
import { OrderBadges } from '@/components/orders/order-summary';
import { Button } from '@/components/ui/button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/list';
import { ReasonButton } from '@/components/ui/reason-button';
import { api } from '@/lib/api';
import { PAYMENT_METHOD_LABELS, toOptions } from '@/lib/labels';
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
  shipped: 'marked it as shipped',
  delivered: 'marked it as delivered',
  cancelled: 'cancelled the order',
};
const METHODS = toOptions(PAYMENT_METHOD_LABELS);

type Act = (action: string, body: object) => Promise<unknown>;

function PaymentPanel({ act }: { act: Act }) {
  const [method, setMethod] = useState('bank_transfer');
  const [reference, setReference] = useState('');
  const record = useMutation({ mutationFn: () => act('payment', { method, reference }) });
  return (
    <Panel
      title="Record payment"
      description="Check that the full amount is in your account first. A screenshot from the customer is not proof."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          record.mutate();
        }}
      >
        {record.error && <Notice tone="error">{record.error.message}</Notice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="How was it paid?"
            options={METHODS}
            value={method}
            onChange={(e) => setMethod(e.target.value)}
          />
          <TextField
            label="Reference (optional)"
            maxLength={100}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </div>
        <Button type="submit" size="sm" pending={record.isPending}>
          Mark as paid
        </Button>
      </form>
    </Panel>
  );
}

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
      ['orders', 'products', 'product', 'customers', 'customer', 'sales-summary'].map((resource) =>
        client.invalidateQueries({ queryKey: [resource, business.id] }),
      ),
    );
  const act: Act = async (action, body) => {
    client.setQueryData(key, await api<OrderDetailDto>('POST', `${path}/${action}`, body));
    await refreshOthers();
  };
  const fulfil = useMutation({ mutationFn: (status: string) => act('fulfilment', { status }) });

  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!order) return <Skeleton className="h-64" />;
  const money = (amount: number) => formatMoney(amount, order.currency);
  const { status, paymentStatus, fulfilmentStatus, customer } = order;
  const open = status === 'open';
  const writable = can('orders:write') && open;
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
      {fulfil.error && <Notice tone="error">{fulfil.error.message}</Notice>}
      <div className="flex flex-wrap gap-2">
        {writable && fulfilmentStatus === 'unfulfilled' && (
          <Button
            variant="outline"
            size="sm"
            pending={fulfil.isPending}
            onClick={() => fulfil.mutate('shipped')}
          >
            Mark as shipped
          </Button>
        )}
        {writable && fulfilmentStatus !== 'delivered' && (
          <Button
            variant="outline"
            size="sm"
            pending={fulfil.isPending}
            onClick={() => fulfil.mutate('delivered')}
          >
            Mark as delivered
          </Button>
        )}
        {can('payments:record') && paymentStatus === 'paid' && (
          <ReasonButton
            label="Record refund"
            title={`Record a refund of ${money(order.total)}?`}
            description="This does not send any money. Return it to the customer first."
            onConfirm={(reason) => act('refund', { reason })}
          />
        )}
        {writable && fulfilmentStatus === 'unfulfilled' && paymentStatus !== 'paid' && (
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
                <span className="text-muted block text-sm">{money(item.unitPrice)} each</span>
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
      {open && paymentStatus === 'unpaid' && can('payments:record') && <PaymentPanel act={act} />}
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
        {order.deliveryAddress && (
          <p className="mt-2 whitespace-pre-wrap">{order.deliveryAddress}</p>
        )}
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
