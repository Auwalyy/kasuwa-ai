import type { Metadata } from 'next';
import { PayPage } from '@/components/pay/pay-page';

/** The address contains the customer's token, so it is neither indexed nor passed on. */
export const metadata: Metadata = {
  title: 'Pay your order',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const { returned } = await searchParams;
  return <PayPage token={token} returned={returned !== undefined} />;
}
