'use client';

import { ROLE_LABELS, type InvitationPreviewDto } from '@kasuwa/shared-types';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { LoadError, Notice, Skeleton } from '@/components/ui/feedback';
import { useLinkToken } from '@/hooks/use-link-token';
import { useSession, useSessionActions } from '@/hooks/use-session';
import { ApiError, api } from '@/lib/api';
import { AuthHeading, BadLink, TextLink } from './auth-form';

export function InviteView() {
  const token = useLinkToken();
  const router = useRouter();
  const session = useSession();
  const { refresh } = useSessionActions();
  const preview = useQuery({
    queryKey: ['invitation', token],
    queryFn: () => api<InvitationPreviewDto>('POST', '/invitations/preview', { token }),
    enabled: Boolean(token),
  });
  const accept = useMutation({
    mutationFn: () => api<{ businessId: string }>('POST', '/invitations/accept', { token }),
    onSuccess: async ({ businessId }) => {
      await refresh();
      router.replace(`/dashboard/${businessId}/overview`);
    },
  });

  const invalid =
    preview.error instanceof ApiError &&
    ['INVALID_TOKEN', 'VALIDATION_ERROR'].includes(preview.error.code);
  if (token === '' || invalid) {
    return <BadLink>Ask the person who invited you to send a new invitation.</BadLink>;
  }
  if (preview.error)
    return <LoadError error={preview.error} retry={() => void preview.refetch()} />;
  if (!preview.data || session.isPending) return <Skeleton className="h-40" />;

  const { businessName, email, role } = preview.data;
  const user = session.data?.user;
  return (
    <>
      <AuthHeading title={`Join ${businessName}`}>
        You were invited as {ROLE_LABELS[role]}, using {email}.
      </AuthHeading>
      {accept.error && <Notice tone="error">{accept.error.message}</Notice>}
      {user?.email === email ? (
        <Button className="mt-4 w-full" pending={accept.isPending} onClick={() => accept.mutate()}>
          Join {businessName}
        </Button>
      ) : (
        <Notice>
          {user && <>You are signed in as {user.email}. </>}
          <TextLink href="/login">Sign in</TextLink> or{' '}
          <TextLink href="/register">create an account</TextLink> with {email}, then open the
          invitation link again.
        </Notice>
      )}
    </>
  );
}
