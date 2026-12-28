'use client';

import type { MessageDto, WhatsAppTemplateDto } from '@kasuwa/shared-types';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { LoadError, Notice, Skeleton } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { api } from '@/lib/api';

const idOf = (t: WhatsAppTemplateDto) => `${t.name}/${t.language}`;

/** Takes the place of the reply field once WhatsApp allows only approved templates. */
export function TemplateForm({ path, onSent }: { path: string; onSent: () => Promise<unknown> }) {
  const { business } = useBusiness();
  const [selected, setSelected] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  // One key per content: sending again after a lost connection cannot reach the customer twice.
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const templates = useQuery({
    queryKey: ['whatsapp-templates', business.id],
    queryFn: () =>
      api<WhatsAppTemplateDto[]>('GET', `/businesses/${business.id}/whatsapp/templates`),
    retry: false,
  });
  const template = templates.data?.find((t) => idOf(t) === selected);
  const change = (id: string, next: Record<string, string>) => {
    setSelected(id);
    setValues(next);
    setIdempotencyKey(crypto.randomUUID());
  };
  const send = useMutation({
    mutationFn: () =>
      api<MessageDto>('POST', `${path}/template`, {
        idempotencyKey,
        name: template?.name,
        language: template?.language,
        values,
      }),
    onSuccess: async () => {
      change('', {});
      await onSent();
    },
  });

  if (templates.error) {
    return <LoadError error={templates.error} retry={() => void templates.refetch()} />;
  }
  if (!templates.data) return <Skeleton className="h-24" />;
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate();
      }}
    >
      <Notice>
        The customer last wrote more than 24 hours ago. WhatsApp now allows only approved templates,
        until the customer writes again.
      </Notice>
      {templates.data.length === 0 ? (
        <p className="text-muted text-sm">
          There are no approved service templates. You can create them in Meta’s WhatsApp Manager.
        </p>
      ) : (
        <SelectField
          label="Template"
          options={[
            { value: '', label: 'Choose a template' },
            ...templates.data.map((t) => ({ value: idOf(t), label: `${t.name} (${t.language})` })),
          ]}
          value={selected}
          disabled={send.isPending}
          onChange={(e) => change(e.target.value, {})}
        />
      )}
      {template && (
        <>
          <p className="bg-canvas rounded-lg px-4 py-3 text-sm break-words whitespace-pre-wrap">
            {template.text}
          </p>
          {template.variables.map((v) => (
            <TextField
              key={v}
              label={`Text for {{${v}}}`}
              required
              maxLength={500}
              value={values[v] ?? ''}
              disabled={send.isPending}
              onChange={(e) => change(selected, { ...values, [v]: e.target.value })}
            />
          ))}
          {send.error && <Notice tone="error">{send.error.message}</Notice>}
          <Button
            type="submit"
            size="sm"
            pending={send.isPending}
            disabled={template.variables.some((v) => !values[v]?.trim())}
          >
            {send.isPending ? 'Sending…' : 'Send template'}
          </Button>
        </>
      )}
    </form>
  );
}
