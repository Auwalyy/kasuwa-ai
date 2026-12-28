'use client';

import { useBusiness } from '@/components/dashboard/business-context';
import { PaymentsPanel } from '@/components/integrations/payments-panel';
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
          {can('payments:connect') ? (
            <PaymentsPanel />
          ) : (
            <Notice>Only the owner can connect Paystack or Flutterwave.</Notice>
          )}
          <p className="text-muted text-sm">Instagram and website chat cannot be connected yet.</p>
        </>
      ) : (
        <Notice>Only owners and admins can manage integrations.</Notice>
      )}
    </div>
  );
}
