'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { SessionStateDto } from '@kasuwa/shared-types';
import { verifyEmailSchema } from '@kasuwa/validators';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { TextField } from '@/components/ui/field';
import { useLinkToken } from '@/hooks/use-link-token';
import { useSessionActions } from '@/hooks/use-session';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form';
import { AuthForm, AuthHeading, BadLink, TextLink } from './auth-form';

const formSchema = verifyEmailSchema.pick({ password: true });

export function VerifyEmailForm() {
  const token = useLinkToken();
  const router = useRouter();
  const session = useSessionActions();
  const [rejected, setRejected] = useState(false);
  const form = useForm({ resolver: zodResolver(formSchema), defaultValues: { password: '' } });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async ({ password }) => {
    try {
      session.start(await api<SessionStateDto>('POST', '/auth/verify-email', { token, password }));
      router.replace('/dashboard');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'INVALID_TOKEN') setRejected(true);
      else showApiError(form, error);
    }
  });

  if (rejected || token === '') {
    return (
      <BadLink>
        <TextLink href="/login">Sign in to get a new link</TextLink>
      </BadLink>
    );
  }
  return (
    <>
      <AuthHeading title="Confirm your email">
        Enter the password you chose when you created the account. If you did not create it,{' '}
        <TextLink href="/forgot-password">set your own password</TextLink> instead.
      </AuthHeading>
      <AuthForm
        onSubmit={(e) => void submit(e)}
        submitLabel="Confirm and sign in"
        pending={isSubmitting}
        error={errors.root?.message}
      >
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...form.register('password')}
        />
      </AuthForm>
    </>
  );
}
