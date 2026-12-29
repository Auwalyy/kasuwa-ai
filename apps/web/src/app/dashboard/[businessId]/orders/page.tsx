'use client';

import { ORDER_VIEWS, type OrderDto } from '@kasuwa/shared-types';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { OrderSummary } from '@/components/orders/order-summary';
import { buttonVariants } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/field';
import { LinkList, PageHeader } from '@/components/ui/list';
import { useDebounced } from '@/hooks/use-debounced';
import { usePages } from '@/hooks/use-pages';
import { FULFILMENT_LABELS, ORDER_VIEW_LABELS, PAYMENT_LABELS, toOptions } from '@/lib/labels';

const all = { value: '', label: 'All' };

function Orders() {
  const { business, can } = useBusiness();
  const router = useRouter();
  // Part of the address, so that the overview can link to it.
  const chosen = useSearchParams().get('view');
  const view = ORDER_VIEWS.find((v) => v === chosen) ?? '';
  const [number, setNumber] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');
  const [fulfilmentStatus, setFulfilmentStatus] = useState('');
  const list = usePages<OrderDto>(business.id, 'orders', {
    number: useDebounced(number),
    paymentStatus,
    fulfilmentStatus,
    view,
  });
  const base = `/dashboard/${business.id}/orders`;
  return (
    <div className="space-y-6">
      <PageHeader title="Orders">
        <Link
          href={`${base}/payments`}
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          Payments
        </Link>
        {can('orders:write') && (
          <Link href={`${base}/new`} className={buttonVariants({ size: 'sm' })}>
            New order
          </Link>
        )}
      </PageHeader>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SelectField
          label="Needs you"
          options={[{ value: '', label: 'All orders' }, ...toOptions(ORDER_VIEW_LABELS)]}
          value={view}
          onChange={(e) => router.replace(e.target.value ? `${base}?view=${e.target.value}` : base)}
        />
        <TextField
          label="Order number"
          inputMode="numeric"
          value={number}
          onChange={(e) => setNumber(e.target.value.replace(/\D|^0+/g, '').slice(0, 9))}
        />
        <SelectField
          label="Payment"
          options={[all, ...toOptions(PAYMENT_LABELS)]}
          value={paymentStatus}
          onChange={(e) => setPaymentStatus(e.target.value)}
        />
        <SelectField
          label="Delivery"
          options={[all, ...toOptions(FULFILMENT_LABELS)]}
          value={fulfilmentStatus}
          onChange={(e) => setFulfilmentStatus(e.target.value)}
        />
      </div>
      <LinkList
        list={list}
        href={(o) => `${base}/${o.id}`}
        empty={
          view || number || paymentStatus || fulfilmentStatus
            ? 'No orders match.'
            : 'No orders yet.'
        }
      >
        {(order) => <OrderSummary order={order} />}
      </LinkList>
    </div>
  );
}

export default function OrdersPage() {
  return (
    <Suspense>
      <Orders />
    </Suspense>
  );
}
