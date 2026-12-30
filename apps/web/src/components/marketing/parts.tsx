import Link from 'next/link';
import type { ReactNode } from 'react';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** The main button on a green ground, where the green one would disappear. */
export const ON_GREEN = cn(buttonVariants(), 'bg-accent text-ink hover:bg-accent/90');

export function Section({
  title,
  intro,
  children,
  className,
}: {
  title: string;
  intro?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('mx-auto max-w-6xl px-6 pt-20 sm:pt-28', className)}>
      <h2 className="max-w-2xl text-3xl font-bold tracking-tight sm:text-4xl">{title}</h2>
      {intro && <p className="text-muted mt-4 max-w-2xl text-lg">{intro}</p>}
      <div className="mt-10">{children}</div>
    </section>
  );
}

export function PageIntro({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-6xl px-6 pt-14 sm:pt-20">
      <h1 className="max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl">{title}</h1>
      <div className="text-muted mt-5 max-w-2xl space-y-4 text-lg">{children}</div>
    </div>
  );
}

export function CallToAction() {
  return (
    <section className="mx-auto max-w-6xl px-6 pt-20 sm:pt-28">
      <div className="bg-brand-strong flex flex-wrap items-center justify-between gap-6 rounded-2xl p-8 text-white sm:p-12">
        <div className="max-w-xl">
          <h2 className="text-3xl font-bold tracking-tight">Put your next order in one place</h2>
          <p className="mt-3 text-white/85">
            Create a workspace, add three products and try the agent on yourself. You need no card.
          </p>
        </div>
        <Link href="/register" className={ON_GREEN}>
          Create your workspace
        </Link>
      </div>
    </section>
  );
}
