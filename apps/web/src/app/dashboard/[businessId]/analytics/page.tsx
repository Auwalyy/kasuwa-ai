'use client';

import { REPORT_DAYS, type ReportDto } from '@kasuwa/shared-types';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { Figures, Lines, Table } from '@/components/reports/parts';
import { RevenueChart } from '@/components/reports/revenue-chart';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { SelectField } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';
import { CHANNEL_LABELS, PAYMENT_METHOD_LABELS } from '@/lib/labels';
import { formatCost, formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';

const PERIODS = REPORT_DAYS.map((days) => ({ value: String(days), label: `Last ${days} days` }));
const METHODS: Record<string, string> = {
  ...PAYMENT_METHOD_LABELS,
  paystack: 'Paystack',
  flutterwave: 'Flutterwave',
};

function formatDuration(hours: number | null): string {
  if (hours === null) return '-';
  if (hours < 1) return 'Under 1 hour';
  if (hours < 48) return `${Math.round(hours)} ${Math.round(hours) === 1 ? 'hour' : 'hours'}`;
  return `${(hours / 24).toFixed(1).replace('.0', '')} days`;
}
const share = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : '-';

function Funnel({ enquiries, qualified, ordered, paid }: ReportDto['funnel']) {
  const steps = [
    ['Customers wrote', enquiries, 'Conversations with a message from the customer'],
    ['Qualified', qualified, 'Marked as qualified or customer, or ordered'],
    ['Ordered', ordered, 'With an order made from the conversation, not cancelled'],
    ['Paid', paid, 'With an order that is fully paid'],
  ] as const;
  if (enquiries === 0) {
    return <p className="text-muted text-sm">No customer wrote in this period.</p>;
  }
  return (
    <ol className="space-y-4">
      {steps.map(([label, count, note]) => (
        <li key={label}>
          <div className="flex items-baseline justify-between gap-4">
            <span className="font-medium">{label}</span>
            <span className="tabular-nums">
              <strong>{count}</strong>{' '}
              <span className="text-muted text-sm">{share(count, enquiries)}</span>
            </span>
          </div>
          <div aria-hidden className="bg-canvas mt-1 h-3 rounded">
            <div
              className="bg-chart h-full rounded-r"
              style={{ width: `${(count / enquiries) * 100}%` }}
            />
          </div>
          <p className="text-muted mt-1 text-xs">{note}</p>
        </li>
      ))}
    </ol>
  );
}

function Report({ report }: { report: ReportDto }) {
  const { business } = useBusiness();
  const { currency, days, orders, money, followUps, ai } = report;
  const base = `/dashboard/${business.id}`;
  const amount = (value: number) => formatMoney(value, currency);
  const average = (revenue: number, count: number) =>
    count > 0 ? amount(Math.round(revenue / count)) : '-';
  const before = `the ${days} days before`;
  return (
    <>
      {report.stockMismatches > 0 && (
        <Notice tone="error">
          The stock of {report.stockMismatches}{' '}
          {report.stockMismatches === 1 ? 'product does' : 'products do'} not match its history.{' '}
          <Link href={`${base}/products`} className="font-medium underline">
            Check stock records
          </Link>
        </Notice>
      )}
      <Figures
        items={[
          {
            label: 'Revenue',
            value: amount(report.revenue),
            note: `${amount(report.previousRevenue)} in ${before}`,
          },
          {
            label: 'Orders paid',
            value: String(report.paidOrders),
            note: `${report.previousPaidOrders} in ${before}`,
          },
          {
            label: 'Average order',
            value: average(report.revenue, report.paidOrders),
            note:
              report.previousPaidOrders > 0
                ? `${average(report.previousRevenue, report.previousPaidOrders)} in ${before}`
                : `no paid orders in ${before}`,
          },
          {
            label: 'Still to be paid',
            value: amount(money.outstanding),
            note: 'on all open orders, now',
          },
        ]}
      />
      <Panel
        title="Revenue per day"
        description="Orders on the day they were fully paid, minus their refunds."
      >
        <RevenueChart daily={report.daily} currency={currency} />
      </Panel>
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="From conversation to payment">
          <Funnel {...report.funnel} />
        </Panel>
        <Panel title="Orders and delivery">
          <Lines
            items={[
              {
                label: 'Orders created',
                value: String(orders.created),
                note: `${orders.createdByAgents} by AI agents`,
              },
              {
                label: 'Time until shipped',
                value: formatDuration(orders.medianHoursToShip),
                note:
                  orders.shipped > 0
                    ? `Median of ${orders.shipped} ${orders.shipped === 1 ? 'order' : 'orders'}`
                    : 'Nothing was shipped',
              },
              { label: 'Failed deliveries', value: String(orders.deliveryFailed) },
              { label: 'Returned completely', value: String(orders.returned) },
              { label: 'Cancelled', value: String(orders.cancelled) },
            ]}
          />
        </Panel>
      </div>
      <Panel
        title="Where orders come from"
        description="Orders created in this period and not cancelled. Revenue is what they brought in so far."
      >
        {report.channels.length === 0 ? (
          <p className="text-muted text-sm">No conversations or orders in this period.</p>
        ) : (
          <Table
            label="Orders by channel"
            head={['Channel', 'Revenue', 'Orders', 'Customers wrote', 'Ordered']}
            rows={report.channels.map((c) => ({
              key: c.channel ?? 'none',
              cells: [
                c.channel ? CHANNEL_LABELS[c.channel] : 'Not made from a conversation',
                amount(c.revenue),
                c.orders,
                c.channel ? c.enquiries : '-',
                c.channel ? `${c.ordered} (${share(c.ordered, c.enquiries)})` : '-',
              ],
            }))}
          />
        )}
      </Panel>
      <Panel
        title="Best sellers"
        description="From paid orders, without returned pieces. Before discounts, delivery and other refunds."
      >
        {report.products.length === 0 ? (
          <p className="text-muted text-sm">Nothing was sold in this period.</p>
        ) : (
          <Table
            label="Best sellers"
            head={['Product', 'Sold', 'Sales']}
            rows={report.products.map((p) => ({
              key: p.variantId,
              cells: [
                <Link
                  key="link"
                  href={`${base}/products/${p.productId}`}
                  className="text-brand hover:underline"
                >
                  {p.name}
                </Link>,
                p.sold,
                amount(p.sales),
              ],
            }))}
          />
        )}
      </Panel>
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Money received" description="Every payment in this period, with deposits.">
          <Lines
            items={[
              ...money.received.map((r) => ({
                label: METHODS[r.method] ?? r.method,
                value: amount(r.amount),
                note: `${r.count} ${r.count === 1 ? 'payment' : 'payments'}`,
              })),
              {
                label: 'Refunded',
                value: money.refunded > 0 ? `-${amount(money.refunded)}` : amount(0),
                note: `${money.refunds} ${money.refunds === 1 ? 'refund' : 'refunds'}`,
              },
              {
                label: 'Online payments that did not fit',
                value: String(money.problems),
                note: `${money.problemsOpen} still need a decision`,
              },
            ]}
          />
        </Panel>
        <Panel title="Follow-ups and AI agents">
          <Lines
            items={[
              {
                label: 'Follow-ups done',
                value: `${followUps.done} of ${followUps.due}`,
                note: 'That were due in this period',
              },
              { label: 'Answered by AI agents', value: String(ai.answered) },
              { label: 'Passed to a person', value: String(ai.handedOff) },
              { label: 'Could not answer', value: String(ai.failed) },
              {
                label: 'Cost of AI',
                value: formatCost(ai.costMicros),
                note: 'Estimate, tests included',
              },
            ]}
          />
        </Panel>
      </div>
      <p className="text-muted text-sm">
        Whole days in the time zone {report.timezone.replace('_', ' ')}, and today so far. Payments
        in test mode are left out. Deleting a customer also deletes their conversations, so earlier
        figures about conversations can become lower.
      </p>
    </>
  );
}

export default function AnalyticsPage() {
  const { business, can } = useBusiness();
  const [days, setDays] = useState('30');
  const { data, error, refetch, isPlaceholderData } = useQuery({
    queryKey: ['reports', business.id, days],
    queryFn: () => api<ReportDto>('GET', `/businesses/${business.id}/reports?days=${days}`),
    placeholderData: keepPreviousData,
    enabled: can('reports:read'),
  });
  if (!can('reports:read')) {
    return <Notice>Only owners, admins and managers can see these figures.</Notice>;
  }
  return (
    <div className="space-y-6">
      <PageHeader title="Analytics" />
      <div className="max-w-56">
        <SelectField
          label="Period"
          options={PERIODS}
          value={days}
          onChange={(e) => setDays(e.target.value)}
        />
      </div>
      {error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !data ? (
        <>
          <Skeleton className="h-28" />
          <Skeleton className="h-72" />
        </>
      ) : (
        <div
          aria-busy={isPlaceholderData}
          className={cn('space-y-6 transition-opacity', isPlaceholderData && 'opacity-60')}
        >
          <Report report={data} />
        </div>
      )}
    </div>
  );
}
