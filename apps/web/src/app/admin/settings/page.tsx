'use client';

import type { PlatformHealthDto, PlatformPlanDto, PlatformSettingsDto } from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useIsAdmin } from '@/components/admin/parts';
import { Button } from '@/components/ui/button';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { Badge, PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';

type Save = (change: Partial<PlatformSettingsDto>) => Promise<unknown>;

/** A setting with a clear state, and a button that asks before it changes. */
function Switch({
  title,
  isOn,
  on,
  off,
  turnOn,
  turnOff,
  warning,
  save,
}: {
  title: string;
  isOn: boolean;
  on: string;
  off: string;
  turnOn: string;
  turnOff: string;
  warning: string;
  save: ((value: boolean) => Promise<unknown>) | null;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 py-4">
      <div className="max-w-xl">
        <p className="font-medium">{title}</p>
        <p className="text-muted text-sm">{isOn ? on : off}</p>
      </div>
      {save && (
        <ConfirmButton
          key={String(isOn)}
          label={isOn ? turnOff : turnOn}
          title={`${isOn ? turnOff : turnOn}?`}
          description={warning}
          onConfirm={() => save(!isOn)}
        />
      )}
    </div>
  );
}

function BillingRules({ settings, save }: { settings: PlatformSettingsDto; save: Save }) {
  const plans = useQuery({
    queryKey: ['platform', 'plans'],
    queryFn: () => api<PlatformPlanDto[]>('GET', '/platform/plans'),
  });
  const [trialDays, setTrialDays] = useState(String(settings.trialDays));
  const [graceDays, setGraceDays] = useState(String(settings.graceDays));
  const [trialPlanId, setTrialPlanId] = useState(settings.trialPlanId ?? '');
  const [contactEmail, setContactEmail] = useState(settings.contactEmail ?? '');
  const submit = useMutation({
    mutationFn: () =>
      save({
        trialDays: Number(trialDays),
        graceDays: Number(graceDays),
        contactEmail: contactEmail || null,
        ...(trialPlanId && { trialPlanId }),
      }),
  });
  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit.mutate();
      }}
    >
      <TextField
        label="Days of the free trial"
        type="number"
        min={0}
        max={365}
        required
        value={trialDays}
        onChange={(e) => setTrialDays(e.target.value)}
      />
      <TextField
        label="Days of grace after the end of a plan"
        type="number"
        min={0}
        max={60}
        required
        value={graceDays}
        onChange={(e) => setGraceDays(e.target.value)}
      />
      <SelectField
        label="Plan during the trial"
        value={trialPlanId}
        onChange={(e) => setTrialPlanId(e.target.value)}
        options={[
          ...(settings.trialPlanId ? [] : [{ value: '', label: 'Growth (default)' }]),
          ...(plans.data ?? []).map((p) => ({ value: p.id, label: p.name })),
        ]}
      />
      <TextField
        label="Contact address on the website"
        type="email"
        hint="Empty: the contact page says that there is none yet"
        value={contactEmail}
        onChange={(e) => setContactEmail(e.target.value)}
      />
      <div className="space-y-3 sm:col-span-2">
        {submit.error && <Notice tone="error">{submit.error.message}</Notice>}
        {submit.isSuccess && <Notice>Saved.</Notice>}
        <Button type="submit" size="sm" pending={submit.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}

export default function SettingsPage() {
  const isAdmin = useIsAdmin();
  const client = useQueryClient();
  const settings = useQuery({
    queryKey: ['platform', 'settings'],
    queryFn: () => api<PlatformSettingsDto>('GET', '/platform/settings'),
  });
  const health = useQuery({
    queryKey: ['platform', 'health'],
    queryFn: () => api<PlatformHealthDto>('GET', '/platform/health'),
  });
  const save: Save = async (change) => {
    await api('PATCH', '/platform/settings', change);
    await client.invalidateQueries({ queryKey: ['platform'] });
  };
  const { data, error } = settings;
  if (error) return <LoadError error={error} retry={() => void settings.refetch()} />;
  if (!data) return <Skeleton className="h-96" />;
  const set = (name: 'charging' | 'registrationOpen' | 'aiPaused') =>
    isAdmin ? (value: boolean) => save({ [name]: value }) : null;
  return (
    <>
      <PageHeader title="Settings" />
      <Panel title="Platform">
        <div className="divide-line -my-4 divide-y">
          <Switch
            title="Charging"
            isOn={data.charging}
            on="Plans, limits and trials apply to every business."
            off="Everyone uses KASUWA AI for free and without limits."
            turnOn="Start charging"
            turnOff="Stop charging"
            warning={
              data.charging
                ? 'All limits end at once, and nobody can buy a plan. Time that is already paid for keeps running.'
                : 'Every business gets a free trial from now on. After it, agents and automations stop for those who do not pay. Check prices and limits first.'
            }
            save={set('charging')}
          />
          <Switch
            title="New accounts"
            isOn={data.registrationOpen}
            on="Anyone can create an account."
            off="Only people with an invitation to a business can create an account."
            turnOn="Open registration"
            turnOff="Close registration"
            warning="Existing accounts are not affected."
            save={set('registrationOpen')}
          />
          <Switch
            title="AI agents"
            isOn={!data.aiPaused}
            on="Agents answer."
            off="All agents of all businesses are paused. Customers wait for the teams."
            turnOn="Let agents answer again"
            turnOff="Pause all agents"
            warning="This affects every business at once."
            save={isAdmin ? (value) => save({ aiPaused: !value }) : null}
          />
        </div>
      </Panel>
      {isAdmin && (
        <Panel title="Trial, grace and contact">
          <BillingRules settings={data} save={save} />
        </Panel>
      )}
      <Panel
        title="AI models"
        description="A key is set on the server, never here. Agents with a model that is switched off leave their conversations to the team."
      >
        <ul className="divide-line divide-y">
          {health.data?.models.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span>
                {m.label} <span className="text-muted text-sm">{m.provider}</span>
              </span>
              <span className="flex items-center gap-2">
                {!m.hasKey ? (
                  <Badge>No key on the server</Badge>
                ) : (
                  <Badge tone={m.enabled ? 'good' : 'bad'}>{m.enabled ? 'On' : 'Off'}</Badge>
                )}
                {isAdmin && m.hasKey && (
                  <ConfirmButton
                    key={String(m.enabled)}
                    label={m.enabled ? 'Switch off' : 'Switch on'}
                    title={`${m.enabled ? 'Switch off' : 'Switch on'} ${m.label}?`}
                    description="This affects every business that uses it."
                    onConfirm={() =>
                      save({
                        disabledModels: m.enabled
                          ? [...data.disabledModels, m.id]
                          : data.disabledModels.filter((id) => id !== m.id),
                      })
                    }
                  />
                )}
              </span>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}
