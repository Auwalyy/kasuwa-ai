'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';

export function Notice({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'error';
  children: ReactNode;
}) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'rounded-lg px-4 py-3 text-sm',
        tone === 'error' ? 'bg-danger-soft text-danger' : 'bg-brand-soft text-brand-strong',
      )}
    >
      {children}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('bg-line/60 animate-pulse rounded-lg', className)} />;
}

export function LoadError({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <div className="space-y-3">
      <Notice tone="error">{error.message}</Notice>
      <Button variant="outline" size="sm" onClick={retry}>
        Try again
      </Button>
    </div>
  );
}

export function Panel({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="border-line bg-surface rounded-xl border p-5 sm:p-6">
      <h2 className="text-lg font-semibold">{title}</h2>
      {description && <p className="text-muted mt-1 text-sm">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}
