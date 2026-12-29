'use client';

import {
  variablesFor,
  type AutomationAction,
  type AutomationTrigger,
  type MemberDto,
  type WhatsAppConnectionDto,
  type WhatsAppTemplateDto,
} from '@kasuwa/shared-types';
import { useQuery } from '@tanstack/react-query';
import { useBusiness } from '@/components/dashboard/business-context';
import { SelectField, TextArea, TextField } from '@/components/ui/field';
import { api } from '@/lib/api';
import { VARIABLE_LABELS } from '@/lib/automations';
import { LEAD_LABELS, toOptions } from '@/lib/labels';

interface Props<T extends AutomationAction = AutomationAction> {
  action: T;
  trigger: AutomationTrigger;
  onChange: (action: AutomationAction) => void;
}

function useMembers() {
  const { business } = useBusiness();
  const { data } = useQuery({
    queryKey: ['members', business.id],
    queryFn: () => api<MemberDto[]>('GET', `/businesses/${business.id}/members`),
  });
  return (data ?? []).map((m) => ({ value: m.userId, label: m.name }));
}

function Text({
  label,
  value,
  max,
  trigger,
  onChange,
}: {
  label: string;
  value: string;
  max: number;
  trigger: AutomationTrigger;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <TextArea
        label={label}
        rows={3}
        maxLength={max}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Insert:</span>
        {variablesFor(trigger).map((name) => (
          <button
            key={name}
            type="button"
            className="border-line hover:bg-canvas rounded-md border px-2 py-1"
            onClick={() => onChange(`${value}${/\S$/.test(value) ? ' ' : ''}{{${name}}}`)}
          >
            {VARIABLE_LABELS[name]}
          </button>
        ))}
      </div>
    </div>
  );
}

const idOf = (t: { name: string; language: string }) => `${t.name}/${t.language}`;

function Template({
  action,
  trigger,
  onChange,
}: Props<Extract<AutomationAction, { type: 'send_message' }>>) {
  const { business, can } = useBusiness();
  const managesChannels = can('integrations:manage');
  const connection = useQuery({
    queryKey: ['whatsapp', business.id],
    queryFn: () => api<WhatsAppConnectionDto | null>('GET', `/businesses/${business.id}/whatsapp`),
    enabled: managesChannels,
    retry: false,
  });
  const { data } = useQuery({
    queryKey: ['whatsapp-templates', business.id],
    // Others cannot see whether WhatsApp is connected, so they simply ask.
    enabled: !managesChannels || Boolean(connection.data),
    queryFn: () =>
      api<WhatsAppTemplateDto[]>('GET', `/businesses/${business.id}/whatsapp/templates`),
    retry: false,
  });
  const { template } = action;
  const choices = [...(data ?? []), ...(template ? [template] : [])].map((t) => ({
    value: idOf(t),
    label: `${t.name} (${t.language})`,
  }));
  const options = choices.filter((o, i) => choices.findIndex((c) => c.value === o.value) === i);
  return (
    <div className="space-y-3">
      <SelectField
        label="WhatsApp template (optional)"
        hint="WhatsApp allows normal messages only within 24 hours after the customer last wrote. Later, this approved template is sent instead. Without one, the message fails then."
        options={[{ value: '', label: 'No template' }, ...options]}
        value={template ? idOf(template) : ''}
        onChange={(e) => {
          const chosen = data?.find((t) => idOf(t) === e.target.value);
          onChange({
            ...action,
            template: chosen
              ? {
                  name: chosen.name,
                  language: chosen.language,
                  values: Object.fromEntries(chosen.variables.map((v) => [v, ''])),
                }
              : null,
          });
        }}
      />
      {template &&
        Object.entries(template.values).map(([name, value]) => (
          <Text
            key={name}
            label={`Text for {{${name}}} in the template`}
            max={500}
            trigger={trigger}
            value={value}
            onChange={(v) =>
              onChange({
                ...action,
                template: { ...template, values: { ...template.values, [name]: v } },
              })
            }
          />
        ))}
    </div>
  );
}

const hours = (value: string) => Math.max(0, Math.trunc(Number(value) || 0));

export function ActionFields({ action, trigger, onChange }: Props) {
  const members = useMembers();
  switch (action.type) {
    case 'send_message':
      return (
        <div className="space-y-4">
          <Text
            label="Message"
            max={1000}
            trigger={trigger}
            value={action.text}
            onChange={(text) => onChange({ ...action, text })}
          />
          <Template action={action} trigger={trigger} onChange={onChange} />
        </div>
      );
    case 'trigger_agent':
      return (
        <Text
          label="What should the agent write about?"
          max={500}
          trigger={trigger}
          value={action.instructions}
          onChange={(instructions) => onChange({ ...action, instructions })}
        />
      );
    case 'notify':
      return (
        <div className="space-y-4">
          <SelectField
            label="Who?"
            options={[
              { value: 'managers', label: 'Owners, admins and managers' },
              { value: 'team', label: 'The whole team' },
              ...members,
            ]}
            value={action.to}
            onChange={(e) => onChange({ ...action, to: e.target.value })}
          />
          <Text
            label="Notification"
            max={300}
            trigger={trigger}
            value={action.text}
            onChange={(text) => onChange({ ...action, text })}
          />
        </div>
      );
    case 'create_task':
      return (
        <div className="space-y-4">
          <Text
            label="Task"
            max={200}
            trigger={trigger}
            value={action.title}
            onChange={(title) => onChange({ ...action, title })}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="For"
              options={[{ value: '', label: 'Anyone in the team' }, ...members]}
              value={action.userId ?? ''}
              onChange={(e) => onChange({ ...action, userId: e.target.value || null })}
            />
            <TextField
              label="Due in hours (optional)"
              type="number"
              min={1}
              value={action.dueInHours ?? ''}
              onChange={(e) => onChange({ ...action, dueInHours: hours(e.target.value) || null })}
            />
          </div>
        </div>
      );
    case 'schedule_follow_up':
      return (
        <div className="space-y-4">
          <Text
            label="What should the team follow up on?"
            max={300}
            trigger={trigger}
            value={action.note}
            onChange={(note) => onChange({ ...action, note })}
          />
          <TextField
            label="In how many hours?"
            type="number"
            min={1}
            value={action.inHours || ''}
            onChange={(e) => onChange({ ...action, inHours: hours(e.target.value) })}
          />
        </div>
      );
    case 'assign':
      return (
        <SelectField
          label="Assign to"
          hint="The AI agent then stops answering in this conversation."
          options={[{ value: '', label: 'Choose a person' }, ...members]}
          value={action.userId}
          onChange={(e) => onChange({ ...action, userId: e.target.value })}
        />
      );
    case 'add_tag':
      return (
        <TextField
          label="Tag"
          maxLength={30}
          value={action.tag}
          onChange={(e) => onChange({ ...action, tag: e.target.value })}
        />
      );
    case 'set_lead_status':
      return (
        <SelectField
          label="New status"
          options={toOptions(LEAD_LABELS)}
          value={action.leadStatus}
          onChange={(e) => onChange({ ...action, leadStatus: e.target.value })}
        />
      );
  }
}
