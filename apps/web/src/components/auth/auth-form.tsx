import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/feedback';

export function AuthHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
      {children && <p className="text-muted mt-2">{children}</p>}
    </div>
  );
}

interface Props {
  onSubmit: ComponentProps<'form'>['onSubmit'];
  submitLabel: string;
  pending: boolean;
  error?: string | undefined;
  children: ReactNode;
}

export function AuthForm({ onSubmit, submitLabel, pending, error, children }: Props) {
  return (
    // method="post" keeps passwords out of the URL if the form is submitted before scripts load.
    <form method="post" noValidate onSubmit={onSubmit} className="space-y-4">
      {error && <Notice tone="error">{error}</Notice>}
      {children}
      <Button type="submit" pending={pending} className="w-full">
        {submitLabel}
      </Button>
    </form>
  );
}

export const TextLink = (props: ComponentProps<typeof Link>) => (
  <Link className="text-brand font-semibold underline-offset-4 hover:underline" {...props} />
);

export function BadLink({ children }: { children: ReactNode }) {
  return (
    <>
      <AuthHeading title="This link does not work">
        It may have expired, been used already, or been copied incompletely.
      </AuthHeading>
      {children}
    </>
  );
}
