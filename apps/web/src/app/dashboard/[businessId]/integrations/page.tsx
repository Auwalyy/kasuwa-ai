'use client';

import { useBusiness } from '@/components/dashboard/business-context';
import { WhatsAppPanel } from '@/components/integrations/whatsapp-panel';
import { Notice } from '@/components/ui/feedback';
import { PageHeader } from '@/components/ui/list';

export default function IntegrationsPage() {
  const { can } = useBusiness();
  return (
    <div className="space-y-6">
      <PageHeader title="Integrations" />
      {can('integrations:manage') ? (
        <>
          <WhatsAppPanel />
          <p className="text-muted text-sm">Instagram and website chat cannot be connected yet.</p>
        </>
      ) : (
        <Notice>Only owners and admins can manage integrations.</Notice>
      )}
    </div>
  );
}
