'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { resetPasswordSchema } from '@kasuwa/validators';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { TextField } from '@/components/ui/field';
import { useLinkToken } from '@/hooks/use-link-token';
import { useSessionActions } from '@/hooks/use-session';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form';
import { AuthForm, AuthHeading, BadLink, TextLink } from './auth-form';

const formSchema = resetPasswordSchema.pick({ password: true });

export function ResetPasswordForm() {
  const token = useLinkToken();
  const session = useSessionActions();
  const [status, setStatus] = useState<'form' | 'done' | 'rejected'>('form');
  const form = useForm({ resolver: zodResolver(formSchema), defaultValues: { password: '' } });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async ({ password }) => {
    try {
      await api('POST', '/auth/reset-password', { token, password });
      session.end();
      setStatus('done');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'INVALID_TOKEN') setStatus('rejected');
      else showApiError(form, error);
    }
  });

  if (status === 'done') {
    return (
      <>
        <AuthHeading title="Password changed">You have been signed out on all devices.</AuthHeading>
        <TextLink href="/login">Sign in with your new password</TextLink>
      </>
    );
  }
  if (status === 'rejected' || token === '') {
    return (
      <BadLink>
        <TextLink href="/forgot-password">Get a new link</TextLink>
      </BadLink>
    );
  }
  return (
    <>
      <AuthHeading title="Choose a new password">This signs you out on all devices.</AuthHeading>
      <AuthForm
        onSubmit={(e) => void submit(e)}
        submitLabel="Change password"
        pending={isSubmitting}
        error={errors.root?.message}
      >
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 10 characters"
          error={errors.password?.message}
          {...form.register('password')}
        />
      </AuthForm>
    </>
  );
}
