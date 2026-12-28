'use client';

import {
  AGENT_TYPES,
  type AgentDto,
  type AgentOptionsDto,
  type AiUsageDto,
} from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { Notice, Panel } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { Badge, LinkList, PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';
import { AGENT_STATUS_LABELS, AGENT_TYPE_LABELS, CHANNEL_LABELS } from '@/lib/labels';
import { formatCost } from '@/lib/money';

function CreateAgent() {
  const { business } = useBusiness();
  const router = useRouter();
  const client = useQueryClient();
  const [name, setName] = useState('');
  const [type, setType] = useState<string>('sales');
  const create = useMutation({
    mutationFn: () => api<AgentDto>('POST', `/businesses/${business.id}/agents`, { name, type }),
    onSuccess: async (agent) => {
      await client.invalidateQueries({ queryKey: ['agents', business.id] });
      router.push(`/dashboard/${business.id}/agents/${agent.id}`);
    },
  });
  return (
    <Panel title="New agent" description="It starts as a draft. You set it up and test it first.">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Agent name"
            placeholder="For example Zara"
            required
            minLength={2}
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <SelectField
            label="Job"
            options={AGENT_TYPES.map((value) => ({ value, label: AGENT_TYPE_LABELS[value] }))}
            value={type}
            onChange={(e) => setType(e.target.value)}
          />
        </div>
        {create.error && <Notice tone="error">{create.error.message}</Notice>}
        <Button type="submit" pending={create.isPending}>
          Create agent
        </Button>
      </form>
    </Panel>
  );
}

export default function AgentsPage() {
  const { business, can } = useBusiness();
  const path = `/businesses/${business.id}`;
  const readable = can('agents:read');
  const agents = useQuery({
    queryKey: ['agents', business.id],
    queryFn: () => api<AgentDto[]>('GET', `${path}/agents`),
    enabled: readable,
  });
  const usage = useQuery({
    queryKey: ['ai-usage', business.id],
    queryFn: () => api<AiUsageDto>('GET', `${path}/ai-usage`),
    enabled: readable,
  });
  const options = useQuery({
    queryKey: ['agent-options', business.id],
    queryFn: () => api<AgentOptionsDto>('GET', `${path}/agent-options`),
    enabled: readable,
  });
  if (!readable) {
    return (
      <div className="space-y-6">
        <PageHeader title="AI agents" />
        <Notice>Your role does not include AI agents. Ask an owner or admin for access.</Notice>
      </div>
    );
  }
  const exhausted = usage.data && usage.data.costMicros >= usage.data.budgetMicros;
  return (
    <div className="space-y-6">
      <PageHeader title="AI agents" />
      {options.data?.models.length === 0 && (
        <Notice tone="error">
          No AI provider is set up on this server, so agents cannot answer.
        </Notice>
      )}
      {exhausted && (
        <Notice tone="error">
          The AI budget for this month is used up. Agents have stopped, and new messages wait for
          your team.
        </Notice>
      )}
      {usage.data && (
        <p className="text-muted text-sm">
          This month: {usage.data.runs} answers, {usage.data.handedOff} passed to a person,{' '}
          {formatCost(usage.data.costMicros)} of {formatCost(usage.data.budgetMicros)} AI budget
          used.
        </p>
      )}
      <LinkList
        list={{
          items: agents.data,
          error: agents.error,
          refetch: agents.refetch,
          hasNextPage: false,
          isFetchingNextPage: false,
          fetchNextPage: () => undefined,
        }}
        href={(agent) => `/dashboard/${business.id}/agents/${agent.id}`}
        empty="No agents yet."
      >
        {(agent) => (
          <>
            <span className="min-w-0">
              <span className="block truncate font-medium">{agent.name}</span>
              <span className="text-muted block text-sm">
                {[
                  AGENT_TYPE_LABELS[agent.type],
                  ...agent.channels.map((c) => CHANNEL_LABELS[c]),
                ].join(', ')}
              </span>
            </span>
            <Badge tone={agent.status === 'active' ? 'good' : 'neutral'}>
              {AGENT_STATUS_LABELS[agent.status]}
            </Badge>
          </>
        )}
      </LinkList>
      {can('agents:write') && <CreateAgent />}
    </div>
  );
}
