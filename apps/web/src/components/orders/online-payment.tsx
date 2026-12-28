'use client';

import {
  PAYMENT_PROVIDER_LABELS,
  type OrderDetailDto,
  type OrderPaymentsDto,
  type PaymentProviderName,
} from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { LoadError, Notice, Panel } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { api } from '@/lib/api';
import { PaymentProblem } from './payment-problem';

interface Props {
  order: OrderDetailDto;
  path: string;
  onChange: () => Promise<unknown>;
}

export function OnlinePayment({ order, path, onChange }: Props) {
  const { business, can } = useBusiness();
  const client = useQueryClient();
  const [chosen, setChosen] = useState<PaymentProviderName>();
  const [copied, setCopied] = useState(false);
  const isPayable = order.status === 'open' && order.paymentStatus === 'unpaid';
  const queryKey = ['order-payments', path];
  const { data, error, refetch } = useQuery({
    queryKey,
    queryFn: () => api<OrderPaymentsDto>('GET', `${path}/payments`),
  });
  const create = useMutation({
    mutationFn: () =>
      api<OrderPaymentsDto>('POST', `${path}/payment-link`, chosen ? { provider: chosen } : {}),
    onSuccess: async (result) => {
      setCopied(false);
      client.setQueryData(queryKey, result);
      await onChange();
    },
  });
  const check = useMutation({
    mutationFn: () => api('POST', `${path}/check-payment`),
    onSuccess: async () => {
      await refetch();
      await onChange();
    },
  });
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data || (!isPayable && data.problems.length === 0)) return null;
  const { accounts, link, problems } = data;
  const selected = chosen ?? link?.provider ?? accounts[0]?.provider;
  const mode = accounts.find((a) => a.provider === selected)?.mode;
  const needsLink = !link || (chosen && chosen !== link.provider);
  return (
    <Panel title="Online payment">
      <div className="space-y-4">
        {problems.map((problem) => (
          <PaymentProblem
            key={problem.id}
            problem={problem}
            onSolved={async () => {
              await refetch();
              await onChange();
            }}
          />
        ))}
        {isPayable && accounts.length === 0 && (
          <p className="text-muted text-sm">
            {can('payments:connect') ? (
              <>
                Connect Paystack or Flutterwave under{' '}
                <Link
                  href={`/dashboard/${business.id}/integrations`}
                  className="text-brand font-semibold hover:underline"
                >
                  Integrations
                </Link>{' '}
                to send payment links.
              </>
            ) : (
              'The owner can connect Paystack or Flutterwave to send payment links.'
            )}
          </p>
        )}
        {isPayable && accounts.length > 0 && (
          <>
            {mode === 'test' && (
              <Notice>
                Test mode: no money is moved. Do not send this link to a real customer.
              </Notice>
            )}
            {accounts.length > 1 && can('orders:write') && (
              <SelectField
                label="Pay with"
                options={accounts.map(({ provider }) => ({
                  value: provider,
                  label: PAYMENT_PROVIDER_LABELS[provider],
                }))}
                value={selected ?? ''}
                onChange={(e) => setChosen(e.target.value as PaymentProviderName)}
              />
            )}
            {link && !needsLink && (
              <TextField
                label="Payment link"
                readOnly
                hint="It shows the order number and the amount, and works until the order is paid or cancelled."
                value={link.url}
                onFocus={(e) => e.target.select()}
              />
            )}
            {create.error && <Notice tone="error">{create.error.message}</Notice>}
            {check.error && <Notice tone="error">{check.error.message}</Notice>}
            {can('orders:write') && (
              <div className="flex flex-wrap gap-2">
                {needsLink ? (
                  <Button size="sm" pending={create.isPending} onClick={() => create.mutate()}>
                    {link ? 'Change provider' : 'Create payment link'}
                  </Button>
                ) : (
                  <>
                    <Button
                      size="sm"
                      onClick={() =>
                        // Without permission to copy, the link can still be selected above.
                        void navigator.clipboard
                          .writeText(link.url)
                          .then(() => setCopied(true))
                          .catch(() => setCopied(false))
                      }
                    >
                      {copied ? 'Copied' : 'Copy link'}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      pending={check.isPending}
                      onClick={() => check.mutate()}
                    >
                      Check payment now
                    </Button>
                  </>
                )}
              </div>
            )}
            {check.isSuccess && (
              <Notice>
                {PAYMENT_PROVIDER_LABELS[link?.provider ?? 'paystack']} has not confirmed a payment
                of the full amount yet.
              </Notice>
            )}
          </>
        )}
      </div>
    </Panel>
  );
}
