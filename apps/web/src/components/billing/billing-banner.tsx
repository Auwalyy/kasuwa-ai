'use client';

import type { BillingDto } from '@kasuwa/shared-types';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useBusiness } from '@/components/dashboard/business-context';
import { Notice } from '@/components/ui/feedback';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/utils';

const SOON = 3 * 86_400_000;

function warning({ state, until, graceUntil, cancelled }: BillingDto, now: number): string | null {
  if (state === 'restricted') {
    return 'Your plan has ended. AI agents and automations have stopped. Your team can keep working by hand.';
  }
  if (state === 'grace' && graceUntil) {
    return `Your plan has ended. AI agents and automations stop on ${formatDate(graceUntil)}.`;
  }
  if (state === 'free' || cancelled || !until || new Date(until).getTime() - now > SOON)
    return null;
  return `Your ${state === 'trial' ? 'free trial' : 'plan'} ends on ${formatDate(until)}.`;
}

export const useBilling = () => {
  const { business, can } = useBusiness();
  return useQuery({
    queryKey: ['billing', business.id],
    queryFn: () => api<BillingDto>('GET', `/businesses/${business.id}/billing`),
    enabled: can('billing:manage'),
    staleTime: 60_000,
  });
};

/** Shown on every page to those who can do something about it. */
export function BillingBanner() {
  const { business } = useBusiness();
  const { data, dataUpdatedAt } = useBilling();
  const text = data && warning(data, dataUpdatedAt);
  if (!text) return null;
  return (
    <div className="mb-6">
      <Notice tone={data.state === 'restricted' ? 'error' : 'info'}>
        {text}{' '}
        <Link href={`/dashboard/${business.id}/billing`} className="font-semibold underline">
          Choose a plan
        </Link>
      </Notice>
    </div>
  );
}
