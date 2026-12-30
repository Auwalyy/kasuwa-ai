'use client';

import { PLAN_LIMITS, type PlatformPlanDto } from '@kasuwa/shared-types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useIsAdmin } from '@/components/admin/parts';
import { PlanLimitsList } from '@/components/billing/usage';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { FormDialog } from '@/components/ui/form-dialog';
import { Badge, PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';
import { LIMIT_LABELS } from '@/lib/billing';
import { formatMoney, moneyToText, parseMoney } from '@/lib/money';

type Form = Record<string, string>;
const text = (value: number | null) => (value === null ? '' : String(value));

const toForm = (p?: PlatformPlanDto): Form => ({
  name: p?.name ?? '',
  description: p?.description ?? '',
  price: p && p.price !== null ? moneyToText(p.price) : '',
  aiBudgetUsd: text(p?.aiBudgetUsd ?? null),
  position: String(p?.position ?? 10),
  ...Object.fromEntries(PLAN_LIMITS.map((name) => [name, text(p?.limits[name] ?? null)])),
});

function PlanDialog({ plan, onDone }: { plan?: PlatformPlanDto; onDone: () => unknown }) {
  const [form, setForm] = useState(() => toForm(plan));
  const [visible, setVisible] = useState(plan?.visible ?? false);
  const field = (name: string, label: string, props: object = {}) => (
    <TextField
      label={label}
      value={form[name] ?? ''}
      onChange={(e) => setForm({ ...form, [name]: e.target.value })}
      {...props}
    />
  );
  const number = (name: string) => (form[name] ? Number(form[name]) : null);
  const price = form.price ? parseMoney(form.price) : null;
  const isPriceWrong = Boolean(form.price) && price === null;
  return (
    <FormDialog
      label={plan ? 'Change' : 'Add a plan'}
      title={plan ? `Change ${plan.name}` : 'Add a plan'}
      description="New prices count for new payments. New limits count at once for everyone who has the plan. An empty field means without a limit."
      onOpen={() => {
        setForm(toForm(plan));
        setVisible(plan?.visible ?? false);
      }}
      disabled={isPriceWrong}
      onConfirm={async () => {
        await api(plan ? 'PATCH' : 'POST', `/platform/plans${plan ? `/${plan.id}` : ''}`, {
          name: form.name,
          description: form.description,
          price,
          limits: Object.fromEntries(PLAN_LIMITS.map((name) => [name, number(name)])),
          aiBudgetUsd: number('aiBudgetUsd'),
          position: Number(form.position),
          visible,
        });
        await onDone();
      }}
    >
      {field('name', 'Name', { required: true, maxLength: 40 })}
      {field('description', 'Description', { maxLength: 200 })}
      {field('price', 'Price per month in naira', {
        inputMode: 'decimal',
        hint: 'Empty: on request, so it cannot be bought online',
        error: isPriceWrong ? 'Enter an amount, such as 10000' : undefined,
      })}
      {PLAN_LIMITS.map((name) => (
        <div key={name}>{field(name, LIMIT_LABELS[name], { type: 'number', min: 0 })}</div>
      ))}
      {field('aiBudgetUsd', 'Highest AI cost per month in US dollars', {
        type: 'number',
        min: 0,
        step: 'any',
        hint: 'Protects you against very long conversations. Empty: the default of the server.',
      })}
      {field('position', 'Place in the list', { type: 'number', min: 0, required: true })}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="accent-brand size-4"
          checked={visible}
          onChange={(e) => setVisible(e.target.checked)}
        />
        Show on the website and sell
      </label>
    </FormDialog>
  );
}

export default function PlansPage() {
  const isAdmin = useIsAdmin();
  const client = useQueryClient();
  const { data, error, refetch } = useQuery({
    queryKey: ['platform', 'plans'],
    queryFn: () => api<PlatformPlanDto[]>('GET', '/platform/plans'),
  });
  const reload = () => client.invalidateQueries({ queryKey: ['platform', 'plans'] });
  return (
    <>
      <PageHeader title="Plans">{isAdmin && <PlanDialog onDone={reload} />}</PageHeader>
      <Notice>
        The first prices and limits are a proposal. Talk to merchants before you start to charge.
      </Notice>
      {error && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-64" />}
      <div className="grid gap-6 md:grid-cols-2">
        {data?.map((plan) => (
          <Panel key={plan.id} title={plan.name} description={plan.description}>
            <p className="mb-4 flex items-center gap-3 text-xl font-bold">
              {plan.price === null ? 'On request' : formatMoney(plan.price, plan.currency)}
              {!plan.visible && <Badge>Hidden</Badge>}
            </p>
            <PlanLimitsList limits={plan.limits} />
            <p className="text-muted my-4 text-sm">
              Highest AI cost:{' '}
              {plan.aiBudgetUsd === null ? 'default of the server' : `$${plan.aiBudgetUsd} a month`}
            </p>
            {isAdmin && <PlanDialog plan={plan} onDone={reload} />}
          </Panel>
        ))}
      </div>
    </>
  );
}
