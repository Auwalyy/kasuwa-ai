'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { SessionStateDto } from '@kasuwa/shared-types';
import { loginSchema, type LoginInput } from '@kasuwa/validators';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { TextField } from '@/components/ui/field';
import { useSessionActions } from '@/hooks/use-session';
import { ApiError, api } from '@/lib/api';
import { showApiError } from '@/lib/form';
import { AuthForm, AuthHeading, TextLink } from './auth-form';
import { ResendVerification } from './resend-verification';

export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const session = useSessionActions();
  const [unverified, setUnverified] = useState<string | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    setUnverified(null);
    try {
      session.start(await api<SessionStateDto>('POST', '/auth/login', values));
      router.replace(next);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'EMAIL_NOT_VERIFIED') {
        setUnverified(values.email);
      }
      if (error instanceof ApiError && error.code === 'TWO_FACTOR_REQUIRED') {
        setNeedsCode(true);
        return;
      }
      showApiError(form, error);
    }
  });

  return (
    <>
      <AuthHeading title="Sign in">
        New to KASUWA AI? <TextLink href="/register">Create an account</TextLink>
      </AuthHeading>
      <AuthForm
        onSubmit={(e) => void submit(e)}
        submitLabel="Sign in"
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
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...form.register('password')}
        />
        {needsCode && (
          <TextField
            label="Code from your authenticator app"
            hint="You lost your phone? Enter a recovery code instead."
            autoComplete="one-time-code"
            autoFocus
            error={errors.code?.message}
            {...form.register('code')}
          />
        )}
      </AuthForm>
      <div className="mt-5 space-y-4">
        {unverified && <ResendVerification email={unverified} />}
        <TextLink href="/forgot-password">Forgot your password?</TextLink>
      </div>
    </>
  );
}
