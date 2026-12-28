'use client';

import type { AgentRunDto } from '@kasuwa/shared-types';
import { LANGUAGES } from '@kasuwa/validators';
import Link from 'next/link';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { LoadError, Panel, Skeleton } from '@/components/ui/feedback';
import { Badge } from '@/components/ui/list';
import { usePages } from '@/hooks/use-pages';
import { RUN_LABELS } from '@/lib/labels';
import { formatCost } from '@/lib/money';
import { formatDateTime } from '@/lib/utils';

export function AgentActivity({ agentId }: { agentId: string }) {
  const { business } = useBusiness();
  const list = usePages<AgentRunDto>(business.id, `agents/${agentId}/runs`, {});
  const { items, error } = list;
  return (
    <Panel title="Activity" description="Each answer, with its cost at the AI provider’s prices.">
      {error && !items ? (
        <LoadError error={error} retry={() => void list.refetch()} />
      ) : !items ? (
        <Skeleton className="h-32" />
      ) : items.length === 0 ? (
        <p className="text-muted text-sm">Nothing yet. Send a test message to begin.</p>
      ) : (
        <ul className="divide-line divide-y text-sm">
          {items.map((run) => (
            <li key={run.id} className="flex flex-wrap justify-between gap-x-6 gap-y-1 py-3">
              <span className="min-w-0">
                <Badge
                  tone={
                    run.status === 'failed'
                      ? 'bad'
                      : run.status === 'completed'
                        ? 'good'
                        : 'neutral'
                  }
                >
                  {RUN_LABELS[run.status]}
                </Badge>{' '}
                {run.kind === 'chat' ? (
                  'Chat in the dashboard'
                ) : (
                  <Link
                    className="underline"
                    href={`/dashboard/${business.id}/inbox/${run.conversationId}`}
                  >
                    Customer conversation
                  </Link>
                )}
                {run.sources.length > 0 && (
                  <span className="text-muted block">Read: {run.sources.join(', ')}</span>
                )}
                {run.reason && <span className="text-muted block">{run.reason}</span>}
              </span>
              <span className="text-muted">
                {run.language && run.language in LANGUAGES
                  ? `${LANGUAGES[run.language as keyof typeof LANGUAGES]}, `
                  : ''}
                {formatCost(run.costMicros)}, {formatDateTime(run.createdAt)}
              </span>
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
    </Panel>
  );
}
