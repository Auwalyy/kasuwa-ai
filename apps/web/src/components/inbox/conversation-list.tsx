'use client';

import type { ConversationDto } from '@kasuwa/shared-types';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { LoadError, Skeleton } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { Badge } from '@/components/ui/list';
import { useDebounced } from '@/hooks/use-debounced';
import { usePages } from '@/hooks/use-pages';
import { CHANNEL_LABELS } from '@/lib/labels';
import { cn, formatDateTime } from '@/lib/utils';
import { Simulator } from './simulator';

const VIEWS: Record<string, { label: string; filters: Record<string, string> }> = {
  open: { label: 'Open', filters: { status: 'open' } },
  handoff: {
    label: 'Waiting for a person',
    filters: { status: 'open', handoff: 'true' },
  },
  unread: { label: 'Unread', filters: { status: 'open', unread: 'true' } },
  mine: { label: 'Assigned to me', filters: { status: 'open', assignee: 'me' } },
  none: { label: 'Not assigned', filters: { status: 'open', assignee: 'none' } },
  high: { label: 'High priority', filters: { status: 'open', priority: 'high' } },
  resolved: { label: 'Resolved', filters: { status: 'resolved' } },
};
const views = Object.entries(VIEWS).map(([value, { label }]) => ({ value, label }));

function Row({
  conversation: c,
  href,
  active,
}: {
  conversation: ConversationDto;
  href: string;
  active: boolean;
}) {
  const unread = c.unreadCount > 0;
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn('block px-4 py-3', active ? 'bg-brand-soft' : 'hover:bg-canvas')}
    >
      <span className="flex items-center justify-between gap-2">
        <span className={cn('truncate', unread ? 'font-bold' : 'font-medium')}>
          {c.customer.name}
        </span>
        {unread && (
          <span className="bg-brand rounded-full px-2 py-0.5 text-xs font-semibold text-white">
            {c.unreadCount}
            <span className="sr-only"> unread</span>
          </span>
        )}
      </span>
      <span className={cn('block truncate text-sm', !unread && 'text-muted')}>
        {!c.lastMessage.fromCustomer && 'Team: '}
        {c.lastMessage.text}
      </span>
      <span className="text-muted mt-1 flex flex-wrap items-center gap-x-2 text-xs">
        {CHANNEL_LABELS[c.channel]}, {formatDateTime(c.lastMessageAt)}
        {c.handoffReason && <Badge tone="bad">Needs a person</Badge>}
        {c.priority === 'high' && <Badge tone="bad">High priority</Badge>}
      </span>
    </Link>
  );
}

export function ConversationList() {
  const { business, can } = useBusiness();
  const { conversationId } = useParams<{ conversationId?: string }>();
  const [view, setView] = useState('open');
  const [search, setSearch] = useState('');
  const list = usePages<ConversationDto>(business.id, 'conversations', {
    ...VIEWS[view]?.filters,
    search: useDebounced(search.trim()),
  });
  const { items, error } = list;
  return (
    <div className="space-y-3">
      <TextField
        label="Search customers"
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <SelectField
        label="Show"
        options={views}
        value={view}
        onChange={(e) => setView(e.target.value)}
      />
      {error && !items ? (
        <LoadError error={error} retry={() => void list.refetch()} />
      ) : !items ? (
        <Skeleton className="h-48" />
      ) : items.length === 0 ? (
        <p className="border-line text-muted rounded-xl border border-dashed p-6 text-center text-sm">
          {search || view !== 'open'
            ? 'No conversations match.'
            : 'No conversations yet. They will arrive here once a channel such as WhatsApp is connected, which is not possible yet.'}
        </p>
      ) : (
        <ul
          aria-label="Conversations"
          className="border-line divide-line bg-surface divide-y overflow-hidden rounded-xl border"
        >
          {items.map((c) => (
            <li key={c.id}>
              <Row
                conversation={c}
                active={c.id === conversationId}
                href={`/dashboard/${business.id}/inbox/${c.id}`}
              />
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <Button
          variant="outline"
          size="sm"
          pending={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          Show more
        </Button>
      )}
      {process.env.NODE_ENV !== 'production' && can('conversations:write') && <Simulator />}
    </div>
  );
}
