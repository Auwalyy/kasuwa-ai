'use client';

import type {
  AuditLogDto,
  InvitationDto,
  MemberDto,
  Page,
  SalesSummaryDto,
} from '@kasuwa/shared-types';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, Circle } from 'lucide-react';
import Link from 'next/link';
import { useBusiness } from '@/components/dashboard/business-context';
import { Attention } from '@/components/dashboard/attention';
import { Tasks } from '@/components/dashboard/tasks';
import { Button } from '@/components/ui/button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { useSessionActions } from '@/hooks/use-session';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { formatDateTime } from '@/lib/utils';

const ACTION_LABELS: Record<string, string> = {
  'business.created': 'created the business',
  'business.updated': 'updated the business details',
  'business.onboarding_completed': 'finished setup',
  'business.exported': 'downloaded all data of the business',
  'business.deletion_planned': 'asked to delete the business',
  'business.deletion_cancelled': 'cancelled the deletion of the business',
  'business.retention_changed': 'changed how long messages are kept',
  'invitation.created': 'invited someone to the team',
  'invitation.revoked': 'revoked an invitation',
  'invitation.accepted': 'joined the team',
  'member.role_changed': 'changed a role',
  'member.removed': 'removed a team member',
  'member.left': 'left the team',
  'customer.deleted': 'deleted a customer',
  'customers.exported': 'exported the customer list',
  'customers.imported': 'imported customers',
  'product.created': 'added a product',
  'product.updated': 'updated a product',
  'product.archived': 'archived a product',
  'product.restored': 'restored a product',
  'order.payment_recorded': 'recorded a payment',
  'order.refund_recorded': 'recorded a refund',
  'order.cancelled': 'cancelled an order',
  'order.returned': 'recorded a return',
  'order.delivery_fee_changed': 'changed a delivery fee',
  'payment_account.connected': 'connected a payment account',
  'payment_account.updated': 'updated a payment account',
  'payment_account.disconnected': 'disconnected a payment account',
  'payment.problem_resolved': 'solved a payment problem',
  'automation.created': 'created an automation',
  'automation.updated': 'changed an automation',
  'automation.activated': 'activated an automation',
  'automation.paused': 'paused an automation',
  'automation.deleted': 'deleted an automation',
  'billing.checkout_started': 'opened the payment page for a plan',
  'billing.cancelled': 'cancelled the plan',
  'billing.resumed': 'kept the plan after all',
  'billing.changed_by_platform': '(KASUWA AI) changed the plan',
  'support.access_granted': 'allowed KASUWA AI to see technical details',
  'support.access_ended': 'ended the access of KASUWA AI',
  'support.viewed': '(KASUWA AI) looked at technical details',
  'support.suspended': '(KASUWA AI) suspended the business',
  'support.reactivated': '(KASUWA AI) reactivated the business',
};

function SetupPanel() {
  const { business, can } = useBusiness();
  const { refresh } = useSessionActions();
  const base = `/businesses/${business.id}`;
  const enabled = can('team:invite');
  const members = useQuery({
    queryKey: ['members', business.id],
    queryFn: () => api<MemberDto[]>('GET', `${base}/members`),
    enabled,
  });
  const invitations = useQuery({
    queryKey: ['invitations', business.id],
    queryFn: () => api<InvitationDto[]>('GET', `${base}/invitations`),
    enabled,
  });
  const finish = useMutation({
    mutationFn: () => api('POST', `${base}/complete-onboarding`),
    onSuccess: refresh,
  });

  const steps = [
    {
      label: 'Add your city, phone number and description',
      done: Boolean(business.city && business.phone && business.description),
      path: 'settings',
    },
    {
      label: 'Invite a colleague',
      done: (members.data?.length ?? 0) > 1 || (invitations.data?.length ?? 0) > 0,
      path: 'team',
    },
  ];
  return (
    <Panel title="Set up your workspace" description="Both steps are optional.">
      <ul className="space-y-3">
        {steps.map(({ label, done, path }) => (
          <li key={label} className="flex items-center gap-3">
            {done ? (
              <Check className="text-brand size-5" aria-label="Done" />
            ) : (
              <Circle className="text-muted size-5" aria-label="To do" />
            )}
            <Link href={`/dashboard/${business.id}/${path}`} className="hover:underline">
              {label}
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-6 space-y-3">
        {finish.error && <Notice tone="error">{finish.error.message}</Notice>}
        <Button size="sm" pending={finish.isPending} onClick={() => finish.mutate()}>
          Finish setup
        </Button>
      </div>
    </Panel>
  );
}

function SalesFigures() {
  const { business } = useBusiness();
  const { data, error, refetch } = useQuery({
    queryKey: ['sales-summary', business.id],
    queryFn: () => api<SalesSummaryDto>('GET', `/businesses/${business.id}/sales-summary`),
  });
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Skeleton className="h-28" />;
  const period = `last ${data.days} days`;
  const figures = [
    [
      'Revenue',
      formatMoney(data.revenue, data.currency),
      `${period}, fully paid orders minus refunds`,
    ],
    ['Orders', String(data.orders), `${period}, without cancelled`],
    ['Waiting for payment', String(data.unpaidOrders), 'open orders, not fully paid'],
    ['New customers', String(data.newCustomers), period],
    ['Open conversations', String(data.openConversations), 'of any age'],
    ['Unread conversations', String(data.unreadConversations), 'open, not read by the team'],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-3">
      {figures.map(([label, value, note]) => (
        <div key={label} className="border-line bg-surface flex flex-col rounded-xl border p-4">
          <dt className="text-sm font-medium">{label}</dt>
          <dd className="mt-1 text-2xl font-bold break-words">{value}</dd>
          <dd className="text-muted mt-1 text-xs">{note}</dd>
        </div>
      ))}
    </dl>
  );
}

function ActivityPanel() {
  const { business } = useBusiness();
  const { data, error, refetch } = useQuery({
    queryKey: ['audit', business.id],
    queryFn: () => api<Page<AuditLogDto>>('GET', `/businesses/${business.id}/audit-logs?limit=10`),
  });
  return (
    <Panel title="Recent activity">
      {error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !data ? (
        <Skeleton className="h-32" />
      ) : (
        <ul className="divide-line divide-y text-sm">
          {data.items.map((item) => (
            <li key={item.id} className="flex flex-wrap justify-between gap-x-4 py-3">
              <span>
                <strong className="font-semibold">{item.actorName}</strong>{' '}
                {ACTION_LABELS[item.action] ?? item.action}
              </span>
              <time dateTime={item.createdAt} className="text-muted">
                {formatDateTime(item.createdAt)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export default function OverviewPage() {
  const { business, can } = useBusiness();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{business.name}</h1>
      {can('orders:read') && <Attention />}
      {can('orders:read') && <SalesFigures />}
      {!business.onboardingCompletedAt && can('business:update') && <SetupPanel />}
      {can('tasks:manage') && <Tasks />}
      {can('audit:read') && <ActivityPanel />}
    </div>
  );
}
