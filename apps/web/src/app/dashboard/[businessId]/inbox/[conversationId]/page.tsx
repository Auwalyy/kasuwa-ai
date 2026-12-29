'use client';

import type { ConversationDto } from '@kasuwa/shared-types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { AgentBar } from '@/components/inbox/agent-bar';
import { Composer } from '@/components/inbox/composer';
import { Controls } from '@/components/inbox/controls';
import { FollowUps } from '@/components/inbox/follow-ups';
import { MessageList } from '@/components/inbox/message-list';
import { buttonVariants } from '@/components/ui/button';
import { LoadError, Skeleton } from '@/components/ui/feedback';
import { Badge } from '@/components/ui/list';
import { api } from '@/lib/api';
import { CHANNEL_LABELS } from '@/lib/labels';

export default function ConversationPage() {
  const { conversationId } = useParams<{ conversationId: string }>();
  const { business, can } = useBusiness();
  const client = useQueryClient();
  const path = `/businesses/${business.id}/conversations/${conversationId}`;
  const key = ['conversation', business.id, conversationId];
  const {
    data: conversation,
    error,
    refetch,
  } = useQuery({
    queryKey: key,
    queryFn: () => api<ConversationDto>('GET', path),
  });
  const writable = can('conversations:write');
  const unread = conversation?.unreadCount ?? 0;

  useEffect(() => {
    if (unread === 0 || !writable) return;
    // A conversation left open in a background tab has not been read.
    const markRead = () => {
      if (document.visibilityState !== 'visible') return;
      // The badge simply stays if this fails, and the next update tries again.
      api('POST', `${path}/read`)
        .then(() => client.invalidateQueries({ queryKey: ['conversations', business.id] }))
        .catch(() => undefined);
    };
    markRead();
    document.addEventListener('visibilitychange', markRead);
    return () => document.removeEventListener('visibilitychange', markRead);
  }, [unread, writable, path, business.id, client]);

  const reload = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: key }),
      client.invalidateQueries({ queryKey: ['agent-actions', business.id] }),
      client.invalidateQueries({ queryKey: ['conversations', business.id] }),
      client.invalidateQueries({ queryKey: ['follow-ups', path] }),
      client.invalidateQueries({
        queryKey: [`conversations/${conversationId}/messages`, business.id],
      }),
    ]);

  const back = (
    <Link
      href={`/dashboard/${business.id}/inbox`}
      aria-label="Back to the inbox"
      className={buttonVariants({ variant: 'ghost', size: 'icon', className: 'xl:hidden' })}
    >
      <ArrowLeft aria-hidden />
    </Link>
  );
  if (error && !conversation) {
    return (
      <>
        {back}
        <LoadError error={error} retry={() => void refetch()} />
      </>
    );
  }
  if (!conversation) return <Skeleton className="h-96" />;
  const { customer, channel, status } = conversation;
  const base = `/dashboard/${business.id}`;
  return (
    // The key clears an unfinished reply, so it cannot be sent to a different customer.
    <section
      key={conversationId}
      aria-label={`Conversation with ${customer.name}`}
      className="border-line bg-surface overflow-hidden rounded-xl border"
    >
      <header className="border-line flex flex-wrap items-center gap-3 border-b p-4">
        {back}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-semibold">
            <Link href={`${base}/customers/${customer.id}`} className="hover:underline">
              {customer.name}
            </Link>
          </h2>
          <p className="text-muted text-sm">
            {CHANNEL_LABELS[channel]}
            {customer.phone && `, ${customer.phone}`}
          </p>
        </div>
        {status === 'resolved' && <Badge tone="good">Resolved</Badge>}
        {can('orders:write') && (
          <Link
            href={`${base}/orders/new?customer=${customer.id}&conversation=${conversationId}`}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            New order
          </Link>
        )}
      </header>
      {writable && (
        <Controls
          conversation={conversation}
          path={path}
          onChange={(updated) => {
            client.setQueryData(key, updated);
            return reload();
          }}
        />
      )}
      <AgentBar conversation={conversation} path={path} onChange={reload} />
      <FollowUps path={path} writable={writable} onChange={reload} />
      <MessageList conversationId={conversationId} path={path} />
      {writable && <Composer path={path} replyUntil={conversation.replyUntil} onSent={reload} />}
    </section>
  );
}
