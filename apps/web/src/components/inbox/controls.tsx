'use client';

import { roleHasPermission, type ConversationDto, type MemberDto } from '@kasuwa/shared-types';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/field';
import { api } from '@/lib/api';

interface Props {
  conversation: ConversationDto;
  path: string;
  onChange: (updated: ConversationDto) => Promise<unknown>;
}

/** Assignment, priority, tags and resolution. */
export function Controls({ conversation, path, onChange }: Props) {
  const { business } = useBusiness();
  const savedTags = conversation.tags.join(', ');
  const [tags, setTags] = useState<string | null>(null);
  const members = useQuery({
    queryKey: ['members', business.id],
    queryFn: () => api<MemberDto[]>('GET', `/businesses/${business.id}/members`),
  });
  const update = useMutation({
    mutationFn: (change: object) => api<ConversationDto>('PATCH', path, change),
    onSuccess: onChange,
  });
  const people = (members.data ?? [])
    .filter((m) => roleHasPermission(m.role, 'conversations:write'))
    .map((m) => ({ value: m.userId, label: m.name }));
  const { assignee, status, priority } = conversation;
  // Shows the current person even while the team list is loading.
  if (assignee && !people.some((p) => p.value === assignee.id)) {
    people.push({ value: assignee.id, label: assignee.name });
  }
  return (
    <div className="border-line space-y-3 border-b p-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField
          label="Assigned to"
          options={[{ value: '', label: 'Nobody' }, ...people]}
          value={assignee?.id ?? ''}
          disabled={update.isPending}
          onChange={(e) => update.mutate({ assigneeId: e.target.value || null })}
        />
        <SelectField
          label="Priority"
          options={[
            { value: 'normal', label: 'Normal' },
            { value: 'high', label: 'High' },
          ]}
          value={priority}
          disabled={update.isPending}
          onChange={(e) => update.mutate({ priority: e.target.value })}
        />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (tags === null || tags === savedTags) return;
            const list = tags
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean);
            update.mutate({ tags: list }, { onSuccess: () => setTags(null) });
          }}
        >
          <TextField
            label="Tags"
            placeholder="Press Enter to save"
            value={tags ?? savedTags}
            onChange={(e) => setTags(e.target.value)}
          />
        </form>
      </div>
      {update.error && (
        <p role="alert" className="text-danger text-sm">
          {update.error.message}
        </p>
      )}
      <Button
        size="sm"
        variant="outline"
        pending={update.isPending}
        onClick={() => update.mutate({ status: status === 'open' ? 'resolved' : 'open' })}
      >
        {status === 'open' ? 'Mark as resolved' : 'Reopen'}
      </Button>
    </div>
  );
}
