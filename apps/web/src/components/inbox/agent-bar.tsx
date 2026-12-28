'use client';

import type { AgentActionDto, AgentDto, ConversationDto, Page } from '@kasuwa/shared-types';
import { LANGUAGES } from '@kasuwa/validators';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

interface Props {
  conversation: ConversationDto;
  path: string;
  onChange: () => Promise<unknown>;
}

function PendingAction({
  action,
  onDecided,
}: {
  action: AgentActionDto;
  onDecided: () => Promise<unknown>;
}) {
  const { business, can } = useBusiness();
  const decide = useMutation({
    mutationFn: (decision: 'approve' | 'reject') =>
      api<AgentActionDto>(
        'POST',
        `/businesses/${business.id}/agent-actions/${action.id}/${decision}`,
      ),
    onSettled: onDecided,
  });
  const error = decide.error?.message ?? decide.data?.error;
  return (
    <li className="space-y-2">
      <p>
        <span className="font-semibold">{action.agentName} asks for your approval.</span>{' '}
        {action.summary}
      </p>
      {can('orders:write') ? (
        <div className="flex gap-2">
          <Button size="sm" pending={decide.isPending} onClick={() => decide.mutate('approve')}>
            Approve
          </Button>
          <Button
            size="sm"
            variant="outline"
            pending={decide.isPending}
            onClick={() => decide.mutate('reject')}
          >
            Decline
          </Button>
        </div>
      ) : (
        <p className="text-muted">Someone who can create orders has to decide.</p>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </li>
  );
}

/** Who answers this conversation, and what an AI agent is waiting for. */
export function AgentBar({ conversation, path, onChange }: Props) {
  const { business, can } = useBusiness();
  const { id, channel, ai, handoffReason, language, status } = conversation;
  const agents = useQuery({
    queryKey: ['agents', business.id],
    queryFn: () => api<AgentDto[]>('GET', `/businesses/${business.id}/agents`),
    enabled: can('agents:read'),
  });
  const actions = useQuery({
    queryKey: ['agent-actions', business.id, id],
    queryFn: () =>
      api<Page<AgentActionDto>>(
        'GET',
        `/businesses/${business.id}/agent-actions?status=pending&conversationId=${id}`,
      ),
  });
  const update = useMutation({
    mutationFn: (value: ConversationDto['ai']) => api('PATCH', path, { ai: value }),
    onSuccess: onChange,
  });
  const agent = agents.data?.find((a) => a.status === 'active' && a.channels.includes(channel));
  const pending = actions.data?.items ?? [];
  if (!agent && !handoffReason && pending.length === 0) return null;
  const spoken = language && language in LANGUAGES && LANGUAGES[language as keyof typeof LANGUAGES];
  return (
    <div
      role="region"
      aria-label="AI agent"
      className="border-line bg-canvas space-y-3 border-b p-4 text-sm"
    >
      {handoffReason && (
        <p role="status" className="bg-danger-soft text-danger rounded-lg px-3 py-2">
          <span className="font-semibold">The AI agent asked for a person.</span> {handoffReason}
        </p>
      )}
      {pending.length > 0 && (
        <ul className="space-y-3">
          {pending.map((action) => (
            <PendingAction key={action.id} action={action} onDecided={onChange} />
          ))}
        </ul>
      )}
      {agent && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>
            {ai === 'active'
              ? `${agent.name} (AI) answers this conversation.`
              : `${agent.name} (AI) is paused here. Your team answers.`}
            {spoken && ` The customer writes in ${spoken}.`}
          </p>
          {can('conversations:write') && status === 'open' && (
            <Button
              size="sm"
              variant="outline"
              pending={update.isPending}
              onClick={() => update.mutate(ai === 'active' ? 'paused' : 'active')}
            >
              {ai === 'active' ? 'Pause AI' : 'Let AI answer'}
            </Button>
          )}
        </div>
      )}
      {update.error && (
        <p role="alert" className="text-danger">
          {update.error.message}
        </p>
      )}
    </div>
  );
}
