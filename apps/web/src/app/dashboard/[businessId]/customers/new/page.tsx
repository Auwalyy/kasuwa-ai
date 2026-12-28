'use client';

import type { CustomerDto } from '@kasuwa/shared-types';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { CustomerForm } from '@/components/customers/customer-form';
import { useBusiness } from '@/components/dashboard/business-context';
import { Panel } from '@/components/ui/feedback';
import { PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';

export default function NewCustomerPage() {
  const { business } = useBusiness();
  const router = useRouter();
  const client = useQueryClient();
  return (
    <div className="space-y-6">
      <PageHeader title="Add customer" />
      <Panel title="Details">
        <CustomerForm
          submitLabel="Add customer"
          onSubmit={async (values) => {
            const created = await api<CustomerDto>(
              'POST',
              `/businesses/${business.id}/customers`,
              values,
            );
            await client.invalidateQueries({ queryKey: ['customers', business.id] });
            router.replace(`/dashboard/${business.id}/customers/${created.id}`);
          }}
        />
      </Panel>
    </div>
  );
}
