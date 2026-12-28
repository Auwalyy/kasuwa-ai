'use client';

import type { KnowledgeSourceDetailDto } from '@kasuwa/shared-types';
import { MAX_KNOWLEDGE_TEXT } from '@kasuwa/validators';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { TextArea, TextField } from '@/components/ui/field';
import { Badge, PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';
import { KNOWLEDGE_STATUS_LABELS } from '@/lib/labels';

interface EditProps {
  source: KnowledgeSourceDetailDto;
  save: (input: { title: string; text?: string }) => Promise<unknown>;
}

function EditSource({ source, save }: EditProps) {
  const [title, setTitle] = useState(source.title);
  const [text, setText] = useState(source.text);
  const update = useMutation({
    mutationFn: () => save({ title, ...(text !== source.text && { text }) }),
  });
  // Longer texts come from files. Those are replaced by a new upload.
  const editable = source.text.length <= MAX_KNOWLEDGE_TEXT;
  return (
    <Panel
      title="Content"
      {...(source.kind === 'file' && { description: 'This is the text that we read in the file.' })}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          update.mutate();
        }}
      >
        <TextField
          label="Title"
          required
          minLength={2}
          maxLength={120}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <TextArea
          label="Text"
          rows={14}
          required
          minLength={20}
          readOnly={!editable}
          {...(editable
            ? { maxLength: MAX_KNOWLEDGE_TEXT }
            : { hint: 'Too long to edit here. Upload a new version and delete this one.' })}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {update.error && <Notice tone="error">{update.error.message}</Notice>}
        <Button
          type="submit"
          pending={update.isPending}
          disabled={title === source.title && text === source.text}
        >
          Save
        </Button>
      </form>
    </Panel>
  );
}

export default function KnowledgeSourcePage() {
  const { sourceId } = useParams<{ sourceId: string }>();
  const { business, can } = useBusiness();
  const router = useRouter();
  const client = useQueryClient();
  const path = `/businesses/${business.id}/knowledge/${sourceId}`;
  const key = ['knowledge-source', business.id, sourceId];
  const {
    data: source,
    error,
    refetch,
  } = useQuery({
    queryKey: key,
    queryFn: () => api<KnowledgeSourceDetailDto>('GET', path),
    refetchInterval: ({ state }) => (state.data?.status === 'processing' ? 3_000 : false),
  });
  const reloadLists = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['knowledge', business.id] }),
      client.invalidateQueries({ queryKey: ['agent', business.id] }),
    ]);
  const saved = (updated: KnowledgeSourceDetailDto) => {
    client.setQueryData(key, updated);
    return reloadLists();
  };
  const reprocess = useMutation({
    mutationFn: () => api<KnowledgeSourceDetailDto>('POST', `${path}/reprocess`),
    onSuccess: saved,
  });
  if (error && !source) return <LoadError error={error} retry={() => void refetch()} />;
  if (!source) return <Skeleton className="h-96" />;
  const { status } = source;
  return (
    <div className="space-y-6">
      <PageHeader title={source.title}>
        <Badge tone={status === 'ready' ? 'good' : status === 'failed' ? 'bad' : 'neutral'}>
          {KNOWLEDGE_STATUS_LABELS[status]}
        </Badge>
        {can('knowledge:write') && (
          <>
            {status !== 'processing' && (
              <Button
                size="sm"
                variant="outline"
                pending={reprocess.isPending}
                onClick={() => reprocess.mutate()}
              >
                Process again
              </Button>
            )}
            <ConfirmButton
              label="Delete"
              title="Delete this document?"
              description="Agents can no longer answer from it. This cannot be undone."
              onConfirm={async () => {
                await api('DELETE', path);
                await reloadLists();
                router.push(`/dashboard/${business.id}/knowledge`);
              }}
            />
          </>
        )}
      </PageHeader>
      {source.error && <Notice tone="error">{source.error}</Notice>}
      {reprocess.error && <Notice tone="error">{reprocess.error.message}</Notice>}
      {can('knowledge:write') ? (
        <EditSource
          key={source.id}
          source={source}
          save={async (input) => saved(await api<KnowledgeSourceDetailDto>('PATCH', path, input))}
        />
      ) : (
        <Panel title="Content">
          <p className="break-words whitespace-pre-wrap">{source.text}</p>
        </Panel>
      )}
    </div>
  );
}
