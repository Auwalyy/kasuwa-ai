'use client';

import type { WhatsAppConnectionDto } from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { Badge } from '@/components/ui/list';
import { api } from '@/lib/api';
import { WHATSAPP_STATUS_LABELS } from '@/lib/labels';
import { formatDateTime } from '@/lib/utils';
import { WhatsAppForm } from './whatsapp-form';

interface Props {
  connection: WhatsAppConnectionDto;
  path: string;
  onChange: (connection: WhatsAppConnectionDto | null) => void;
}

function Webhook({ connection }: { connection: WhatsAppConnectionDto }) {
  return (
    <div className="space-y-4">
      <p className="text-sm">
        In your Meta app, open the WhatsApp configuration and enter these two values as the webhook.
        Then subscribe to the field <strong>messages</strong>.
      </p>
      <TextField
        label="Callback URL"
        readOnly
        value={connection.webhookUrl}
        onFocus={(e) => e.target.select()}
      />
      <TextField
        label="Verify token"
        readOnly
        value={connection.verifyToken}
        onFocus={(e) => e.target.select()}
      />
    </div>
  );
}

function Register({ path, onChange }: Omit<Props, 'connection'>) {
  const [pin, setPin] = useState('');
  const register = useMutation({
    mutationFn: () => api<WhatsAppConnectionDto>('POST', `${path}/register`, { pin }),
    onSuccess: onChange,
  });
  return (
    <form
      className="border-line space-y-4 rounded-lg border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        register.mutate();
      }}
    >
      <p className="text-sm">
        Meta does not report this number as connected. A number has to be registered once before it
        can send messages.
      </p>
      <TextField
        label="Two-step verification PIN"
        inputMode="numeric"
        autoComplete="off"
        required
        pattern="\d{6}"
        maxLength={6}
        hint="Six digits. If the number has a PIN already, enter that one. Otherwise choose one and keep it. Meta allows only a few attempts."
        value={pin}
        error={register.error?.message}
        onChange={(e) => setPin(e.target.value)}
      />
      <Button type="submit" size="sm" pending={register.isPending}>
        Register number
      </Button>
    </form>
  );
}

function Connection({ connection: c, path, onChange }: Props) {
  const check = useMutation({
    mutationFn: () => api<WhatsAppConnectionDto>('POST', `${path}/check`),
    onSuccess: onChange,
  });
  const facts = [
    ['Name', c.verifiedName],
    ['Quality rating by Meta', c.qualityRating],
    ['Number status at Meta', c.numberStatus],
    ['Last received from Meta', c.lastWebhookAt && formatDateTime(c.lastWebhookAt)],
  ];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-lg font-semibold">{c.displayPhoneNumber}</span>
        <Badge tone={c.status === 'connected' ? 'good' : c.status === 'error' ? 'bad' : 'neutral'}>
          {WHATSAPP_STATUS_LABELS[c.status]}
        </Badge>
      </div>
      {c.error && <Notice tone="error">{c.error}</Notice>}
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted">{label}</dt>
            <dd className="font-medium">{value ?? 'Unknown'}</dd>
          </div>
        ))}
      </dl>
      {c.status === 'waiting_for_webhook' ? (
        <Webhook connection={c} />
      ) : (
        <details>
          <summary className="cursor-pointer font-semibold">Webhook</summary>
          <div className="mt-4">
            <Webhook connection={c} />
          </div>
        </details>
      )}
      {c.numberStatus !== 'CONNECTED' && <Register path={path} onChange={onChange} />}
      <details>
        <summary className="cursor-pointer font-semibold">Replace the token or number</summary>
        <div className="mt-4">
          <WhatsAppForm connection={c} path={path} onConnected={onChange} />
        </div>
      </details>
      {check.error && <Notice tone="error">{check.error.message}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          pending={check.isPending}
          onClick={() => check.mutate()}
        >
          Check now
        </Button>
        <ConfirmButton
          label="Disconnect"
          title="Disconnect WhatsApp?"
          description="Messages stop in both directions, and the stored token is deleted. Your conversations stay."
          onConfirm={async () => {
            await api('DELETE', path);
            onChange(null);
          }}
        />
      </div>
    </div>
  );
}

export function WhatsAppPanel() {
  const { business } = useBusiness();
  const client = useQueryClient();
  const path = `/businesses/${business.id}/whatsapp`;
  const key = ['whatsapp', business.id];
  const { data, error, refetch } = useQuery({
    queryKey: key,
    queryFn: () => api<WhatsAppConnectionDto | null>('GET', path),
    // Meta confirms the webhook in its own time.
    refetchInterval: ({ state }) => (state.data?.status === 'waiting_for_webhook' ? 3_000 : false),
  });
  const onChange = (connection: WhatsAppConnectionDto | null) => {
    client.setQueryData(key, connection);
  };
  return (
    <Panel
      title="WhatsApp"
      description="Receive and answer WhatsApp messages in your inbox, through Meta’s official WhatsApp Business Platform."
    >
      {data ? (
        <Connection connection={data} path={path} onChange={onChange} />
      ) : data === null ? (
        <WhatsAppForm path={path} onConnected={onChange} />
      ) : error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : (
        <Skeleton className="h-48" />
      )}
    </Panel>
  );
}
