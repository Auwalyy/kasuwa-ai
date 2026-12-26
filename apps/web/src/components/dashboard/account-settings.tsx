'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { SessionDto, SessionStateDto } from '@kasuwa/shared-types';
import {
  changePasswordSchema,
  updateProfileSchema,
  type ChangePasswordInput,
} from '@kasuwa/validators';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { LoadError, Notice, Panel, Skeleton } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { useSessionActions } from '@/hooks/use-session';
import { api, setCsrfToken } from '@/lib/api';
import { showApiError } from '@/lib/form';
import { formatDateTime } from '@/lib/utils';

export function ProfilePanel({ name }: { name: string }) {
  const { refresh } = useSessionActions();
  const [saved, setSaved] = useState(false);
  const form = useForm({ resolver: zodResolver(updateProfileSchema), defaultValues: { name } });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async (values) => {
    setSaved(false);
    try {
      await api('PATCH', '/account', values);
      await refresh();
      setSaved(true);
    } catch (error) {
      showApiError(form, error);
    }
  });
  return (
    <Panel title="Your profile">
      <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
        {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
        {saved && <Notice>Profile saved.</Notice>}
        <TextField
          label="Your name"
          autoComplete="name"
          error={errors.name?.message}
          {...form.register('name')}
        />
        <Button type="submit" pending={isSubmitting}>
          Save profile
        </Button>
      </form>
    </Panel>
  );
}

export function PasswordPanel() {
  const client = useQueryClient();
  const { refresh } = useSessionActions();
  const [saved, setSaved] = useState(false);
  const form = useForm<ChangePasswordInput>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async (values) => {
    setSaved(false);
    try {
      const session = await api<SessionStateDto>('POST', '/account/password', values);
      // The session was replaced, so the previous CSRF token no longer works.
      setCsrfToken(session.csrfToken);
      await Promise.all([refresh(), client.invalidateQueries({ queryKey: ['sessions'] })]);
      form.reset();
      setSaved(true);
    } catch (error) {
      showApiError(form, error);
    }
  });
  return (
    <Panel title="Password" description="Changing it signs you out on every other device.">
      <form method="post" noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
        {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
        {saved && <Notice>Password changed.</Notice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Current password"
            type="password"
            autoComplete="current-password"
            error={errors.currentPassword?.message}
            {...form.register('currentPassword')}
          />
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            hint="At least 10 characters"
            error={errors.newPassword?.message}
            {...form.register('newPassword')}
          />
        </div>
        <Button type="submit" pending={isSubmitting}>
          Change password
        </Button>
      </form>
    </Panel>
  );
}

export function SessionsPanel() {
  const client = useQueryClient();
  const { data, error, refetch } = useQuery({
    queryKey: ['sessions'],
    queryFn: () => api<SessionDto[]>('GET', '/account/sessions'),
  });
  const revoke = async (path: string) => {
    await api('DELETE', path);
    await client.invalidateQueries({ queryKey: ['sessions'] });
  };
  return (
    <Panel title="Where you are signed in">
      {error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !data ? (
        <Skeleton className="h-20" />
      ) : (
        <>
          <ul className="divide-line divide-y">
            {data.map((session) => (
              <li key={session.id} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0 text-sm">
                  <p className="truncate font-medium">{session.userAgent ?? 'Unknown device'}</p>
                  <p className="text-muted">
                    {session.current
                      ? 'This device'
                      : `Last active ${formatDateTime(session.lastSeenAt)}`}
                  </p>
                </div>
                {!session.current && (
                  <ConfirmButton
                    label="Sign out"
                    title="Sign out this device?"
                    description="It will need the password to sign in again."
                    onConfirm={() => revoke(`/account/sessions/${session.id}`)}
                  />
                )}
              </li>
            ))}
          </ul>
          {data.length > 1 && (
            <ConfirmButton
              label="Sign out all other devices"
              title="Sign out all other devices?"
              description="Only this device stays signed in."
              onConfirm={() => revoke('/account/sessions')}
            />
          )}
        </>
      )}
    </Panel>
  );
}
