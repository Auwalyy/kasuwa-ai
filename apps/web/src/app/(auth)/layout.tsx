import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '@/components/layout/logo';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-6 py-10">
      <Link href="/" className="self-start">
        <Logo />
      </Link>
      <div className="my-auto py-10">{children}</div>
    </main>
  );
}
