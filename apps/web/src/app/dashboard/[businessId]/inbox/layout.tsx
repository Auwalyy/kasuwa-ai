'use client';

import { useParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { useBusiness } from '@/components/dashboard/business-context';
import { ConversationList } from '@/components/inbox/conversation-list';
import { PageHeader } from '@/components/ui/list';
import { useLiveInbox } from '@/hooks/use-live-inbox';
import { cn } from '@/lib/utils';

/** Side by side on large screens. Small screens show the list or the conversation. */
export default function InboxLayout({ children }: { children: ReactNode }) {
  const { business } = useBusiness();
  const selected = Boolean(useParams<{ conversationId?: string }>().conversationId);
  useLiveInbox(business.id);
  return (
    <div className="space-y-6">
      <div className={cn(selected && 'hidden xl:block')}>
        <PageHeader title="Inbox" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[18rem_1fr]">
        <div className={cn('min-w-0', selected && 'hidden xl:block')}>
          <ConversationList />
        </div>
        <div className={cn('min-w-0', !selected && 'hidden xl:block')}>{children}</div>
      </div>
    </div>
  );
}
