'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { BusinessDto } from '@kasuwa/shared-types';
import {
  COUNTRIES,
  INDUSTRIES,
  INDUSTRY_LABELS,
  createBusinessSchema,
  type CreateBusinessInput,
} from '@kasuwa/validators';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/feedback';
import { SelectField, TextArea, TextField } from '@/components/ui/field';
import { showApiError } from '@/lib/form';

const industries = INDUSTRIES.map((value) => ({ value, label: INDUSTRY_LABELS[value] }));
const countries = Object.entries(COUNTRIES).map(([value, { name }]) => ({ value, label: name }));

interface Props {
  business?: BusinessDto;
  submitLabel: string;
  savedMessage?: string;
  onSubmit: (values: CreateBusinessInput) => Promise<unknown>;
}

export function BusinessForm({ business, submitLabel, savedMessage, onSubmit }: Props) {
  const [saved, setSaved] = useState(false);
  const form = useForm<z.input<typeof createBusinessSchema>, unknown, CreateBusinessInput>({
    resolver: zodResolver(createBusinessSchema),
    defaultValues: {
      name: business?.name ?? '',
      industry: (business?.industry as CreateBusinessInput['industry']) ?? 'online_retail',
      country: (business?.country as CreateBusinessInput['country']) ?? 'NG',
      city: business?.city ?? '',
      phone: business?.phone ?? '',
      website: business?.website ?? '',
      description: business?.description ?? '',
    },
  });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    setSaved(false);
    try {
      await onSubmit(values);
      setSaved(true);
    } catch (error) {
      showApiError(form, error);
    }
  });

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
      {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
      {saved && savedMessage && <Notice>{savedMessage}</Notice>}
      <TextField
        label="Business name"
        autoComplete="organization"
        error={errors.name?.message}
        {...form.register('name')}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="What do you sell?"
          options={industries}
          error={errors.industry?.message}
          {...form.register('industry')}
        />
        <SelectField
          label="Country"
          options={countries}
          hint="Sets your currency and time zone"
          error={errors.country?.message}
          {...form.register('country')}
        />
        <TextField
          label="City (optional)"
          error={errors.city?.message}
          {...form.register('city')}
        />
        <TextField
          label="Phone (optional)"
          type="tel"
          autoComplete="tel"
          error={errors.phone?.message}
          {...form.register('phone')}
        />
      </div>
      <TextField
        label="Website (optional)"
        type="url"
        placeholder="https://"
        error={errors.website?.message}
        {...form.register('website')}
      />
      <TextArea
        label="About the business (optional)"
        error={errors.description?.message}
        {...form.register('description')}
      />
      <Button type="submit" pending={isSubmitting}>
        {submitLabel}
      </Button>
    </form>
  );
}
