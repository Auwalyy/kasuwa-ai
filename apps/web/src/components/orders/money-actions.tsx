'use client';

import type { OrderDetailDto } from '@kasuwa/shared-types';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Notice, Panel } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { FormDialog } from '@/components/ui/form-dialog';
import { ApiError } from '@/lib/api';
import { PAYMENT_METHOD_LABELS, toOptions } from '@/lib/labels';
import { formatMoney, moneyToText, parseMoney } from '@/lib/money';
import type { Act } from './fulfilment-actions';

const METHODS = toOptions(PAYMENT_METHOD_LABELS);

export function RecordPayment({ order, act }: { order: OrderDetailDto; act: Act }) {
  const { balance, currency } = order;
  const [method, setMethod] = useState('bank_transfer');
  const [reference, setReference] = useState('');
  const [text, setText] = useState(moneyToText(balance));
  const [sharedReference, setShared] = useState(false);
  // One key per content, so that pressing twice does not record the money twice.
  const [idempotencyKey, setKey] = useState(() => crypto.randomUUID());
  const amount = parseMoney(text);
  // A discount can cover the whole order. Then it only has to be closed.
  const isFree = balance === 0;
  const isValid = isFree || (amount !== null && amount > 0 && amount <= balance);
  const record = useMutation({
    mutationFn: () =>
      act('payment', {
        method,
        reference,
        ...(!isFree && { amount }),
        idempotencyKey,
        sharedReference,
      }),
  });
  const isKnown = record.error instanceof ApiError && record.error.code === 'DUPLICATE_REFERENCE';
  const changed = () => {
    setKey(crypto.randomUUID());
    setShared(false);
    record.reset();
  };
  return (
    <Panel
      title="Record payment"
      description="Check that the money is in your account first. A screenshot from the customer is not proof."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          record.mutate();
        }}
      >
        {record.error && <Notice tone="error">{record.error.message}</Notice>}
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField
            label={`Amount (${currency})`}
            inputMode="decimal"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              changed();
            }}
            disabled={isFree}
            error={isValid ? undefined : `Enter an amount up to ${formatMoney(balance, currency)}`}
          />
          <SelectField
            label="How was it paid?"
            options={METHODS}
            value={method}
            onChange={(e) => {
              setMethod(e.target.value);
              changed();
            }}
          />
          <TextField
            label="Reference (optional)"
            maxLength={100}
            value={reference}
            onChange={(e) => {
              setReference(e.target.value);
              changed();
            }}
          />
        </div>
        {(isKnown || sharedReference) && (
          <label className="flex min-h-9 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="accent-brand size-4"
              checked={sharedReference}
              onChange={(e) => setShared(e.target.checked)}
            />
            I checked my account: this one transfer pays for several orders
          </label>
        )}
        <Button type="submit" size="sm" pending={record.isPending} disabled={!isValid}>
          {isFree || amount === balance ? 'Mark as paid' : 'Record part payment'}
        </Button>
      </form>
    </Panel>
  );
}

export function RecordRefund({ order, act }: { order: OrderDetailDto; act: Act }) {
  const { currency } = order;
  const kept = order.paidAmount - order.refundedAmount;
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [idempotencyKey, setKey] = useState(() => crypto.randomUUID());
  const amount = parseMoney(text);
  const isValid = amount !== null && amount > 0 && amount <= kept;
  // Until everything is paid, only the whole amount can be returned.
  const isWhole = order.paymentStatus !== 'paid';
  return (
    <FormDialog
      label="Record refund"
      title="Record a refund"
      description="This does not send any money. Return it to the customer first."
      danger
      disabled={!isValid}
      onOpen={() => {
        setText(moneyToText(kept));
        setKey(crypto.randomUUID());
      }}
      onConfirm={async () => {
        await act('refund', { amount, reason, idempotencyKey });
        setReason('');
      }}
    >
      <TextField
        label={`Amount (${currency})`}
        inputMode="decimal"
        readOnly={isWhole}
        value={text}
        error={isValid ? undefined : `Enter an amount up to ${formatMoney(kept, currency)}`}
        onChange={(e) => {
          setText(e.target.value);
          setKey(crypto.randomUUID());
        }}
      />
      <TextField
        label="Reason"
        required
        minLength={2}
        maxLength={400}
        value={reason}
        onChange={(e) => {
          setReason(e.target.value);
          setKey(crypto.randomUUID());
        }}
      />
    </FormDialog>
  );
}
