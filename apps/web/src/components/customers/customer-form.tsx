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
  /** Returns the customer as saved. */
  onSubmit: (values: object) => Promise<CustomerDto | void>;
}

const toValues = (customer?: CustomerDto) => ({
  name: customer?.name ?? '',
  phone: customer?.phone ?? '',
  email: customer?.email ?? '',
  location: customer?.location ?? '',
  language: (customer?.language ?? 'en') as LanguageCode,
  leadStatus: (customer?.leadStatus ?? 'new') as LeadStatus,
  optedOut: customer?.optedOut ?? false,
  tags: customer?.tags.join(', ') ?? '',
});

/**
 * Payments, agents and the customer change these details too, for example with STOP. The form follows
 * such changes, and sends only what the person edited, so that saving never undoes them.
 */
export function CustomerForm({ customer, submitLabel, onSubmit }: Props) {
  const [saved, setSaved] = useState(false);
  const form = useForm({
    defaultValues: toValues(customer),
    ...(customer && { values: toValues(customer) }),
    resetOptions: { keepDirtyValues: true },
  });
  const { errors, isSubmitting, dirtyFields } = form.formState;
  const submit = form.handleSubmit(async (values) => {
    setSaved(false);
    const all = {
      ...values,
      tags: values.tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    };
    const edited = Object.entries(all).filter(([name]) => name in dirtyFields);
    try {
      if (!customer) await onSubmit(all);
      else if (edited.length > 0) {
        const updated = await onSubmit(Object.fromEntries(edited));
        // Shows everything as it was saved, such as the phone number in its full form.
        if (updated) form.reset(toValues(updated), { keepDirtyValues: false });
      }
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
