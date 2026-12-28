'use client';

import {
  AGENT_TONES,
  CHANNELS,
  audienceOf,
  toolsFor,
  type AgentDto,
  type AgentHours,
  type AgentOptionsDto,
  type KnowledgeSourceDto,
} from '@kasuwa/shared-types';
import { LANGUAGES } from '@kasuwa/validators';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { Notice, Panel } from '@/components/ui/feedback';
import { CheckboxGroup, SelectField, TextArea, TextField } from '@/components/ui/field';
import { ApiError, api } from '@/lib/api';
import { CHANNEL_LABELS, TONE_LABELS, TOOL_LABELS, toOptions } from '@/lib/labels';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayOptions = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: DAYS[d] ?? '' }));
const DEFAULT_HOURS: AgentHours = { days: [1, 2, 3, 4, 5, 6], from: '08:00', to: '18:00' };
const channelOptions = CHANNELS.filter(
  (channel) => channel !== 'simulator' || process.env.NODE_ENV !== 'production',
).map((value) => ({ value, label: CHANNEL_LABELS[value] }));
const languageOptions = toOptions(LANGUAGES);

const editable = (a: AgentDto) => ({
  name: a.name,
  instructions: a.instructions,
  languages: a.languages,
  tone: a.tone,
  model: a.model,
  channels: a.channels,
  hours: a.hours,
  tools: a.tools,
  approvalTools: a.approvalTools,
  knowledge: a.knowledge,
});

export function AgentSettings({
  agent,
  onSaved,
}: {
  agent: AgentDto;
  onSaved: (agent: AgentDto) => unknown;
}) {
  const { business } = useBusiness();
  const [values, setValues] = useState(() => editable(agent));
  const set = (change: Partial<typeof values>) => setValues((old) => ({ ...old, ...change }));
  const options = useQuery({
    queryKey: ['agent-options', business.id],
    queryFn: () => api<AgentOptionsDto>('GET', `/businesses/${business.id}/agent-options`),
  });
  const sources = useQuery({
    queryKey: ['knowledge', business.id],
    queryFn: () => api<KnowledgeSourceDto[]>('GET', `/businesses/${business.id}/knowledge`),
  });
  const save = useMutation({
    mutationFn: () =>
      api<AgentDto>('PATCH', `/businesses/${business.id}/agents/${agent.id}`, {
        ...values,
        ...(audienceOf(agent.type) === 'team' && { channels: undefined, approvalTools: undefined }),
      }),
    onSuccess: (saved) => {
      setValues(editable(saved));
      return onSaved(saved);
    },
  });
  const errorOf = (path: string) =>
    save.error instanceof ApiError
      ? save.error.details.find((d) => d.path.split('.')[0] === path)?.message
      : undefined;
  const forCustomers = audienceOf(agent.type) === 'customers';
  const { hours } = values;
  const models = (options.data?.models ?? []).map((m) => ({ value: m.id, label: m.label }));
  if (!models.some((m) => m.value === values.model)) {
    models.push({ value: values.model, label: `${values.model} (not available)` });
  }
  const approvals = [
    { value: 'createOrder' as const, label: 'Every order needs approval' },
    { value: 'generatePaymentLink' as const, label: 'Every payment link needs approval' },
  ].filter(({ value }) => values.tools.includes(value));
  const changed = JSON.stringify(values) !== JSON.stringify(editable(agent));
  return (
    <Panel
      title="Settings"
      description={
        agent.status === 'active'
          ? 'Changing how the agent behaves pauses it until you test it again.'
          : 'Save your changes, then test the agent before you activate it.'
      }
    >
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField
            label="Name"
            maxLength={60}
            value={values.name}
            error={errorOf('name')}
            onChange={(e) => set({ name: e.target.value })}
          />
          <SelectField
            label="Style"
            options={AGENT_TONES.map((value) => ({ value, label: TONE_LABELS[value] }))}
            value={values.tone}
            onChange={(e) => set({ tone: e.target.value as AgentDto['tone'] })}
          />
          <SelectField
            label="AI model"
            options={models}
            value={values.model}
            error={errorOf('model')}
            onChange={(e) => set({ model: e.target.value })}
          />
        </div>
        <TextArea
          label="Instructions"
          rows={6}
          maxLength={6000}
          hint="Delivery areas and fees, return policy, how customers pay, what to recommend. The agent states only what it finds here or in your catalogue."
          value={values.instructions}
          error={errorOf('instructions')}
          onChange={(e) => set({ instructions: e.target.value })}
        />
        <CheckboxGroup
          label="Languages"
          hint="It answers in the customer’s language. For languages that are not ticked, it uses the first ticked one."
          options={languageOptions}
          value={values.languages}
          error={errorOf('languages')}
          onChange={(languages) => set({ languages })}
        />
        {forCustomers && (
          <CheckboxGroup
            label="Channels"
            hint="Connect WhatsApp under Integrations. Instagram and website chat cannot be connected yet."
            options={channelOptions}
            value={values.channels}
            error={errorOf('channels')}
            onChange={(channels) => set({ channels })}
          />
        )}
        <CheckboxGroup
          label="What it can do"
          options={toolsFor(agent.type).map((value) => ({ value, label: TOOL_LABELS[value] }))}
          value={values.tools}
          error={errorOf('tools')}
          onChange={(tools) => set({ tools })}
        />
        {values.tools.includes('searchKnowledge') && sources.data && (
          <CheckboxGroup
            label="Documents it may use"
            hint={
              sources.data.length === 0
                ? 'Add documents in the knowledge base first.'
                : forCustomers
                  ? 'Customers can learn anything that is written in them.'
                  : 'It answers your team from these documents.'
            }
            options={sources.data.map(({ id, title }) => ({ value: id, label: title }))}
            value={values.knowledge}
            error={errorOf('knowledge')}
            onChange={(knowledge) => set({ knowledge })}
          />
        )}
        {forCustomers && (
          <>
            <p className="text-muted text-sm">
              It can always pass a conversation to your team. It can never give discounts, refund or
              cancel, and it may confirm a payment only if you, Paystack or Flutterwave did.
            </p>
            {approvals.length > 0 && (
              <CheckboxGroup
                label="Ask your team first"
                options={approvals}
                value={values.approvalTools}
                onChange={(approvalTools) => set({ approvalTools })}
              />
            )}
            <SelectField
              label="When it answers"
              options={[
                { value: 'always', label: 'Always' },
                { value: 'hours', label: 'Only at certain times' },
              ]}
              value={hours ? 'hours' : 'always'}
              onChange={(e) => set({ hours: e.target.value === 'hours' ? DEFAULT_HOURS : null })}
            />
            {hours && (
              <div className="space-y-4">
                <CheckboxGroup
                  label="Days"
                  options={dayOptions}
                  value={hours.days.map(String)}
                  onChange={(days) => set({ hours: { ...hours, days: days.map(Number) } })}
                />
                <div className="grid grid-cols-2 gap-4 sm:max-w-sm">
                  <TextField
                    label="From"
                    type="time"
                    value={hours.from}
                    onChange={(e) => set({ hours: { ...hours, from: e.target.value } })}
                  />
                  <TextField
                    label="To"
                    type="time"
                    value={hours.to}
                    error={errorOf('hours')}
                    onChange={(e) => set({ hours: { ...hours, to: e.target.value } })}
                  />
                </div>
                <p className="text-muted text-sm">
                  Times are in {business.timezone}. They may pass midnight, for example 18:00 to
                  08:00 when your team is away.
                </p>
              </div>
            )}
          </>
        )}
        {save.error && <Notice tone="error">{save.error.message}</Notice>}
        <Button type="submit" pending={save.isPending} disabled={!changed}>
          Save settings
        </Button>
      </form>
    </Panel>
  );
}
