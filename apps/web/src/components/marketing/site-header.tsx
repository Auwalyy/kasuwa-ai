'use client';

import { Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Logo } from '@/components/layout/logo';
import { Button, buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { PAGES } from './pages';

export function SiteHeader() {
  const pathname = usePathname();
  // Remembers the page on which it was opened, so that following a link closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const isOpen = openOn === pathname;
  return (
    <header className="border-line bg-surface border-b">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 px-6 py-3">
        <Link href="/" aria-label="KASUWA AI, home">
          <Logo />
        </Link>
        <Button
          variant="ghost"
          size="icon"
          className="lg:hidden"
          aria-label={isOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={isOpen}
          aria-controls="site-menu"
          onClick={() => setOpenOn(isOpen ? null : pathname)}
        >
          {isOpen ? <X /> : <Menu />}
        </Button>
        <nav
          id="site-menu"
          aria-label="Main"
          className={cn(
            'w-full flex-col gap-1 py-3 lg:flex lg:w-auto lg:flex-1 lg:flex-row lg:items-center lg:py-0',
            isOpen ? 'flex' : 'hidden',
          )}
        >
          {PAGES.map(([label, href]) => (
            <Link
              key={href}
              href={href}
              aria-current={pathname === href ? 'page' : undefined}
              className={cn(
                buttonVariants({ variant: 'ghost', size: 'sm' }),
                'justify-start font-medium',
                pathname === href && 'text-brand',
              )}
            >
              {label}
            </Link>
          ))}
          <div className="mt-2 flex gap-2 lg:mt-0 lg:ml-auto">
            <Link href="/login" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              Sign in
            </Link>
            <Link href="/register" className={buttonVariants({ size: 'sm' })}>
              Create account
            </Link>
          </div>
        </nav>
      </div>
    </header>
  );
}
