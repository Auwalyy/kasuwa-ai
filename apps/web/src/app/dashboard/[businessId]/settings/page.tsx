'use client';

import {
  PasswordPanel,
  ProfilePanel,
  SessionsPanel,
} from '@/components/dashboard/account-settings';
import { useBusiness } from '@/components/dashboard/business-context';
import { BusinessForm } from '@/components/dashboard/business-form';
import { SupportAccessPanel } from '@/components/dashboard/support-access';
import { Notice, Panel } from '@/components/ui/feedback';
import { useSessionActions } from '@/hooks/use-session';
import { api } from '@/lib/api';

export default function SettingsPage() {
  const { business, session, can } = useBusiness();
  const { refresh } = useSessionActions();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
      <Panel title="Business details">
        {can('business:update') ? (
          <BusinessForm
            business={business}
            submitLabel="Save details"
            savedMessage="Business details saved."
            onSubmit={async (values) => {
              await api('PATCH', `/businesses/${business.id}`, values);
              await refresh();
            }}
          />
        ) : (
          <Notice>Only owners and admins can change business details.</Notice>
        )}
      </Panel>
      {can('business:update') && <SupportAccessPanel />}
      <ProfilePanel name={session.user.name} />
      <PasswordPanel />
      <SessionsPanel />
    </div>
  );
}
