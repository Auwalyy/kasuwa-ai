import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '@/components/layout/logo';
import { PAGES } from '@/components/marketing/pages';
import { SiteHeader } from '@/components/marketing/site-header';

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main>{children}</main>
      <footer className="border-line mt-24 border-t">
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-8 px-6 py-12">
          <div className="max-w-sm">
            <Logo />
            <p className="text-muted mt-3 text-sm">
              From customer conversation to completed order.
            </p>
          </div>
          <nav aria-label="More pages">
            <ul className="flex flex-wrap gap-x-6 gap-y-3 text-sm font-medium">
              {[...PAGES, ['Sign in', '/login'] as const].map(([label, href]) => (
                <li key={href}>
                  <Link href={href} className="hover:underline">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </footer>
    </>
  );
}
