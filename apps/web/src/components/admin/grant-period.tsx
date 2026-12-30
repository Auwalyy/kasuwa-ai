'use client';

import type { PlatformPlanDto } from '@kasuwa/shared-types';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { SelectField, TextField } from '@/components/ui/field';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { parseMoney } from '@/lib/money';
import { ReasonField } from './parts';

/** Time that was paid by bank transfer, or a gift. */
export function GrantPeriod({ path, onDone }: { path: string; onDone: () => unknown }) {
  const plans = useQuery({
    queryKey: ['platform', 'plans'],
    queryFn: () => api<PlatformPlanDto[]>('GET', '/platform/plans'),
  });
  const [planId, setPlanId] = useState('');
  const [months, setMonths] = useState('1');
  const [amount, setAmount] = useState('0');
  const [reason, setReason] = useState('');
  // Stays the same when the request is repeated after a broken connection.
  const [idempotencyKey, setKey] = useState('');
  const kobo = parseMoney(amount);
  return (
    <FormDialog
      label="Give time"
      title="Give time on a plan"
      description="For a payment that you received outside the app, or as a gift. A larger plan starts at once and ends the current one. Otherwise it follows the time that is there."
      onOpen={() => {
        setKey(crypto.randomUUID());
        setPlanId((id) => id || (plans.data?.[0]?.id ?? ''));
      }}
      disabled={kobo === null || !planId}
      onConfirm={async () => {
        const input = { planId, months: Number(months), amount: kobo, idempotencyKey, reason };
        await api('POST', `${path}/periods`, input);
        setReason('');
        await onDone();
      }}
    >
      <SelectField
        label="Plan"
        value={planId}
        onChange={(e) => setPlanId(e.target.value)}
        options={(plans.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
      />
      <TextField
        label="Months"
        type="number"
        min={1}
        max={24}
        required
        value={months}
        onChange={(e) => setMonths(e.target.value)}
      />
      <TextField
        label="Amount received in naira"
        hint="0 for a gift"
        inputMode="decimal"
        required
        value={amount}
        error={kobo === null ? 'Enter an amount, such as 10000' : undefined}
        onChange={(e) => setAmount(e.target.value)}
      />
      <ReasonField value={reason} onChange={setReason} />
    </FormDialog>
  );
}

export function ExtendTrial({ path, onDone }: { path: string; onDone: () => unknown }) {
  const [days, setDays] = useState('7');
  const [reason, setReason] = useState('');
  return (
    <FormDialog
      label="Extend trial"
      title="Extend the free trial"
      description="The days are added to the end of the trial, or to today if it is over."
      onConfirm={async () => {
        await api('POST', `${path}/trial`, { days: Number(days), reason });
        setReason('');
        await onDone();
      }}
    >
      <TextField
        label="Days"
        type="number"
        min={1}
        max={90}
        required
        value={days}
        onChange={(e) => setDays(e.target.value)}
      />
      <ReasonField value={reason} onChange={setReason} />
    </FormDialog>
  );
}
