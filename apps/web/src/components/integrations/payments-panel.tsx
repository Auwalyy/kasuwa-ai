'use client';

import {
  PAYMENT_PROVIDERS,
  PAYMENT_PROVIDER_LABELS,
  type PaymentAccountDto,
  type PaymentProviderName,
} from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { Badge } from '@/components/ui/list';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

/** One secret value that is sent to the server and then forgotten here. */
function SecretForm({
  label,
  hint,
  button,
  onSubmit,
}: {
  label: string;
  hint: string;
  button: string;
  onSubmit: (value: string) => Promise<unknown>;
}) {
  const [value, setValue] = useState('');
  const save = useMutation({ mutationFn: () => onSubmit(value), onSuccess: () => setValue('') });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <TextField
        label={label}
        type="password"
        autoComplete="off"
        hint={hint}
        value={value}
        error={save.error?.message}
        onChange={(e) => setValue(e.target.value)}
      />
      <Button type="submit" size="sm" pending={save.isPending} disabled={!value.trim()}>
        {button}
      </Button>
    </form>
  );
}

const copyable = (label: string, value: string) => (
  <TextField label={label} readOnly value={value} onFocus={(e) => e.target.select()} />
);

function Account({
  provider,
  account,
  path,
  onChange,
}: {
  provider: PaymentProviderName;
  account: PaymentAccountDto | undefined;
  path: string;
  onChange: () => Promise<unknown>;
}) {
  const name = PAYMENT_PROVIDER_LABELS[provider];
  const connect = async (secretKey: string) => {
    await api('POST', path, { provider, secretKey });
    await onChange();
  };
  const keyForm = (button: string) => (
    <SecretForm
      label={`${name} secret key`}
      hint="Stored encrypted, and never shown again. Start with a test key: then no money is moved."
      button={button}
      onSubmit={connect}
    />
  );
  return (
    <section aria-label={name} className="border-line space-y-4 rounded-lg border p-4">
      <h3 className="flex items-center gap-3 font-semibold">
        {name}
        {account && (
          <Badge tone={account.error ? 'bad' : account.mode === 'live' ? 'good' : 'neutral'}>
            {account.error ? 'Not working' : account.mode === 'live' ? 'Live' : 'Test mode'}
          </Badge>
        )}
      </h3>
      {!account && keyForm(`Connect ${name}`)}
      {account && (
        <>
          {account.error && <Notice tone="error">{account.error}</Notice>}
          <div className="space-y-4 text-sm">
            <p>
              For instant confirmation, enter this webhook at {name}. Without it, payments are still
              confirmed, but up to an hour later. Check first that no other shop system uses the
              webhook there.
            </p>
            {copyable(`${name} webhook URL`, account.webhookUrl)}
            {account.secretHash && copyable('Secret hash', account.secretHash)}
            <p className="text-muted">
              {account.lastWebhookAt
                ? `Last received: ${formatDateTime(account.lastWebhookAt)}`
                : 'Nothing received yet.'}
            </p>
          </div>
          {provider === 'paystack' && !account.hasSigningSecret && (
            <SecretForm
              label="Webhook signing secret"
              hint={
                account.webhookReady
                  ? 'Recommended, if your Paystack dashboard shows one. It starts with whsec_.'
                  : 'Needed with a restricted key. It starts with whsec_.'
              }
              button="Save signing secret"
              onSubmit={async (signingSecret) => {
                await api('POST', `${path}/paystack/signing-secret`, { signingSecret });
                await onChange();
              }}
            />
          )}
          <details>
            <summary className="cursor-pointer text-sm font-semibold">Replace the key</summary>
            <div className="mt-4">{keyForm('Replace key')}</div>
          </details>
          <ConfirmButton
            label="Disconnect"
            title={`Disconnect ${name}?`}
            description="Payment links stop working, and payments that customers are making right now are no longer confirmed. Your payment history stays."
            onConfirm={async () => {
              await api('DELETE', `${path}/${provider}`);
              await onChange();
            }}
          />
        </>
      )}
    </section>
  );
}

export function PaymentsPanel() {
  const { business } = useBusiness();
  const client = useQueryClient();
  const path = `/businesses/${business.id}/payment-accounts`;
  const queryKey = ['payment-accounts', business.id];
  const { data, error, refetch } = useQuery({
    queryKey,
    queryFn: () => api<PaymentAccountDto[]>('GET', path),
  });
  return (
    <Panel
      title="Online payments"
      description="Customers pay orders with a link. The money goes directly to your own account at the provider."
    >
      {data ? (
        <div className="space-y-4">
          {PAYMENT_PROVIDERS.map((provider) => (
            <Account
              key={provider}
              provider={provider}
              account={data.find((a) => a.provider === provider)}
              path={path}
              onChange={() => client.invalidateQueries({ queryKey })}
            />
          ))}
        </div>
      ) : error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : (
        <Skeleton className="h-48" />
      )}
    </Panel>
  );
}
