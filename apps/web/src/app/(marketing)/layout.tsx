import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '@/components/layout/logo';
import { buttonVariants } from '@/components/ui/button';

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-5">
        <Link href="/">
          <Logo />
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1 sm:gap-2">
          <Link href="/pricing" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
            Pricing
          </Link>
          <Link href="/login" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
            Sign in
          </Link>
          <Link href="/register" className={buttonVariants({ size: 'sm' })}>
            Create account
          </Link>
        </nav>
      </header>
      <main>{children}</main>
      <footer className="border-line text-muted mt-24 border-t px-6 py-8 text-center text-sm">
        KASUWA AI. Every conversation is an opportunity to grow your business.
      </footer>
    </>
  );
}
