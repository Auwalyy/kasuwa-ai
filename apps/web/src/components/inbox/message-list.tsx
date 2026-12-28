'use client';

import type { MessageDto } from '@kasuwa/shared-types';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { LoadError, Skeleton } from '@/components/ui/feedback';
import { usePages } from '@/hooks/use-pages';
import { api } from '@/lib/api';
import { cn, formatDateTime } from '@/lib/utils';
import { Media } from './media';

const STATUS_LABELS = {
  sending: 'sending…',
  sent: 'sent',
  delivered: 'delivered',
  read: 'read',
};

function FailedNotice({
  message,
  path,
  onRetried,
}: {
  message: MessageDto;
  path: string;
  onRetried: () => Promise<unknown>;
}) {
  const { can } = useBusiness();
  const retry = useMutation({
    mutationFn: () => api('POST', `${path}/messages/${message.id}/retry`),
    onSettled: onRetried,
  });
  return (
    <p className="text-danger mt-1 text-sm">
      Not sent. {retry.error?.message ?? message.error}{' '}
      {can('conversations:write') && (
        <button
          type="button"
          className="font-semibold underline"
          disabled={retry.isPending}
          onClick={() => retry.mutate()}
        >
          Send again
        </button>
      )}
    </p>
  );
}

function Message({
  message,
  path,
  onRetried,
}: {
  message: MessageDto;
  path: string;
  onRetried: () => Promise<unknown>;
}) {
  const { kind, text, authorName, byAgent, status, media, createdAt } = message;
  if (kind === 'event') {
    return (
      <li className="text-muted text-center text-xs">
        {authorName} {text}, {formatDateTime(createdAt)}
      </li>
    );
  }
  const fromTeam = kind !== 'inbound';
  return (
    <li className={cn('flex flex-col', fromTeam ? 'items-end' : 'items-start')}>
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-4 py-2.5 break-words whitespace-pre-wrap',
          kind === 'inbound' && 'bg-canvas border-line border',
          kind === 'outbound' && 'bg-brand text-white',
          kind === 'note' && 'border-accent bg-accent/15 border',
        )}
      >
        {text}
        {media && <Media media={media} src={`/api/v1${path}/messages/${message.id}/media`} />}
      </div>
      <p className="text-muted mt-1 text-xs">
        {kind === 'note' && 'Private note, '}
        {authorName}
        {byAgent && ' (AI)'}, {formatDateTime(createdAt)}
        {status && status !== 'failed' && `, ${STATUS_LABELS[status]}`}
      </p>
      {status === 'failed' && <FailedNotice message={message} path={path} onRetried={onRetried} />}
    </li>
  );
}

export function MessageList({ conversationId, path }: { conversationId: string; path: string }) {
  const { business } = useBusiness();
  const list = usePages<MessageDto>(business.id, `conversations/${conversationId}/messages`, {});
  const scroller = useRef<HTMLDivElement>(null);
  const newest = list.items?.[0]?.id;

  // Follows new messages, but stays in place when older ones are loaded above.
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [newest]);

  if (list.error && !list.items) {
    return <LoadError error={list.error} retry={() => void list.refetch()} />;
  }
  if (!list.items) return <Skeleton className="m-4 h-64" />;
  return (
    <div
      ref={scroller}
      role="region"
      aria-label="Messages"
      tabIndex={0}
      className="h-[50dvh] min-h-64 overflow-y-auto p-4"
    >
      {list.hasNextPage && (
        <div className="mb-4 text-center">
          <Button
            variant="outline"
            size="sm"
            pending={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            Show older messages
          </Button>
        </div>
      )}
      <ul aria-live="polite" className="space-y-4">
        {list.items.toReversed().map((message) => (
          <Message
            key={message.id}
            message={message}
            path={path}
            onRetried={() => list.refetch()}
          />
        ))}
      </ul>
    </div>
  );
}
