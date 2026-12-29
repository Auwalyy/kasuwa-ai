'use client';

import type { NotificationDto, NotificationsDto } from '@kasuwa/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import Link from 'next/link';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { cn, formatDateTime } from '@/lib/utils';

function pathOf(n: NotificationDto): string | null {
  // A failed automation is solved in the automation, not at the customer.
  if (n.source === 'Failed automation' && n.automationId) return `automations/${n.automationId}`;
  if (n.orderId) return `orders/${n.orderId}`;
  if (n.conversationId) return `inbox/${n.conversationId}`;
  if (n.productId) return `products/${n.productId}`;
  return n.customerId && `customers/${n.customerId}`;
}

/** The latest notifications of the signed-in person. Opening them marks them as read. */
export function Notifications({ businessId }: { businessId: string }) {
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const key = ['notifications', businessId];
  const path = `/businesses/${businessId}/notifications`;
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => api<NotificationsDto>('GET', path),
    refetchInterval: 30_000,
  });
  const read = useMutation({
    mutationFn: () => api('POST', `${path}/read`),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });
  const unread = data?.unread ?? 0;
  const close = () => dialog.current?.close();
  return (
    <>
      <button
        type="button"
        className="hover:bg-canvas flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium"
        onClick={() => dialog.current?.showModal()}
      >
        <Bell className="size-4" aria-hidden />
        Notifications
        {unread > 0 && (
          <span className="bg-brand ml-auto rounded-full px-2 text-xs font-semibold text-white">
            {unread > 99 ? '99+' : unread}
            <span className="sr-only"> unread</span>
          </span>
        )}
      </button>
      <dialog
        ref={dialog}
        aria-label="Notifications"
        className="bg-surface text-ink m-auto max-h-[80dvh] w-[min(32rem,calc(100vw-2rem))] rounded-xl p-6 backdrop:bg-black/40"
        onClose={() => {
          if (unread > 0) read.mutate();
        }}
      >
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold">Notifications</h2>
          <Button size="sm" variant="outline" onClick={close}>
            Close
          </Button>
        </div>
        {data?.items.length === 0 && (
          <p className="text-muted mt-4 text-sm">
            Nothing yet. Automations and problems that need you appear here.
          </p>
        )}
        <ul className="divide-line mt-2 divide-y text-sm">
          {data?.items.map((n) => {
            const target = pathOf(n);
            return (
              <li key={n.id} className="py-3">
                <p className={cn('break-words', !n.read && 'font-semibold')}>
                  {target ? (
                    <Link
                      href={`/dashboard/${businessId}/${target}`}
                      className="hover:underline"
                      onClick={close}
                    >
                      {n.text}
                    </Link>
                  ) : (
                    n.text
                  )}
                </p>
                <p className="text-muted">
                  {n.source}, {formatDateTime(n.createdAt)}
                </p>
              </li>
            );
          })}
        </ul>
      </dialog>
    </>
  );
}
