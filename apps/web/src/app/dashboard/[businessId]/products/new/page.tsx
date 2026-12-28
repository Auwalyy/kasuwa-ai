'use client';

import type { ProductDto } from '@kasuwa/shared-types';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { useBusiness } from '@/components/dashboard/business-context';
import { readAmount } from '@/components/products/variant-fields';
import { Button } from '@/components/ui/button';
import { Notice, Panel } from '@/components/ui/feedback';
import { TextArea, TextField } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/list';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form';

export default function NewProductPage() {
  const { business } = useBusiness();
  const router = useRouter();
  const client = useQueryClient();
  const form = useForm({
    defaultValues: { name: '', category: '', description: '', price: '', quantity: '0', sku: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async ({ name, category, description, quantity, sku }) => {
    const price = readAmount(form, 'price');
    if (price === undefined) return;
    try {
      const created = await api<ProductDto>('POST', `/businesses/${business.id}/products`, {
        name,
        category,
        description,
        variants: [{ name: 'Default', sku, price, quantity: Number(quantity) }],
      });
      await client.invalidateQueries({ queryKey: ['products', business.id] });
      router.replace(`/dashboard/${business.id}/products/${created.id}`);
    } catch (error) {
      // The form shows the first variant's fields next to the product's own.
      const flattened =
        error instanceof ApiError
          ? new ApiError(
              error.message,
              error.code,
              error.status,
              error.details.map((d) => ({ ...d, path: d.path.replace('variants.0.', '') })),
            )
          : error;
      showApiError(form, flattened);
    }
  });
  return (
    <div className="space-y-6">
      <PageHeader title="Add product" />
      <Panel
        title="Details"
        description="You can add sizes, colours and other variants afterwards."
      >
        <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
          {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Product name"
              error={errors.name?.message}
              {...form.register('name', { required: 'Enter a name' })}
            />
            <TextField
              label="Category (optional)"
              error={errors.category?.message}
              {...form.register('category')}
            />
            <TextField
              label={`Price (${business.currency})`}
              inputMode="decimal"
              error={errors.price?.message}
              {...form.register('price')}
            />
            <TextField
              label="In stock"
              type="number"
              min={0}
              step={1}
              error={errors.quantity?.message}
              {...form.register('quantity')}
            />
          </div>
          <TextField label="SKU (optional)" error={errors.sku?.message} {...form.register('sku')} />
          <TextArea
            label="Description (optional)"
            error={errors.description?.message}
            {...form.register('description')}
          />
          <Button type="submit" pending={isSubmitting}>
            Add product
          </Button>
        </form>
      </Panel>
    </div>
  );
}
