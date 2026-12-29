'use client';

import type { TaskDto } from '@kasuwa/shared-types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { usePages } from '@/hooks/use-pages';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

function pathOf(t: TaskDto) {
  if (t.orderId) return `orders/${t.orderId}`;
  if (t.conversationId) return `inbox/${t.conversationId}`;
  if (t.productId) return `products/${t.productId}`;
  return t.customerId && `customers/${t.customerId}`;
}

export function Tasks() {
  const { business } = useBusiness();
  const client = useQueryClient();
  const [title, setTitle] = useState('');
  const [mine, setMine] = useState(false);
  const tasks = usePages<TaskDto>(business.id, 'tasks', { mine: mine ? 'true' : '', limit: '10' });
  const path = `/businesses/${business.id}/tasks`;
  const reload = () => client.invalidateQueries({ queryKey: ['tasks', business.id] });
  const add = useMutation({
    mutationFn: () => api('POST', path, { title }),
    onSuccess: () => {
      setTitle('');
      return reload();
    },
  });
  const done = useMutation({
    mutationFn: (id: string) => api('POST', `${path}/${id}/done`),
    onSuccess: reload,
  });
  const failure = add.error ?? done.error;
  return (
    <Panel title="Tasks" description="Open work for your team.">
      <div className="space-y-4">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <div className="min-w-0 flex-1 basis-56">
            <TextField
              label="New task"
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            variant="outline"
            pending={add.isPending}
            disabled={title.trim().length < 2}
          >
            Add task
          </Button>
        </form>
        <label className="flex min-h-9 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="accent-brand size-4"
            checked={mine}
            onChange={(e) => setMine(e.target.checked)}
          />
          Only tasks for me
        </label>
        {failure && <Notice tone="error">{failure.message}</Notice>}
        {tasks.error ? (
          <LoadError error={tasks.error} retry={() => void tasks.refetch()} />
        ) : !tasks.items ? (
          <Skeleton className="h-16" />
        ) : tasks.items.length === 0 ? (
          <p className="text-muted text-sm">No open tasks.</p>
        ) : (
          <ul className="divide-line divide-y text-sm">
            {tasks.items.map((t) => {
              const target = pathOf(t);
              return (
                <li key={t.id} className="flex items-center justify-between gap-4 py-3">
                  <span className="min-w-0 break-words">
                    {target ? (
                      <Link
                        href={`/dashboard/${business.id}/${target}`}
                        className="font-medium hover:underline"
                      >
                        {t.title}
                      </Link>
                    ) : (
                      <span className="font-medium">{t.title}</span>
                    )}
                    <span className="text-muted block">
                      {[
                        t.assignee ? `For ${t.assignee.name}` : 'For anyone',
                        t.dueAt && `due ${formatDateTime(t.dueAt)}`,
                        `added by ${t.createdByName}`,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Done: ${t.title}`}
                    pending={done.isPending && done.variables === t.id}
                    onClick={() => done.mutate(t.id)}
                  >
                    Done
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {tasks.hasNextPage && (
          <Button
            variant="outline"
            size="sm"
            pending={tasks.isFetchingNextPage}
            onClick={() => void tasks.fetchNextPage()}
          >
            Show more
          </Button>
        )}
      </div>
    </Panel>
  );
}
