import type { Metadata } from 'next';
import { LoginForm } from '@/components/auth/login';
import { safeNextPath } from '@/lib/utils';

export const metadata: Metadata = { title: 'Sign in' };

export default async function Page({ searchParams }: PageProps<'/login'>) {
  const { next } = await searchParams;
  return <LoginForm next={safeNextPath(typeof next === 'string' ? next : null)} />;
}
