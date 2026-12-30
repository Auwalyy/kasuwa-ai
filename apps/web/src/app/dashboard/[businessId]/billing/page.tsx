'use client';

import type { BillingDto, InvoiceDto } from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useBilling } from '@/components/billing/billing-banner';
import { ChoosePlan } from '@/components/billing/choose-plan';
import { Invoices } from '@/components/billing/invoices';
import { Usage } from '@/components/billing/usage';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { Badge, PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';
import { STATE_LABELS, count } from '@/lib/billing';
import { formatDate } from '@/lib/utils';

function describe({ state, plan, until, graceUntil, cancelled, upcoming }: BillingDto): string {
  const end = until ? formatDate(until) : '';
  switch (state) {
    case 'free':
      return 'KASUWA AI costs nothing at the moment, and nothing is limited. We will tell you before that changes.';
    case 'trial':
      return `You are trying the ${plan?.name ?? ''} plan for free until ${formatDate(upcoming[0]?.from ?? until ?? '')}.`;
    case 'active':
      return cancelled
        ? `You have the ${plan?.name ?? ''} plan until ${end}. You cancelled, so it ends then.`
        : `You have the ${plan?.name ?? ''} plan. It is paid until ${end}.`;
    case 'grace':
      return `Your plan ended on ${end}. Everything keeps working until ${formatDate(graceUntil ?? '')}.`;
    case 'restricted':
      return 'Your plan has ended, so AI agents and automations have stopped. Your data is safe, and your team can keep working by hand.';
  }
}

/** Asks our server, which asks Paystack. The address of this page proves nothing. */
function PaymentResult({ path }: { path: string }) {
  const id = useSearchParams().get('invoice');
  const client = useQueryClient();
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['billing-invoice', path, id],
    queryFn: async () => {
      const invoice = await api<InvoiceDto>('POST', `${path}/invoices/${id}/check`);
      await client.invalidateQueries({ queryKey: ['billing'] });
      return invoice;
    },
    enabled: id !== null,
    refetchInterval: ({ state }) => (state.data?.status === 'open' ? 5_000 : false),
    retry: false,
  });
  if (!id) return null;
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Notice>We are asking Paystack about your payment.</Notice>;
  switch (data.status) {
    case 'paid':
      return <Notice>Thank you. Paystack confirmed your payment.</Notice>;
    case 'review':
      return <Notice>Your payment arrived, but it does not match. We are checking it.</Notice>;
    case 'returned':
      return <Notice>This payment was returned.</Notice>;
    default:
      return (
        <div className="space-y-3">
          <Notice>
            Paystack has not confirmed your payment yet. If you paid, this can take a few minutes.
          </Notice>
          <Button variant="outline" size="sm" pending={isFetching} onClick={() => void refetch()}>
            Check again
          </Button>
        </div>
      );
  }
}

function Billing() {
  const { business } = useBusiness();
  const { data, error, refetch } = useBilling();
  const client = useQueryClient();
  const path = `/businesses/${business.id}/billing`;
  const change = useMutation({
    mutationFn: (action: 'cancel' | 'resume') => api('POST', `${path}/${action}`),
    onSuccess: () => client.invalidateQueries({ queryKey: ['billing', business.id] }),
  });

  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Skeleton className="h-96" />;
  const { state, upcoming, cancelled } = data;
  return (
    <>
      <Suspense>
        <PaymentResult path={path} />
      </Suspense>
      <Panel title="Your plan">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-xl space-y-2">
            <Badge tone={state === 'restricted' ? 'bad' : state === 'grace' ? 'neutral' : 'good'}>
              {STATE_LABELS[state]}
            </Badge>
            <p>{describe(data)}</p>
            {upcoming.map((u) => (
              <p key={u.from} className="text-muted text-sm">
                Next: {u.planName} from {formatDate(u.from)} until {formatDate(u.until)}
              </p>
            ))}
          </div>
          {state === 'active' &&
            (cancelled ? (
              <Button
                variant="outline"
                size="sm"
                pending={change.isPending}
                onClick={() => change.mutate('resume')}
              >
                Keep my plan
              </Button>
            ) : (
              <ConfirmButton
                label="Cancel plan"
                title="Cancel your plan?"
                description="You keep it until the end of the time that you paid for. After that, AI agents and automations stop. Your data stays."
                onConfirm={() => change.mutateAsync('cancel')}
              />
            ))}
        </div>
        {change.error && (
          <div className="mt-4">
            <Notice tone="error">{change.error.message}</Notice>
          </div>
        )}
      </Panel>
      <Panel
        title="Use"
        description={`AI answers and automation runs count per calendar month. ${count(data.usage.conversations)} conversations had a customer message this month.`}
      >
        <Usage usage={data.usage} limits={data.limits} />
      </Panel>
      {state !== 'free' && <ChoosePlan path={path} billing={data} />}
      {(state !== 'free' || data.invoices.length > 0) && (
        <Panel title="Invoices">
          <Invoices invoices={data.invoices} />
        </Panel>
      )}
    </>
  );
}

export default function BillingPage() {
  const { can } = useBusiness();
  return (
    <div className="space-y-6">
      <PageHeader title="Billing" />
      {can('billing:manage') ? (
        <Billing />
      ) : (
        <Notice>Only owners and admins can see the plan and pay for it.</Notice>
      )}
    </div>
  );
}
