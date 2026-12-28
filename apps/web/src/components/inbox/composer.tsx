'use client';

import type { MessageDto } from '@kasuwa/shared-types';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { TextArea } from '@/components/ui/field';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const MODES = { reply: 'Reply', note: 'Private note' } as const;

export function Composer({ path, onSent }: { path: string; onSent: () => Promise<unknown> }) {
  const [mode, setMode] = useState<keyof typeof MODES>('reply');
  const [text, setText] = useState('');
  // One key per text: sending again after a lost connection cannot reach the customer twice.
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const change = (value: string) => {
    setText(value);
    setIdempotencyKey(crypto.randomUUID());
  };
  const send = useMutation({
    mutationFn: () =>
      mode === 'reply'
        ? api<MessageDto>('POST', `${path}/messages`, { text, idempotencyKey })
        : api('POST', `${path}/notes`, { text }),
    onSuccess: async () => {
      change('');
      await onSent();
    },
  });
  const isNote = mode === 'note';
  return (
    <form
      className={cn('border-line space-y-3 border-t p-4', isNote && 'bg-accent/15')}
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate();
      }}
    >
      <div role="group" aria-label="Message type" className="flex gap-1">
        {(['reply', 'note'] as const).map((value) => (
          <Button
            key={value}
            size="sm"
            variant="ghost"
            aria-pressed={mode === value}
            className={cn(mode === value && 'bg-brand-soft text-brand-strong')}
            onClick={() => setMode(value)}
          >
            {MODES[value]}
          </Button>
        ))}
      </div>
      <TextArea
        label={isNote ? 'Note for your team' : 'Message to the customer'}
        rows={3}
        maxLength={4000}
        value={text}
        disabled={send.isPending}
        onChange={(e) => change(e.target.value)}
        error={send.error?.message}
      />
      <Button type="submit" size="sm" pending={send.isPending} disabled={!text.trim()}>
        {send.isPending ? 'Sending…' : isNote ? 'Save note' : 'Send'}
      </Button>
    </form>
  );
}
