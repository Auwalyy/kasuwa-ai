'use client';

import type { FollowUpDto } from '@kasuwa/shared-types';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { Badge } from '@/components/ui/list';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

interface Props {
  /** Of the conversation. */
  path: string;
  writable: boolean;
  onChange: () => Promise<unknown>;
}

function AddFollowUp({ path, onChange }: Omit<Props, 'writable'>) {
  const [note, setNote] = useState('');
  const [time, setTime] = useState('');
  const add = useMutation({
    mutationFn: () =>
      // The field gives the time on the clock of this device.
      api('POST', `${path}/follow-ups`, { note, dueAt: new Date(time).toISOString() }),
    onSuccess: async () => {
      setNote('');
      setTime('');
      await onChange();
    },
  });
  return (
    <form
      className="mt-3 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="What about?"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <TextField
          label="When?"
          type="datetime-local"
          value={time}
          onChange={(e) => setTime(e.target.value)}
        />
      </div>
      {add.error && <Notice tone="error">{add.error.message}</Notice>}
      <Button
        type="submit"
        size="sm"
        variant="outline"
        pending={add.isPending}
        disabled={note.trim().length < 2 || !time}
      >
        Remind the team
      </Button>
    </form>
  );
}

export function FollowUps({ path, writable, onChange }: Props) {
  const { business } = useBusiness();
  const { data } = useQuery({
    queryKey: ['follow-ups', path],
    queryFn: () => api<FollowUpDto[]>('GET', `${path}/follow-ups`),
  });
  const close = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'done' | 'cancel' }) =>
      api('POST', `/businesses/${business.id}/follow-ups/${id}/${action}`),
    onSuccess: onChange,
  });
  if (!data || (data.length === 0 && !writable)) return null;
  return (
    <details className="border-line border-b px-4 py-3" open={data.some((f) => f.status === 'due')}>
      <summary className="cursor-pointer text-sm font-semibold">
        Follow-ups{data.length > 0 && ` (${data.length})`}
      </summary>
      <ul className="divide-line mt-2 divide-y">
        {data.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2 text-sm">
            <span className="min-w-0 flex-1 basis-48 break-words">
              {f.note}
              <span className="text-muted block">
                {formatDateTime(f.dueAt)},{' '}
                {f.byAgent ? `promised by ${f.createdByName}` : `added by ${f.createdByName}`}
              </span>
            </span>
            {f.status === 'due' && <Badge tone="bad">Due</Badge>}
            {writable && (
              <span className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => close.mutate({ id: f.id, action: 'done' })}
                >
                  Done
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => close.mutate({ id: f.id, action: 'cancel' })}
                >
                  Cancel
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {close.error && <Notice tone="error">{close.error.message}</Notice>}
      {writable && <AddFollowUp path={path} onChange={onChange} />}
    </details>
  );
}
