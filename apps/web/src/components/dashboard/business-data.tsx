'use client';

import { MESSAGE_MONTHS } from '@kasuwa/validators';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { PasswordDialog } from '@/components/account/password-dialog';
import { Button } from '@/components/ui/button';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { Notice, Panel } from '@/components/ui/feedback';
import { SelectField } from '@/components/ui/field';
import { useSessionActions } from '@/hooks/use-session';
import { api } from '@/lib/api';
import { download } from '@/lib/download';
import { formatDate } from '@/lib/utils';
import { useBusiness } from './business-context';

function Retention() {
  const { business } = useBusiness();
  const { refresh } = useSessionActions();
  const saved = business.messageMonths?.toString() ?? '';
  const [months, setMonths] = useState(saved);
  return (
    <div className="flex flex-wrap items-end gap-3">
      <SelectField
        label="Delete messages after"
        options={[
          { value: '', label: 'Never' },
          ...MESSAGE_MONTHS.map((m) => ({ value: m.toString(), label: `${m} months` })),
        ]}
        value={months}
        onChange={(e) => setMonths(e.target.value)}
      />
      {months !== saved && (
        <ConfirmButton
          label="Save"
          size="md"
          title={months ? `Delete messages after ${months} months?` : 'Keep all messages?'}
          description={
            months
              ? `All messages that are older than ${months} months are deleted within an hour, and from then on every day. This cannot be undone. Customers and orders stay.`
              : 'From now on, no messages are deleted because of their age.'
          }
          onConfirm={async () => {
            await api('PATCH', `/businesses/${business.id}/retention`, {
              months: months ? Number(months) : null,
            });
            await refresh();
          }}
        />
      )}
    </div>
  );
}

/** For owners: take everything along, limit what is kept, or end it all. */
export function BusinessDataPanel() {
  const { business } = useBusiness();
  const { refresh } = useSessionActions();
  return (
    <Panel
      title="Data of the business"
      description="Your data is yours. The download is one JSON file with customers, messages, products, orders and more, without passwords and keys. Keep it safe, because it contains details of your customers."
    >
      <div className="space-y-6">
        <PasswordDialog
          label="Download everything"
          title="Download all data"
          description="The download appears under Recent activity. It can take a while for a large business."
          onConfirm={(password) =>
            download(`/businesses/${business.id}/export`, { password }, 'kasuwa-export.json')
          }
        />
        <Retention />
        {!business.deletionAt && (
          <PasswordDialog
            label="Delete business"
            title={`Delete ${business.name}?`}
            description="Everything is deleted in 14 days: customers, conversations, products, orders and the team. Until then, any owner can stop it. Paid time is not refunded. Download your data first if you still need it."
            danger
            onConfirm={async (password) => {
              await api('POST', `/businesses/${business.id}/deletion`, { password });
              await refresh();
            }}
          />
        )}
      </div>
    </Panel>
  );
}

/** Everyone in the team sees it on every page. Only owners can stop it. */
export function DeletionBanner() {
  const { business, can } = useBusiness();
  const { refresh } = useSessionActions();
  const keep = useMutation({
    mutationFn: () => api('DELETE', `/businesses/${business.id}/deletion`),
    onSuccess: refresh,
  });
  if (!business.deletionAt) return null;
  return (
    <div className="mb-6 space-y-2">
      <Notice tone="error">
        {business.name} and all its data will be deleted on {formatDate(business.deletionAt)}.
        {keep.error && ` ${keep.error.message}`}
      </Notice>
      {can('business:close') && (
        <Button size="sm" variant="outline" pending={keep.isPending} onClick={() => keep.mutate()}>
          Keep the business
        </Button>
      )}
    </div>
  );
}
