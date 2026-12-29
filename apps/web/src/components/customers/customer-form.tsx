'use client';

import type { CustomerDto } from '@kasuwa/shared-types';
import { LANGUAGES, type LanguageCode, type LeadStatus } from '@kasuwa/validators';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { showApiError } from '@/lib/form';
import { LEAD_LABELS, toOptions } from '@/lib/labels';

interface Props {
  customer?: CustomerDto;
  submitLabel: string;
  onSubmit: (values: object) => Promise<unknown>;
}

export function CustomerForm({ customer, submitLabel, onSubmit }: Props) {
  const [saved, setSaved] = useState(false);
  const form = useForm({
    defaultValues: {
      name: customer?.name ?? '',
      phone: customer?.phone ?? '',
      email: customer?.email ?? '',
      location: customer?.location ?? '',
      language: (customer?.language ?? 'en') as LanguageCode,
      leadStatus: (customer?.leadStatus ?? 'new') as LeadStatus,
      optedOut: customer?.optedOut ?? false,
      tags: customer?.tags.join(', ') ?? '',
    },
  });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async ({ tags, ...values }) => {
    setSaved(false);
    try {
      await onSubmit({
        ...values,
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setSaved(true);
    } catch (error) {
      showApiError(form, error);
    }
  });
  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
      {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
      {saved && customer && <Notice>Customer saved.</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Name"
          error={errors.name?.message}
          {...form.register('name', { required: 'Enter a name' })}
        />
        <TextField
          label="Phone (optional)"
          type="tel"
          error={errors.phone?.message}
          {...form.register('phone')}
        />
        <TextField
          label="Email (optional)"
          type="email"
          error={errors.email?.message}
          {...form.register('email')}
        />
        <TextField
          label="Location (optional)"
          error={errors.location?.message}
          {...form.register('location')}
        />
        <SelectField
          label="Language"
          options={toOptions(LANGUAGES)}
          {...form.register('language')}
        />
        <SelectField
          label="Status"
          options={toOptions(LEAD_LABELS)}
          {...form.register('leadStatus')}
        />
      </div>
      <TextField
        label="Tags (optional)"
        hint="Separate tags with commas"
        error={errors.tags?.message}
        {...form.register('tags')}
      />
      <label className="flex min-h-9 items-center gap-2 text-sm">
        <input type="checkbox" className="accent-brand size-4" {...form.register('optedOut')} />
        Does not want automatic messages
      </label>
      <Button type="submit" pending={isSubmitting}>
        {submitLabel}
      </Button>
    </form>
  );
}
