'use client';

import type { OrderDetailDto } from '@kasuwa/shared-types';
import { useState } from 'react';
import { Panel } from '@/components/ui/feedback';
import { TextArea, TextField } from '@/components/ui/field';
import { FormDialog } from '@/components/ui/form-dialog';
import { moneyToText, parseMoney } from '@/lib/money';

export interface DeliveryDetails {
  deliveryAddress: string;
  deliveryContactName: string;
  deliveryContactPhone: string;
  deliveryInstructions: string;
}
export const NO_DETAILS: DeliveryDetails = {
  deliveryAddress: '',
  deliveryContactName: '',
  deliveryContactPhone: '',
  deliveryInstructions: '',
};

export function DeliveryFields({
  value,
  onChange,
}: {
  value: DeliveryDetails;
  onChange: (value: DeliveryDetails) => void;
}) {
  return (
    <>
      <TextArea
        label="Delivery address (optional)"
        rows={2}
        maxLength={500}
        value={value.deliveryAddress}
        onChange={(e) => onChange({ ...value, deliveryAddress: e.target.value })}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Received by (optional)"
          hint="If this is someone else"
          maxLength={100}
          value={value.deliveryContactName}
          onChange={(e) => onChange({ ...value, deliveryContactName: e.target.value })}
        />
        <TextField
          label="Their phone (optional)"
          type="tel"
          maxLength={30}
          value={value.deliveryContactPhone}
          onChange={(e) => onChange({ ...value, deliveryContactPhone: e.target.value })}
        />
      </div>
      <TextField
        label="Instructions for the rider (optional)"
        maxLength={500}
        value={value.deliveryInstructions}
        onChange={(e) => onChange({ ...value, deliveryInstructions: e.target.value })}
      />
    </>
  );
}

interface Props {
  order: OrderDetailDto;
  editable: boolean;
  onSave: (body: object) => Promise<unknown>;
}

export function DeliveryPanel({ order, editable, onSave }: Props) {
  const stored: DeliveryDetails = {
    deliveryAddress: order.deliveryAddress ?? '',
    deliveryContactName: order.deliveryContact.name ?? '',
    deliveryContactPhone: order.deliveryContact.phone ?? '',
    deliveryInstructions: order.deliveryInstructions ?? '',
  };
  const [details, setDetails] = useState(stored);
  const [fee, setFee] = useState('');
  const canChangeFee = order.paymentStatus === 'unpaid' || order.paymentStatus === 'partially_paid';
  const amount = fee.trim() ? parseMoney(fee) : 0;
  const rows = [
    ['Address', order.deliveryAddress],
    [
      'Received by',
      [order.deliveryContact.name, order.deliveryContact.phone].filter(Boolean).join(', '),
    ],
    ['Instructions', order.deliveryInstructions],
    ['Courier', order.courier],
    ['Tracking', order.trackingReference],
  ].filter(([, value]) => value);
  return (
    <Panel title="Delivery">
      <div className="space-y-4">
        {rows.length === 0 ? (
          <p className="text-muted text-sm">No delivery details yet.</p>
        ) : (
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[8rem_1fr]">
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted">{label}</dt>
                <dd className="break-words whitespace-pre-wrap">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {editable && (
          <FormDialog
            label="Change delivery"
            title="Delivery"
            disabled={amount === null}
            onOpen={() => {
              setDetails(stored);
              setFee(order.deliveryFee ? moneyToText(order.deliveryFee) : '');
            }}
            onConfirm={() => onSave({ ...details, ...(canChangeFee && { deliveryFee: amount }) })}
          >
            <DeliveryFields value={details} onChange={setDetails} />
            {canChangeFee && (
              <TextField
                label={`Delivery fee (${order.currency})`}
                hint="Changes the total. Payment links then ask for the new amount."
                inputMode="decimal"
                value={fee}
                error={amount === null ? 'Enter an amount, such as 2500' : undefined}
                onChange={(e) => setFee(e.target.value)}
              />
            )}
          </FormDialog>
        )}
      </div>
    </Panel>
  );
}
