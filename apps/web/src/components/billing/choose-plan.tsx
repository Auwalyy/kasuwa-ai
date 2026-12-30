'use client';

import {
  BILLING_MONTHS,
  type BillingDto,
  type BillingQuoteDto,
  type PlanDto,
} from '@kasuwa/shared-types';
import { useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { SelectField } from '@/components/ui/field';
import { api } from '@/lib/api';
import { monthsLabel } from '@/lib/billing';
import { formatMoney } from '@/lib/money';
import { cn, formatDate } from '@/lib/utils';
import { PlanLimitsList } from './usage';

const priceOf = ({ price, currency }: PlanDto) =>
  price === null ? 'On request' : formatMoney(price, currency);

export function ChoosePlan({ path, billing }: { path: string; billing: BillingDto }) {
  const { plans, canPayOnline, testMode, plan: current } = billing;
  const [chosen, setChosen] = useState<string | null>(null);
  const [months, setMonths] = useState('1');
  const plan = plans.find((p) => p.id === chosen);
  const canBuy = plan !== undefined && plan.price !== null;
  const quote = useQuery({
    queryKey: ['billing-quote', path, chosen, months],
    queryFn: () => api<BillingQuoteDto>('GET', `${path}/quote?planId=${chosen}&months=${months}`),
    enabled: canBuy,
    retry: false,
  });
  const pay = useMutation({
    mutationFn: () =>
      api<{ url: string }>('POST', `${path}/checkout`, { planId: chosen, months: Number(months) }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const error = pay.error ?? quote.error;

  return (
    <Panel title="Choose a plan" description="You pay in advance. Nothing is charged by itself.">
      <fieldset>
        <legend className="sr-only">Plan</legend>
        <div className="grid gap-3 md:grid-cols-2">
          {plans.map((p) => (
            <label
              key={p.id}
              className={cn(
                'has-focus-visible:outline-brand cursor-pointer rounded-xl border p-4 has-focus-visible:outline-2',
                p.id === chosen ? 'border-brand ring-brand ring-1' : 'border-line hover:bg-canvas',
              )}
            >
              <span className="flex items-start justify-between gap-3">
                <span>
                  <span className="font-semibold">{p.name}</span>
                  {p.id === current?.id && (
                    <span className="text-muted text-sm"> (your plan now)</span>
                  )}
                  <span className="text-muted block text-sm">{p.description}</span>
                </span>
                <input
                  type="radio"
                  name="plan"
                  className="accent-brand mt-1 size-4 shrink-0"
                  aria-label={`${p.name}, ${priceOf(p)}`}
                  checked={p.id === chosen}
                  onChange={() => {
                    pay.reset();
                    setChosen(p.id);
                  }}
                />
              </span>
              <span className="my-3 block text-xl font-bold">
                {priceOf(p)}
                {p.price !== null && (
                  <span className="text-muted text-sm font-normal"> per month</span>
                )}
              </span>
              <PlanLimitsList limits={p.limits} />
            </label>
          ))}
        </div>
      </fieldset>

      {plan && !canBuy && (
        <div className="mt-5">
          <Notice>
            We agree on the {plan.name} plan with you personally.{' '}
            <Link href="/contact" className="font-semibold underline">
              Contact us
            </Link>
          </Notice>
        </div>
      )}
      {plan && canBuy && (
        <div className="border-line mt-5 space-y-4 border-t pt-5">
          <div className="max-w-xs">
            <SelectField
              label="Pay for"
              value={months}
              onChange={(e) => {
                pay.reset();
                setMonths(e.target.value);
              }}
              options={BILLING_MONTHS.map((m) => ({ value: String(m), label: monthsLabel(m) }))}
            />
          </div>
          {error && <Notice tone="error">{error.message}</Notice>}
          {quote.isLoading && <Skeleton className="h-20" />}
          {quote.data && (
            <>
              <p className="text-sm">
                {plan.name} from {formatDate(quote.data.from)} until {formatDate(quote.data.until)}.{' '}
                {quote.data.isUpgrade
                  ? 'It starts at once.'
                  : 'It follows the time that you already have.'}
                {quote.data.credit > 0 &&
                  ` We take ${formatMoney(quote.data.credit, quote.data.currency)} off for the unused part of your current plan.`}
              </p>
              {canPayOnline ? (
                <Button pending={pay.isPending || pay.isSuccess} onClick={() => pay.mutate()}>
                  Pay {formatMoney(quote.data.amount, quote.data.currency)} with Paystack
                </Button>
              ) : (
                <Notice>Online payment for plans is not set up yet.</Notice>
              )}
              {canPayOnline && testMode && (
                <p className="text-muted text-sm">Test mode: no money is moved.</p>
              )}
            </>
          )}
        </div>
      )}
    </Panel>
  );
}
