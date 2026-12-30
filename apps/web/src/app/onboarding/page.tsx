'use client';

import type { BusinessMembershipDto } from '@kasuwa/shared-types';
import type { CreateBusinessInput } from '@kasuwa/validators';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BusinessForm } from '@/components/dashboard/business-form';
import { SessionGate } from '@/components/dashboard/session-gate';
import { Logo } from '@/components/layout/logo';
import { Notice } from '@/components/ui/feedback';
import { useSessionActions } from '@/hooks/use-session';
import { api } from '@/lib/api';

export default function OnboardingPage() {
  const router = useRouter();
  const { refresh } = useSessionActions();

  async function create(values: CreateBusinessInput) {
    const { business } = await api<BusinessMembershipDto>('POST', '/businesses', values);
    await refresh();
    router.replace(`/dashboard/${business.id}/overview`);
  }

  return (
    <SessionGate>
      {({ businesses, suspended }) => (
        <main className="mx-auto max-w-2xl px-6 py-10">
          <Logo />
          {suspended.length > 0 && (
            <div className="mt-8">
              <Notice tone="error">
                {suspended.join(', ')} {suspended.length === 1 ? 'is' : 'are'} suspended at the
                moment. Your data is kept. Please contact KASUWA AI.
              </Notice>
            </div>
          )}
          <h1 className="mt-10 text-3xl font-bold tracking-tight">Tell us about your business</h1>
          <p className="text-muted mt-2 mb-8">You can change any of this later in Settings.</p>
          <BusinessForm submitLabel="Create workspace" onSubmit={create} />
          {businesses.length > 0 && (
            <Link href="/dashboard" className="text-muted mt-6 inline-block underline">
              Back to your dashboard
            </Link>
          )}
        </main>
      )}
    </SessionGate>
  );
}
