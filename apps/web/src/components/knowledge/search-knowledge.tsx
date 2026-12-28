'use client';

import type { KnowledgePassageDto } from '@kasuwa/shared-types';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { Notice, Panel } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { api } from '@/lib/api';

export function SearchKnowledge() {
  const { business } = useBusiness();
  const [query, setQuery] = useState('');
  const search = useMutation({
    mutationFn: () =>
      api<KnowledgePassageDto[]>('POST', `/businesses/${business.id}/knowledge/search`, { query }),
  });
  const { data, error } = search;
  return (
    <Panel
      title="Try a question"
      description="See which passages an agent would read before it answers."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          search.mutate();
        }}
      >
        <TextField
          label="Question"
          placeholder="Can I return a dress?"
          required
          minLength={2}
          maxLength={500}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button type="submit" size="sm" variant="outline" pending={search.isPending}>
          Search
        </Button>
        {error && <Notice tone="error">{error.message}</Notice>}
        {data?.length === 0 && (
          <Notice>Nothing fits this question. An agent would say that it does not know.</Notice>
        )}
        {data && data.length > 0 && (
          <ol aria-label="Passages" className="space-y-3 text-sm">
            {data.map((passage, index) => (
              <li key={index} className="border-line rounded-lg border p-4">
                <p className="font-semibold">{passage.title}</p>
                <p className="mt-1 break-words whitespace-pre-wrap">{passage.text}</p>
              </li>
            ))}
          </ol>
        )}
      </form>
    </Panel>
  );
}
