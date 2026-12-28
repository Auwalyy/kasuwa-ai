'use client';

import type { VariantDto } from '@kasuwa/shared-types';
import { useForm } from 'react-hook-form';
import { useBusiness } from '@/components/dashboard/business-context';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { showApiError } from '@/lib/form';
import { moneyToText } from '@/lib/money';
import { readAmount, readOptionalAmount } from './variant-fields';

interface Props {
  variant?: VariantDto;
  submitLabel: string;
  onSubmit: (values: object) => Promise<unknown>;
}

/** Stock is set when a variant is added. Later changes go through the stock form, with a reason. */
export function VariantForm({ variant, submitLabel, onSubmit }: Props) {
  const { business } = useBusiness();
  const form = useForm({
    defaultValues: {
      name: variant?.name ?? '',
      sku: variant?.sku ?? '',
      price: variant ? moneyToText(variant.price) : '',
      salePrice: variant?.salePrice != null ? moneyToText(variant.salePrice) : '',
      quantity: '0',
    },
  });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async ({ name, sku, quantity }) => {
    const price = readAmount(form, 'price');
    const salePrice = readOptionalAmount(form, 'salePrice');
    if (price === undefined || salePrice === undefined) return;
    try {
      await onSubmit({
        name,
        sku,
        price,
        salePrice,
        ...(!variant && { quantity: Number(quantity) }),
      });
      if (!variant) form.reset();
    } catch (error) {
      showApiError(form, error);
    }
  });
  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
      {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Variant name"
          placeholder="Large, red"
          error={errors.name?.message}
          {...form.register('name', { required: 'Enter a name' })}
        />
        <TextField label="SKU (optional)" error={errors.sku?.message} {...form.register('sku')} />
        <TextField
          label={`Price (${business.currency})`}
          inputMode="decimal"
          error={errors.price?.message}
          {...form.register('price')}
        />
        <TextField
          label="Sale price (optional)"
          inputMode="decimal"
          error={errors.salePrice?.message}
          {...form.register('salePrice')}
        />
        {!variant && (
          <TextField
            label="In stock"
            type="number"
            min={0}
            step={1}
            error={errors.quantity?.message}
            {...form.register('quantity')}
          />
        )}
      </div>
      <Button type="submit" size="sm" pending={isSubmitting}>
        {submitLabel}
      </Button>
    </form>
  );
}
