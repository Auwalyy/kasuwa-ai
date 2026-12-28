'use client';

import { audienceOf, type AgentChatReplyDto, type AgentDto } from '@kasuwa/shared-types';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { Notice, Panel } from '@/components/ui/feedback';
import { TextArea } from '@/components/ui/field';
import { api } from '@/lib/api';
import { TOOL_LABELS } from '@/lib/labels';
import { cn } from '@/lib/utils';

interface Entry {
  role: 'user' | 'assistant';
  text: string;
  reply?: AgentChatReplyDto;
}
const MAX_MESSAGES = 20;

const describeTool = (name: string) =>
  name in TOOL_LABELS ? TOOL_LABELS[name as keyof typeof TOOL_LABELS] : 'Pass to a person';

export function AgentChat({ agent, onReply }: { agent: AgentDto; onReply: () => unknown }) {
  const { business } = useBusiness();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [text, setText] = useState('');
  const send = useMutation({
    mutationFn: (messages: Entry[]) =>
      api<AgentChatReplyDto>('POST', `/businesses/${business.id}/agents/${agent.id}/chat`, {
        messages: messages.slice(-MAX_MESSAGES + 1).map(({ role, text }) => ({ role, text })),
      }),
    onSuccess: (reply, messages) => {
      setEntries([...messages, { role: 'assistant', text: reply.message, reply }]);
      setText('');
      return onReply();
    },
  });
  const isTest = audienceOf(agent.type) === 'customers';
  return (
    <Panel
      title={isTest ? 'Test chat' : `Ask ${agent.name}`}
      description={
        isTest
          ? 'Write as a customer would. Nobody receives anything, and no orders or notes are saved.'
          : 'It can look things up, but it cannot change anything.'
      }
    >
      <div className="space-y-4">
        {entries.length > 0 && (
          <ul aria-label="Chat" aria-live="polite" className="space-y-3">
            {entries.map((entry, index) => (
              <li
                key={index}
                className={cn('flex flex-col', entry.role === 'user' ? 'items-end' : 'items-start')}
              >
                <p
                  className={cn(
                    'max-w-[85%] rounded-2xl px-4 py-2.5 break-words whitespace-pre-wrap',
                    entry.role === 'user' ? 'bg-brand text-white' : 'bg-canvas border-line border',
                  )}
                >
                  {entry.text}
                </p>
                {entry.reply && entry.reply.tools.length > 0 && (
                  <p className="text-muted mt-1 text-xs">
                    Used: {entry.reply.tools.map((t) => describeTool(t.name)).join(', ')}
                  </p>
                )}
                {entry.reply && entry.reply.sources.length > 0 && (
                  <p className="text-muted mt-1 text-xs">Read: {entry.reply.sources.join(', ')}</p>
                )}
                {entry.reply?.handoff && (
                  <p className="text-danger mt-1 text-xs">
                    Would ask for a person: {entry.reply.handoff}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            send.mutate([...entries, { role: 'user', text: text.trim() }]);
          }}
        >
          <TextArea
            label={isTest ? 'Message as a customer' : 'Your question'}
            rows={2}
            maxLength={4000}
            value={text}
            disabled={send.isPending}
            onChange={(e) => setText(e.target.value)}
          />
          {send.error && <Notice tone="error">{send.error.message}</Notice>}
          <div className="flex gap-2">
            <Button type="submit" size="sm" pending={send.isPending} disabled={!text.trim()}>
              {send.isPending ? 'Waiting for an answer…' : isTest ? 'Send test' : 'Ask'}
            </Button>
            {entries.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                disabled={send.isPending}
                onClick={() => setEntries([])}
              >
                Start again
              </Button>
            )}
          </div>
        </form>
      </div>
    </Panel>
  );
}
