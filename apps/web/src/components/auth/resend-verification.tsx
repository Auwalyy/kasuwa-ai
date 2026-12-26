'use client';

import { useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/feedback';
import { api } from '@/lib/api';

export function ResendVerification({ email }: { email: string }) {
  const resend = useMutation({
    mutationFn: () => api('POST', '/auth/resend-verification', { email }),
  });
  if (resend.isSuccess)
    return <Notice>A new link is on its way. Older links no longer work.</Notice>;
  return (
    <div className="space-y-3">
      {resend.error && <Notice tone="error">{resend.error.message}</Notice>}
      <Button variant="outline" pending={resend.isPending} onClick={() => resend.mutate()}>
        Send the email again
      </Button>
    </div>
  );
}
