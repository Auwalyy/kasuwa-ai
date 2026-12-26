'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { emailOnlySchema } from '@kasuwa/validators';
import { useForm } from 'react-hook-form';
import { TextField } from '@/components/ui/field';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form';
import { AuthForm, AuthHeading, TextLink } from './auth-form';

export function ForgotPasswordForm() {
  const form = useForm({ resolver: zodResolver(emailOnlySchema), defaultValues: { email: '' } });
  const { errors, isSubmitting, isSubmitSuccessful } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    try {
      await api('POST', '/auth/forgot-password', values);
    } catch (error) {
      showApiError(form, error);
    }
  });

  if (isSubmitSuccessful) {
    return (
      <AuthHeading title="Check your email">
        If that address has an account, we sent it a link that works for one hour.
      </AuthHeading>
    );
  }
  return (
    <>
      <AuthHeading title="Forgot your password?">
        We will email you a link to choose a new one.
      </AuthHeading>
      <AuthForm
        onSubmit={(e) => void submit(e)}
        submitLabel="Send link"
        pending={isSubmitting}
        error={errors.root?.message}
      >
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          {...form.register('email')}
        />
      </AuthForm>
      <p className="mt-5">
        <TextLink href="/login">Back to sign in</TextLink>
      </p>
    </>
  );
}
