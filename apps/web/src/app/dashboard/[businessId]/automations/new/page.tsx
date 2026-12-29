'use client';

import type { AutomationDto } from '@kasuwa/shared-types';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { AutomationForm } from '@/components/automations/automation-form';
import { useBusiness } from '@/components/dashboard/business-context';
import { Notice, Skeleton } from '@/components/ui/feedback';
import { PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';
import { EMPTY_DRAFT, RECIPES } from '@/lib/automations';

function NewAutomation() {
  const { business, can } = useBusiness();
  const router = useRouter();
  const client = useQueryClient();
  const idea = RECIPES[useSearchParams().get('idea') ?? ''];
  if (!can('automations:write')) {
    return <Notice>Your role cannot create automations.</Notice>;
  }
  return (
    <AutomationForm
      initial={idea?.draft ?? EMPTY_DRAFT}
      submitLabel="Create automation"
      onSubmit={async (draft) => {
        const path = `/businesses/${business.id}/automations`;
        const { id } = await api<AutomationDto>('POST', path, draft);
        await client.invalidateQueries({ queryKey: ['automations', business.id] });
        router.push(`/dashboard/${business.id}/automations/${id}`);
      }}
    />
  );
}

export default function NewAutomationPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="New automation" />
      <Suspense fallback={<Skeleton className="h-96" />}>
        <NewAutomation />
      </Suspense>
    </div>
  );
}
