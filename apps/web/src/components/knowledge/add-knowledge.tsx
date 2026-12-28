'use client';

import type { KnowledgeSourceDto } from '@kasuwa/shared-types';
import { MAX_KNOWLEDGE_FILE_BYTES, MAX_KNOWLEDGE_TEXT } from '@kasuwa/validators';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { Notice, Panel } from '@/components/ui/feedback';
import { TextArea, TextField } from '@/components/ui/field';
import { api } from '@/lib/api';

export function AddKnowledge() {
  const { business } = useBusiness();
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const path = `/businesses/${business.id}/knowledge`;
  const reload = () => client.invalidateQueries({ queryKey: ['knowledge', business.id] });
  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > MAX_KNOWLEDGE_FILE_BYTES) throw new Error('Choose a file of up to 5 MB.');
      const query = new URLSearchParams({ filename: file.name });
      return api<KnowledgeSourceDto>('POST', `${path}/files?${query}`, file);
    },
    onSuccess: reload,
  });
  const write = useMutation({
    mutationFn: () => api<KnowledgeSourceDto>('POST', path, { title, text }),
    onSuccess: () => {
      setTitle('');
      setText('');
      return reload();
    },
  });
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Panel
        title="Upload a file"
        description="PDF, Word (DOCX) or text, up to 5 MB. We keep the text and discard the file."
      >
        <div className="space-y-4">
          <input
            ref={input}
            type="file"
            accept=".pdf,.docx,.txt,.md"
            aria-label="Document"
            className="sr-only"
            tabIndex={-1}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) upload.mutate(file);
              e.target.value = '';
            }}
          />
          <Button
            variant="outline"
            pending={upload.isPending}
            onClick={() => input.current?.click()}
          >
            {upload.isPending ? 'Reading…' : 'Choose file'}
          </Button>
          <p className="text-muted text-sm">
            Do not upload anything that customers must not know, or personal data. Scanned pages
            cannot be read yet.
          </p>
          {upload.error && <Notice tone="error">{upload.error.message}</Notice>}
          {upload.data && <Notice>{upload.data.title} was added.</Notice>}
        </div>
      </Panel>
      <Panel title="Write a text" description="For example common questions, delivery or returns.">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            write.mutate();
          }}
        >
          <TextField
            label="Title"
            placeholder="Delivery"
            required
            minLength={2}
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <TextArea
            label="Text"
            rows={5}
            required
            minLength={20}
            maxLength={MAX_KNOWLEDGE_TEXT}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {write.error && <Notice tone="error">{write.error.message}</Notice>}
          <Button type="submit" pending={write.isPending}>
            Add text
          </Button>
        </form>
      </Panel>
    </div>
  );
}
