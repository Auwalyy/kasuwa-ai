'use client';

import { audienceOf, type AgentDto } from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { AgentActivity } from '@/components/agents/agent-activity';
import { AgentChat } from '@/components/agents/agent-chat';
import { AgentSettings } from '@/components/agents/agent-settings';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { LoadError, Notice, Skeleton } from '@/components/ui/feedback';
import { Badge, PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';
import { AGENT_STATUS_LABELS, AGENT_TYPE_LABELS } from '@/lib/labels';

export default function AgentPage() {
  const { agentId } = useParams<{ agentId: string }>();
  const { business, can } = useBusiness();
  const client = useQueryClient();
  const path = `/businesses/${business.id}/agents/${agentId}`;
  const key = ['agent', business.id, agentId];
  const {
    data: agent,
    error,
    refetch,
  } = useQuery({
    queryKey: key,
    queryFn: () => api<AgentDto>('GET', path),
  });
  const saved = (updated: AgentDto) => {
    client.setQueryData(key, updated);
    return client.invalidateQueries({ queryKey: ['agents', business.id] });
  };
  const status = useMutation({
    mutationFn: (action: 'activate' | 'pause') => api<AgentDto>('POST', `${path}/${action}`),
    onSuccess: saved,
  });
  if (error && !agent) return <LoadError error={error} retry={() => void refetch()} />;
  if (!agent) return <Skeleton className="h-96" />;

  const editable = can('agents:write');
  const forCustomers = audienceOf(agent.type) === 'customers';
  const active = agent.status === 'active';
  const missing = !agent.tested
    ? 'Send a test message with the current settings before you activate the agent.'
    : forCustomers && agent.channels.length === 0
      ? 'Choose at least one channel in the settings before you activate the agent.'
      : null;
  return (
    <div className="space-y-6">
      <PageHeader title={agent.name}>
        <Badge tone={active ? 'good' : 'neutral'}>{AGENT_STATUS_LABELS[agent.status]}</Badge>
        {editable && (
          <Button
            size="sm"
            variant={active ? 'outline' : 'primary'}
            pending={status.isPending}
            disabled={!active && missing !== null}
            onClick={() => status.mutate(active ? 'pause' : 'activate')}
          >
            {active ? 'Pause agent' : 'Activate agent'}
          </Button>
        )}
      </PageHeader>
      <p className="text-muted text-sm">{AGENT_TYPE_LABELS[agent.type]}</p>
      {status.error && <Notice tone="error">{status.error.message}</Notice>}
      {editable && !active && missing && <Notice>{missing}</Notice>}
      {(editable || (!forCustomers && active)) && (
        <AgentChat
          agent={agent}
          onReply={() =>
            Promise.all([
              client.invalidateQueries({ queryKey: key }),
              client.invalidateQueries({ queryKey: [`agents/${agentId}/runs`, business.id] }),
              client.invalidateQueries({ queryKey: ['ai-usage', business.id] }),
            ])
          }
        />
      )}
      {editable && <AgentSettings agent={agent} onSaved={saved} />}
      <AgentActivity agentId={agentId} />
    </div>
  );
}
