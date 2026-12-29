'use client';

import { PAYMENT_PROVIDER_LABELS, type PayPageDto } from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { LoadError, Notice, Skeleton } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/money';

/** How often we ask after the customer came back: for about a minute. */
const MAX_CHECKS = 12;
const CHECK_EVERY = 5_000;

function PayForm({ page, path }: { page: PayPageDto; path: string }) {
  const [email, setEmail] = useState('');
  const checkout = useMutation({
    mutationFn: () =>
      api<{ url: string }>('POST', `${path}/checkout`, page.needsEmail ? { email } : {}),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const provider = PAYMENT_PROVIDER_LABELS[page.provider];
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        checkout.mutate();
      }}
    >
      {page.needsEmail && (
        <TextField
          label="Email address"
          type="email"
          autoComplete="email"
          hint={`${provider} sends your receipt there.`}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      )}
      {checkout.error && <Notice tone="error">{checkout.error.message}</Notice>}
      {/* It stays busy while the browser leaves this page. */}
      <Button
        type="submit"
        className="w-full"
        pending={checkout.isPending || checkout.isSuccess}
        disabled={page.needsEmail && !email.trim()}
      >
        Pay {formatMoney(page.amount, page.currency)}
      </Button>
      <p className="text-muted text-sm">
        You pay on the secure page of {provider}. Never send your card details or PIN in a chat.
      </p>
    </form>
  );
}

function Details({ page, path, waiting }: { page: PayPageDto; path: string; waiting: boolean }) {
  return (
    <div className="border-line bg-surface space-y-6 rounded-xl border p-6">
      <div>
        <p className="text-muted">{page.businessName}</p>
        <h1 className="text-xl font-bold">Order #{page.orderNumber}</h1>
        <p className="mt-2 text-3xl font-bold tabular-nums">
          {formatMoney(page.amount, page.currency)}
        </p>
        {page.alreadyPaid > 0 && (
          <p className="text-muted mt-1 text-sm">
            Still to be paid. {formatMoney(page.alreadyPaid, page.currency)} was received before.
          </p>
        )}
      </div>
      {page.test && <Notice>Test mode: no money is moved.</Notice>}
      {page.status === 'paid' && <Notice>Your payment is confirmed. Thank you!</Notice>}
      {page.status === 'closed' && (
        <Notice>This order cannot be paid any more. Please contact {page.businessName}.</Notice>
      )}
      {page.status === 'unavailable' && (
        <Notice tone="error">
          Online payment is not available at the moment. Please ask {page.businessName} how to pay.
        </Notice>
      )}
      {page.status === 'payable' &&
        (waiting ? (
          <Notice>
            Checking your payment with {PAYMENT_PROVIDER_LABELS[page.provider]}. This can take a
            minute.
          </Notice>
        ) : (
          <PayForm page={page} path={path} />
        ))}
    </div>
  );
}

export function PayPage({ token, returned }: { token: string; returned: boolean }) {
  const path = `/pay/${encodeURIComponent(token)}`;
  const client = useQueryClient();
  const key = ['pay', token];
  const page = useQuery({
    queryKey: key,
    queryFn: () => api<PayPageDto>('GET', path),
    retry: false,
  });
  const [checks, setChecks] = useState(0);
  const waiting = returned && page.data?.status === 'payable' && checks < MAX_CHECKS;
  // What the address says about the payment is ignored. The server asks the provider.
  useQuery({
    queryKey: ['pay-check', token],
    enabled: waiting,
    refetchInterval: CHECK_EVERY,
    retry: false,
    queryFn: async () => {
      try {
        const result = await api<PayPageDto>('POST', `${path}/check`);
        client.setQueryData(key, result);
      } finally {
        setChecks((n) => n + 1);
      }
      return null;
    },
  });
  return (
    <main className="mx-auto min-h-dvh max-w-md px-6 py-12">
      {page.data ? (
        <div className="space-y-4">
          {returned && page.data.status === 'payable' && !waiting && (
            <Notice>
              Your payment is not confirmed yet. If you have paid, you do not need to pay again: the
              business sees it as soon as it is confirmed.
            </Notice>
          )}
          <Details page={page.data} path={path} waiting={waiting} />
        </div>
      ) : page.error ? (
        <LoadError error={page.error} retry={() => void page.refetch()} />
      ) : (
        <Skeleton className="h-64" />
      )}
      <p className="text-muted mt-6 text-center text-sm">Payment link by KASUWA AI</p>
    </main>
  );
}
