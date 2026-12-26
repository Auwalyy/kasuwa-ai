import type { Metadata } from 'next';
import { VerifyEmailForm } from '@/components/auth/verify-email';

export const metadata: Metadata = { title: 'Confirm email' };

export default function Page() {
  return <VerifyEmailForm />;
}
