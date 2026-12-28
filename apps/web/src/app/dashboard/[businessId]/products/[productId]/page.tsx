'use client';

import type { ProductDto, StockMovementDto } from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useBusiness } from '@/components/dashboard/business-context';
import { VariantForm } from '@/components/products/variant-form';
import { VariantRow } from '@/components/products/variant-row';
import { Button } from '@/components/ui/button';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { TextArea, TextField } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/list';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form';
import { formatDateTime } from '@/lib/utils';

interface SectionProps {
  product: ProductDto;
  path: string;
  onChange: (product: ProductDto) => Promise<void>;
}

function DetailsForm({ product, path, onChange }: SectionProps) {
  const [saved, setSaved] = useState(false);
  const form = useForm({
    defaultValues: {
      name: product.name,
      category: product.category ?? '',
      description: product.description ?? '',
      attributes: product.attributes.map((a) => `${a.name}: ${a.value}`).join('\n'),
    },
  });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async ({ attributes, ...values }) => {
    setSaved(false);
    const lines = attributes.split('\n').filter((line) => line.trim());
    if (lines.some((line) => !/^[^:]*\S[^:]*:.*\S/.test(line))) {
      form.setError('attributes', { message: 'Write each line as Name: value' });
      return;
    }
    const parsed = lines.map((line) => {
      const at = line.indexOf(':');
      return { name: line.slice(0, at).trim(), value: line.slice(at + 1).trim() };
    });
    try {
      await onChange(await api<ProductDto>('PATCH', path, { ...values, attributes: parsed }));
      setSaved(true);
    } catch (error) {
      showApiError(form, error);
    }
  });
  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
      {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
      {saved && <Notice>Product saved.</Notice>}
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
      </div>
      <TextArea
        label="Description (optional)"
        error={errors.description?.message}
        {...form.register('description')}
      />
      <TextArea
        label="Attributes (optional)"
        rows={3}
        placeholder="Fabric: Cotton"
        hint="One per line, as Name: value"
        error={errors.attributes?.message}
        {...form.register('attributes')}
      />
      <Button type="submit" pending={isSubmitting}>
        Save product
      </Button>
    </form>
  );
}

function StockHistory({ product, path }: Pick<SectionProps, 'product' | 'path'>) {
  const { data, error, refetch } = useQuery({
    queryKey: ['stock-movements', path],
    queryFn: () => api<StockMovementDto[]>('GET', `${path}/stock-movements`),
  });
  const names = new Map(product.variants.map((v) => [v.id, v.name]));
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  return (
    <Panel title="Stock history" description="The latest 50 changes.">
      <ul className="divide-line divide-y text-sm">
        {data?.map((m) => (
          <li key={m.id} className="flex flex-wrap justify-between gap-x-4 py-3">
            <span>
              <strong className="font-semibold tabular-nums">
                {m.change > 0 ? `+${m.change}` : m.change}
              </strong>{' '}
              {names.get(m.variantId)}: {m.reason}
            </span>
            <span className="text-muted">
              {m.actorName}, {formatDateTime(m.createdAt)}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export default function ProductPage() {
  const { productId } = useParams<{ productId: string }>();
  const { business, can } = useBusiness();
  const client = useQueryClient();
  const path = `/businesses/${business.id}/products/${productId}`;
  const key = ['product', business.id, productId];
  const {
    data: product,
    error,
    refetch,
  } = useQuery({
    queryKey: key,
    queryFn: () => api<ProductDto>('GET', path),
  });
  const onChange = async (updated: ProductDto) => {
    client.setQueryData(key, updated);
    await Promise.all([
      client.invalidateQueries({ queryKey: ['products', business.id] }),
      client.invalidateQueries({ queryKey: ['stock-movements', path] }),
    ]);
  };
  const restore = useMutation({
    mutationFn: () => api<ProductDto>('POST', `${path}/restore`),
    onSuccess: onChange,
  });

  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!product) return <Skeleton className="h-64" />;
  const writable = can('products:write');
  return (
    <div className="space-y-6">
      <PageHeader title={product.name}>
        {writable && !product.archived && (
          <ConfirmButton
            label="Archive"
            title={`Archive ${product.name}?`}
            description="It can no longer be ordered. Past orders keep it, and you can restore it later."
            onConfirm={async () => onChange(await api<ProductDto>('POST', `${path}/archive`))}
          />
        )}
        {writable && product.archived && (
          <Button size="sm" pending={restore.isPending} onClick={() => restore.mutate()}>
            Restore
          </Button>
        )}
      </PageHeader>
      {product.archived && <Notice>This product is archived and cannot be ordered.</Notice>}
      {restore.error && <Notice tone="error">{restore.error.message}</Notice>}
      <Panel title="Prices and stock">
        <ul className="divide-line -mt-4 divide-y">
          {product.variants.map((variant) => (
            <VariantRow key={variant.id} variant={variant} path={path} onChange={onChange} />
          ))}
        </ul>
        {writable && (
          <details className="border-line border-t pt-4">
            <summary className="cursor-pointer text-sm font-semibold">Add a variant</summary>
            <div className="mt-4">
              <VariantForm
                submitLabel="Add variant"
                onSubmit={async (values) =>
                  onChange(await api<ProductDto>('POST', `${path}/variants`, values))
                }
              />
            </div>
          </details>
        )}
      </Panel>
      {writable && (
        <Panel title="Details">
          <DetailsForm product={product} path={path} onChange={onChange} />
        </Panel>
      )}
      <StockHistory product={product} path={path} />
    </div>
  );
}
