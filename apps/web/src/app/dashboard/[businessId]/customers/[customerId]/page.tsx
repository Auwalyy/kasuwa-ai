'use client';

import type { CustomerDto, CustomerNoteDto, OrderDto } from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { CustomerForm } from '@/components/customers/customer-form';
import { useBusiness } from '@/components/dashboard/business-context';
import { OrderSummary } from '@/components/orders/order-summary';
import { Button, buttonVariants } from '@/components/ui/button';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { TextArea } from '@/components/ui/field';
import { LinkList, PageHeader } from '@/components/ui/list';
import { usePages } from '@/hooks/use-pages';
import { api } from '@/lib/api';
import { BUYING_TIME_LABELS } from '@/lib/labels';
import { formatMoney } from '@/lib/money';
import { formatDateTime } from '@/lib/utils';

function Notes({ path }: { path: string }) {
  const { can } = useBusiness();
  const client = useQueryClient();
  const [text, setText] = useState('');
  const notes = useQuery({
    queryKey: ['notes', path],
    queryFn: () => api<CustomerNoteDto[]>('GET', `${path}/notes`),
  });
  const add = useMutation({
    mutationFn: () => api('POST', `${path}/notes`, { text }),
    onSuccess: async () => {
      setText('');
      await client.invalidateQueries({ queryKey: ['notes', path] });
    },
  });
  return (
    <Panel title="Notes" description="Only your team can see these.">
      {can('customers:write') && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <TextArea
            label="New note"
            rows={2}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            error={add.error?.message}
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            pending={add.isPending}
            disabled={!text.trim()}
          >
            Add note
          </Button>
        </form>
      )}
      {notes.error && <LoadError error={notes.error} retry={() => void notes.refetch()} />}
      <ul className="divide-line mt-4 divide-y">
        {notes.data?.map((note) => (
          <li key={note.id} className="py-3">
            <p className="break-words whitespace-pre-wrap">{note.text}</p>
            <p className="text-muted mt-1 text-sm">
              {note.authorName}, {formatDateTime(note.createdAt)}
            </p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export default function CustomerPage() {
  const { customerId } = useParams<{ customerId: string }>();
  const { business, can } = useBusiness();
  const router = useRouter();
  const client = useQueryClient();
  const path = `/businesses/${business.id}/customers/${customerId}`;
  const key = ['customer', business.id, customerId];
  const {
    data: customer,
    error,
    refetch,
  } = useQuery({
    queryKey: key,
    queryFn: () => api<CustomerDto>('GET', path),
  });
  const orders = usePages<OrderDto>(business.id, 'orders', { customerId });

  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!customer) return <Skeleton className="h-64" />;
  const base = `/dashboard/${business.id}`;
  return (
    <div className="space-y-6">
      <PageHeader title={customer.name}>
        {can('customers:manage') && (
          <ConfirmButton
            label="Delete"
            title={`Delete ${customer.name}?`}
            description="This erases their details and notes for good. Their orders stay, without a name, phone number or address."
            onConfirm={async () => {
              await api('DELETE', path);
              router.replace(`${base}/customers`);
              await client.invalidateQueries({ queryKey: ['customers', business.id] });
              await client.invalidateQueries({ queryKey: ['orders', business.id] });
            }}
          />
        )}
        {can('orders:write') && (
          <Link
            href={`${base}/orders/new?customer=${customer.id}`}
            className={buttonVariants({ size: 'sm' })}
          >
            New order
          </Link>
        )}
      </PageHeader>
      {customer.interest && (
        <Panel title="Wants to buy" description="Noted by an AI agent during a conversation.">
          <p className="break-words">{customer.interest.wants}</p>
          <p className="text-muted mt-1 text-sm">
            {BUYING_TIME_LABELS[customer.interest.timing]}
            {customer.interest.budget !== null &&
              `, budget ${formatMoney(customer.interest.budget, business.currency)}`}
            , {formatDateTime(customer.interest.updatedAt)}
          </p>
        </Panel>
      )}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Orders</h2>
        <LinkList list={orders} href={(o) => `${base}/orders/${o.id}`} empty="No orders yet.">
          {(o) => <OrderSummary order={o} />}
        </LinkList>
      </section>
      <Panel title="Details">
        {can('customers:write') ? (
          <CustomerForm
            customer={customer}
            submitLabel="Save customer"
            onSubmit={async (values) => {
              const updated = await api<CustomerDto>('PATCH', path, values);
              client.setQueryData(key, updated);
              await client.invalidateQueries({ queryKey: ['customers', business.id] });
              return updated;
            }}
          />
        ) : (
          <Notice>
            {customer.phone ?? 'No phone number'}, {customer.email ?? 'no email address'}
          </Notice>
        )}
      </Panel>
      <Notes path={path} />
    </div>
  );
}
