'use client';

import type { ProductDto, VariantDto } from '@kasuwa/shared-types';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form';
import { formatMoney } from '@/lib/money';
import { VariantForm } from './variant-form';

interface Props {
  variant: VariantDto;
  path: string;
  onChange: (product: ProductDto) => Promise<void>;
}

function StockForm({
  path,
  onSaved,
}: {
  path: string;
  onSaved: (product: ProductDto) => Promise<void>;
}) {
  const form = useForm({ defaultValues: { change: '', reason: '' } });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async ({ change, reason }) => {
    try {
      await onSaved(
        await api<ProductDto>('POST', `${path}/stock`, { change: Number(change), reason }),
      );
    } catch (error) {
      showApiError(form, error);
    }
  });
  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
      {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Add or remove"
          type="number"
          step={1}
          hint="Use a minus sign to remove, such as -2"
          error={errors.change?.message}
          {...form.register('change')}
        />
        <TextField
          label="Reason"
          placeholder="New delivery"
          error={errors.reason?.message}
          {...form.register('reason')}
        />
      </div>
      <Button type="submit" size="sm" pending={isSubmitting}>
        Update stock
      </Button>
    </form>
  );
}

export function VariantRow({ variant, path, onChange }: Props) {
  const { business, can } = useBusiness();
  const [open, setOpen] = useState<'edit' | 'stock' | null>(null);
  const variantPath = `${path}/variants/${variant.id}`;
  const saved = async (product: ProductDto) => {
    await onChange(product);
    setOpen(null);
  };
  const toggle = (panel: 'edit' | 'stock') => setOpen(open === panel ? null : panel);
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-medium">{variant.name}</p>
          <p className="text-muted text-sm">
            {variant.salePrice != null && <s>{formatMoney(variant.price, business.currency)}</s>}{' '}
            {formatMoney(variant.salePrice ?? variant.price, business.currency)}, {variant.quantity}{' '}
            in stock{variant.sku && `, ${variant.sku}`}
          </p>
        </div>
        {can('products:write') && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              aria-expanded={open === 'stock'}
              aria-label={`Stock of ${variant.name}`}
              onClick={() => toggle('stock')}
            >
              Stock
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-expanded={open === 'edit'}
              aria-label={`Edit ${variant.name}`}
              onClick={() => toggle('edit')}
            >
              Edit
            </Button>
          </div>
        )}
      </div>
      {open && (
        <div className="mt-4">
          {open === 'stock' ? (
            <StockForm path={variantPath} onSaved={saved} />
          ) : (
            <VariantForm
              variant={variant}
              submitLabel="Save variant"
              onSubmit={async (values) =>
                saved(await api<ProductDto>('PATCH', variantPath, values))
              }
            />
          )}
        </div>
      )}
    </li>
  );
}
