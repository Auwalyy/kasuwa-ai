'use client';

import type { PlatformInvoiceDto } from '@kasuwa/shared-types';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { ReasonDialog, useIsAdmin } from '@/components/admin/parts';
import { AdminList } from '@/components/admin/search-list';
import { SelectField } from '@/components/ui/field';
import { Badge, PageHeader } from '@/components/ui/list';
import { INVOICE_LABELS, monthsLabel } from '@/lib/billing';
import { formatMoney } from '@/lib/money';
import { formatDate } from '@/lib/utils';

export default function InvoicesPage() {
  const isAdmin = useIsAdmin();
  const client = useQueryClient();
  const [status, setStatus] = useState('');
  const reload = () => client.invalidateQueries({ queryKey: ['platform'] });
  return (
    <>
      <PageHeader title="Invoices" />
      <div className="max-w-xs">
        <SelectField
          label="Show"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          options={[
            { value: '', label: 'All with money' },
            { value: 'review', label: 'Need a decision' },
            { value: 'paid', label: 'Paid' },
          ]}
        />
      </div>
      <AdminList<PlatformInvoiceDto> resource="invoices" filters={{ status }}>
        {(i) => (
          <>
            <div className="min-w-0 text-sm">
              <Link href={`/admin/businesses/${i.businessId}`} className="font-semibold underline">
                {i.businessName}
              </Link>
              <p>
                {i.planName}, {monthsLabel(i.months)}
                {i.number !== null && ` · Invoice ${i.number}`}
                {i.source === 'manual' && ' · Entered by hand'}
              </p>
              <p className="text-muted break-all">
                {formatDate(i.createdAt)} · {i.reference}
              </p>
              {i.status === 'review' && i.receivedAmount !== null && (
                <p className="text-danger">
                  Received {formatMoney(i.receivedAmount, i.currency)} for a price of{' '}
                  {formatMoney(i.amount, i.currency)}
                  {i.credit > 0 && ', and its credit no longer fits'}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {i.test && <Badge>Test</Badge>}
              <Badge
                tone={i.status === 'paid' ? 'good' : i.status === 'review' ? 'bad' : 'neutral'}
              >
                {INVOICE_LABELS[i.status]}
              </Badge>
              <span className="font-semibold tabular-nums">
                {formatMoney(i.amount, i.currency)}
              </span>
              {isAdmin && i.status === 'review' && (
                <>
                  <ReasonDialog
                    label="Accept"
                    title="Accept this payment?"
                    description="The business gets the full time of this invoice, after any time that it already has."
                    path={`/platform/invoices/${i.id}/resolve`}
                    body={{ activate: true }}
                    onDone={reload}
                  />
                  <ReasonDialog
                    label="Money returned"
                    danger
                    title="Did you return the money?"
                    description="Return it at Paystack first. This only records it, and the business gets no time."
                    path={`/platform/invoices/${i.id}/resolve`}
                    body={{ activate: false }}
                    onDone={reload}
                  />
                </>
              )}
            </div>
          </>
        )}
      </AdminList>
    </>
  );
}
