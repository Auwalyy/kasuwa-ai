'use client';

import { FULFILMENT_STEPS, type FulfilmentStatus, type OrderDetailDto } from '@kasuwa/shared-types';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { FormDialog } from '@/components/ui/form-dialog';
import { ReasonButton } from '@/components/ui/reason-button';

export type Act = (action: string, body: object) => Promise<unknown>;

const SIMPLE: Partial<Record<FulfilmentStatus, string>> = {
  processing: 'Start packing',
  ready: 'Ready for dispatch',
  delivered: 'Mark as delivered',
};

function Ship({ act, isAgain, isPaid }: { act: Act; isAgain: boolean; isPaid: boolean }) {
  const [courier, setCourier] = useState('');
  const [trackingReference, setTracking] = useState('');
  return (
    <FormDialog
      label={isAgain ? 'Send again' : 'Mark as shipped'}
      title="Who delivers it?"
      description="For your records. KASUWA AI is not connected to delivery companies, so you update the delivery here yourself."
      onConfirm={() => act('fulfilment', { status: 'shipped', courier, trackingReference })}
    >
      {!isPaid && <Notice>This order is not fully paid yet.</Notice>}
      <TextField
        label="Courier or rider (optional)"
        maxLength={100}
        value={courier}
        onChange={(e) => setCourier(e.target.value)}
      />
      <TextField
        label="Tracking number (optional)"
        maxLength={100}
        value={trackingReference}
        onChange={(e) => setTracking(e.target.value)}
      />
    </FormDialog>
  );
}

function Return({ order, act }: { order: OrderDetailDto; act: Act }) {
  const isFailed = order.fulfilmentStatus === 'delivery_failed';
  const lines = order.items
    .map((i) => ({ ...i, left: i.quantity - i.returnedQuantity }))
    .filter((i) => i.left > 0);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [restock, setRestock] = useState(true);
  // One key per content: sending again after a lost connection cannot add the stock twice.
  const [idempotencyKey, setKey] = useState(() => crypto.randomUUID());
  const changed = () => setKey(crypto.randomUUID());
  const items = lines
    .map((i) => ({
      variantId: i.variantId,
      quantity: isFailed ? i.left : Number(quantities[i.variantId] ?? 0),
    }))
    .filter((i) => i.quantity > 0);
  return (
    <FormDialog
      label={isFailed ? 'Goods are back' : 'Record return'}
      title="What came back?"
      description="This does not refund any money."
      disabled={items.length === 0}
      onConfirm={async () => {
        await act('return', { idempotencyKey, reason, restock, items });
        setQuantities({});
        setReason('');
        changed();
      }}
    >
      {isFailed ? (
        <ul className="text-sm">
          {lines.map((i) => (
            <li key={i.variantId}>
              {i.left} × {i.name}
            </li>
          ))}
        </ul>
      ) : (
        lines.map((i) => (
          <TextField
            key={i.variantId}
            label={`${i.name} (up to ${i.left})`}
            type="number"
            min={0}
            max={i.left}
            step={1}
            value={quantities[i.variantId] ?? ''}
            onChange={(e) => {
              setQuantities({ ...quantities, [i.variantId]: e.target.value });
              changed();
            }}
          />
        ))
      )}
      <TextField
        label="Reason"
        required
        minLength={2}
        maxLength={500}
        value={reason}
        onChange={(e) => {
          setReason(e.target.value);
          changed();
        }}
      />
      <label className="flex min-h-9 items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="accent-brand size-4"
          checked={restock}
          onChange={(e) => {
            setRestock(e.target.checked);
            changed();
          }}
        />
        It can be sold again, so add it to the stock
      </label>
    </FormDialog>
  );
}

/** Shows only the steps that are possible now. The API checks them again. */
export function FulfilmentActions({ order, act }: { order: OrderDetailDto; act: Act }) {
  const { fulfilmentStatus, paymentStatus } = order;
  const step = useMutation({ mutationFn: (status: string) => act('fulfilment', { status }) });
  const steps: readonly FulfilmentStatus[] = FULFILMENT_STEPS[fulfilmentStatus];
  return (
    <>
      {steps.map((status) =>
        status === 'shipped' ? (
          <Ship
            key={status}
            act={act}
            isAgain={fulfilmentStatus === 'delivery_failed'}
            isPaid={paymentStatus === 'paid'}
          />
        ) : status === 'delivery_failed' ? (
          <ReasonButton
            key={status}
            label="Delivery failed"
            title="Why did the delivery fail?"
            description="You can send it again afterwards, or record that the goods came back."
            onConfirm={(reason) => act('fulfilment', { status, reason })}
          />
        ) : (
          <Button
            key={status}
            variant="outline"
            size="sm"
            pending={step.isPending && step.variables === status}
            onClick={() => step.mutate(status)}
          >
            {SIMPLE[status]}
          </Button>
        ),
      )}
      {(fulfilmentStatus === 'delivered' || fulfilmentStatus === 'delivery_failed') && (
        <Return order={order} act={act} />
      )}
      {step.error && <Notice tone="error">{step.error.message}</Notice>}
    </>
  );
}
