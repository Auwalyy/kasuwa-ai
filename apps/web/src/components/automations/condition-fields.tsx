'use client';

import type { AutomationCondition } from '@kasuwa/shared-types';
import { useState } from 'react';
import { SelectField, TextField } from '@/components/ui/field';
import { CHANNEL_LABELS, LEAD_LABELS, toOptions } from '@/lib/labels';
import { moneyToText, parseMoney } from '@/lib/money';

const FIELDS = {
  tag: 'Customer tag',
  leadStatus: 'Customer status',
  channel: 'Channel',
  orderTotal: 'Order total',
};
const IS = [
  { value: 'is', label: 'is' },
  { value: 'is_not', label: 'is not' },
];
const AMOUNT = [
  { value: 'at_least', label: 'is at least' },
  { value: 'below', label: 'is below' },
];

export function newCondition(field: string): AutomationCondition {
  if (field === 'orderTotal') return { field, op: 'at_least', value: 0 };
  if (field === 'channel') return { field, op: 'is', value: 'whatsapp' };
  if (field === 'leadStatus') return { field, op: 'is', value: 'new' };
  return { field: 'tag', op: 'is', value: '' };
}

interface Props {
  condition: AutomationCondition;
  forOrders: boolean;
  currency: string;
  onChange: (condition: AutomationCondition) => void;
}

export function ConditionFields({ condition, forOrders, currency, onChange }: Props) {
  const { field, op, value } = condition;
  const [amount, setAmount] = useState(field === 'orderTotal' && value ? moneyToText(value) : '');
  // The three parts always belong to the same kind of condition.
  const change = (part: object) => onChange({ ...condition, ...part });
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <SelectField
        label="If"
        options={toOptions(FIELDS).filter((o) => forOrders || o.value !== 'orderTotal')}
        value={field}
        onChange={(e) => onChange(newCondition(e.target.value))}
      />
      <SelectField
        label="Comparison"
        options={field === 'orderTotal' ? AMOUNT : IS}
        value={op}
        onChange={(e) => change({ op: e.target.value })}
      />
      {field === 'orderTotal' ? (
        <TextField
          label={`Amount (${currency})`}
          inputMode="decimal"
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value);
            change({ value: parseMoney(e.target.value) ?? 0 });
          }}
        />
      ) : field === 'tag' ? (
        <TextField
          label="Tag"
          maxLength={30}
          value={value}
          onChange={(e) => change({ value: e.target.value })}
        />
      ) : (
        <SelectField
          label="Value"
          options={toOptions(field === 'channel' ? CHANNEL_LABELS : LEAD_LABELS)}
          value={value}
          onChange={(e) => change({ value: e.target.value })}
        />
      )}
    </div>
  );
}
