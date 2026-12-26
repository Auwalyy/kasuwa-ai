'use client';

import type { SessionStateDto } from '@kasuwa/shared-types';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { SessionGate } from '@/components/dashboard/session-gate';

function Redirect({ session }: { session: SessionStateDto }) {
  const router = useRouter();
  const first = session.businesses[0];
  const target = first ? `/dashboard/${first.business.id}/overview` : '/onboarding';
  useEffect(() => router.replace(target), [router, target]);
  return null;
}

export default function DashboardIndex() {
  return <SessionGate>{(session) => <Redirect session={session} />}</SessionGate>;
}
