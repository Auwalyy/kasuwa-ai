'use client';

import type { KnowledgeSourceDto } from '@kasuwa/shared-types';
import { useQuery } from '@tanstack/react-query';
import { useBusiness } from '@/components/dashboard/business-context';
import { AddKnowledge } from '@/components/knowledge/add-knowledge';
import { SearchKnowledge } from '@/components/knowledge/search-knowledge';
import { Notice } from '@/components/ui/feedback';
import { Badge, LinkList, PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';
import { KNOWLEDGE_STATUS_LABELS } from '@/lib/labels';

export default function KnowledgePage() {
  const { business, can } = useBusiness();
  const readable = can('knowledge:read');
  const sources = useQuery({
    queryKey: ['knowledge', business.id],
    queryFn: () => api<KnowledgeSourceDto[]>('GET', `/businesses/${business.id}/knowledge`),
    enabled: readable,
    refetchInterval: ({ state }) =>
      state.data?.some((s) => s.status === 'processing') ? 3_000 : false,
  });
  if (!readable) {
    return (
      <div className="space-y-6">
        <PageHeader title="Knowledge base" />
        <Notice>
          Your role does not include the knowledge base. Ask an owner or admin for access.
        </Notice>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <PageHeader title="Knowledge base" />
      <p className="text-muted">
        Documents that your AI agents can answer from. Choose in the settings of each agent which
        ones it may use.
      </p>
      <LinkList
        list={{
          items: sources.data,
          error: sources.error,
          refetch: sources.refetch,
          hasNextPage: false,
          isFetchingNextPage: false,
          fetchNextPage: () => undefined,
        }}
        href={(s) => `/dashboard/${business.id}/knowledge/${s.id}`}
        empty="No documents yet."
      >
        {(source) => (
          <>
            <span className="min-w-0">
              <span className="block truncate font-medium">{source.title}</span>
              <span className="text-muted block text-sm">
                {source.error ??
                  `${source.kind === 'file' ? 'File' : 'Text'}, ${source.characters.toLocaleString('en-NG')} characters`}
              </span>
            </span>
            <Badge
              tone={
                source.status === 'ready' ? 'good' : source.status === 'failed' ? 'bad' : 'neutral'
              }
            >
              {KNOWLEDGE_STATUS_LABELS[source.status]}
            </Badge>
          </>
        )}
      </LinkList>
      {can('knowledge:write') && <AddKnowledge />}
      {sources.data?.some((s) => s.status === 'ready') && <SearchKnowledge />}
    </div>
  );
}
