'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { registerSchema, type RegisterInput } from '@kasuwa/validators';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { TextField } from '@/components/ui/field';
import { api } from '@/lib/api';
import { showApiError } from '@/lib/form';
import { AuthForm, AuthHeading, TextLink } from './auth-form';
import { ResendVerification } from './resend-verification';

export function RegisterForm() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: '', email: '', password: '' },
  });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    try {
      await api('POST', '/auth/register', values);
      setSentTo(values.email);
    } catch (error) {
      showApiError(form, error);
    }
  });

  if (sentTo) {
    return (
      <>
        <AuthHeading title="Check your email">
          We sent a link to {sentTo}. Open it and enter your password to finish.
        </AuthHeading>
        <ResendVerification email={sentTo} />
      </>
    );
  }
  return (
    <>
      <AuthHeading title="Create your account">
        Already have one? <TextLink href="/login">Sign in</TextLink>
      </AuthHeading>
      <AuthForm
        onSubmit={(e) => void submit(e)}
        submitLabel="Create account"
        pending={isSubmitting}
        error={errors.root?.message}
      >
        <TextField
          label="Your name"
          autoComplete="name"
          error={errors.name?.message}
          {...form.register('name')}
        />
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          {...form.register('email')}
        />
        <TextField
          label="Password"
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
