'use client';

import type { PublicSiteDto } from '@kasuwa/shared-types';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { PlanLimitsList } from '@/components/billing/usage';
import { buttonVariants } from '@/components/ui/button';
import { LoadError, Notice, Skeleton } from '@/components/ui/feedback';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/money';

const useSite = () =>
  useQuery({
    queryKey: ['public-site'],
    queryFn: () => api<PublicSiteDto>('GET', '/public/site'),
    staleTime: 300_000,
  });

/** Prices and limits are settings of the platform, so they are read instead of written here. */
export function Plans() {
  const { data, error, refetch } = useSite();
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) {
    return (
      <div role="status" aria-label="Loading prices" className="grid gap-4 md:grid-cols-2">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-72" />
        ))}
      </div>
    );
  }
  const { plans, charging, trialDays } = data;
  return (
    <div className="space-y-8">
      <Notice>
        {charging
          ? `Every new business can try KASUWA AI for ${trialDays} days for free. You need no card.`
          : 'KASUWA AI is free at the moment, without limits. These are the prices that we plan. We may change them after talking to merchants, and we tell you before we charge anything.'}
      </Notice>
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {plans.map((plan) => (
          <li key={plan.id} className="border-line bg-surface flex flex-col rounded-2xl border p-6">
            <h2 className="text-lg font-semibold">{plan.name}</h2>
            <p className="text-muted mt-1 text-sm">{plan.description}</p>
            <p className="my-5 text-3xl font-bold tracking-tight">
              {plan.price === null ? 'On request' : formatMoney(plan.price, plan.currency)}
              {plan.price !== null && (
                <span className="text-muted block text-sm font-normal tracking-normal">
                  per month
                </span>
              )}
            </p>
            <PlanLimitsList limits={plan.limits} />
            <div className="mt-auto pt-6">
              <Link
                href={plan.price === null ? '/contact' : '/register'}
                className={buttonVariants({ variant: 'outline', className: 'w-full' })}
              >
                {plan.price === null ? 'Contact us' : 'Create account'}
                <span className="sr-only"> for {plan.name}</span>
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ContactAddress() {
  const { data, error, refetch } = useSite();
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Skeleton className="h-12 max-w-md" />;
  return data.contactEmail ? (
    <a
      href={`mailto:${data.contactEmail}`}
      className="text-brand text-2xl font-bold break-all underline"
    >
      {data.contactEmail}
    </a>
  ) : (
    <Notice>Our contact address is not published yet. Please come back soon.</Notice>
  );
}
