'use client';

import type { ConversationChangedEvent } from '@kasuwa/shared-types';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { api } from '@/lib/api';

const REALTIME_URL = process.env.NEXT_PUBLIC_REALTIME_URL ?? 'http://localhost:4000';
/** Covers events that were missed while disconnected or handled by another API instance. */
const POLL_INTERVAL = 30_000;

/** Reloads inbox data when the server reports a change. Events contain no message content. */
export function useLiveInbox(businessId: string) {
  const client = useQueryClient();

  useEffect(() => {
    const reload = (conversationId?: string) =>
      void client.invalidateQueries({
        predicate: ({ queryKey: [name, id, detail] }) => {
          if (typeof name !== 'string' || id !== businessId) return false;
          if (name === 'conversations' || name === 'agent-actions') return true;
          if (name === 'conversation') return !conversationId || detail === conversationId;
          return name.startsWith(`conversations/${conversationId ?? ''}`);
        },
      });

    const socket = io(REALTIME_URL, {
      transports: ['websocket'],
      reconnectionDelayMax: 30_000,
      // Called for every connection attempt, because a ticket is valid for one minute only.
      auth: (send) => {
        api<{ ticket: string }>('POST', `/businesses/${businessId}/realtime-ticket`)
          .then(send)
          .catch(() => send({}));
      },
    });
    let retry: ReturnType<typeof setTimeout> | undefined;
    const reconnectSoon = () => {
      clearTimeout(retry);
      retry = setTimeout(() => socket.connect(), 5_000);
    };
    socket.on('connect', () => reload());
    socket.on('conversation', (event: ConversationChangedEvent) => reload(event.conversationId));
    // Socket.IO does not reconnect by itself after the server refused or ended the connection.
    socket.on('connect_error', () => {
      if (!socket.active) reconnectSoon();
    });
    socket.on('disconnect', (reason) => {
      if (reason === 'io server disconnect') reconnectSoon();
    });

    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, POLL_INTERVAL);
    return () => {
      clearInterval(poll);
      clearTimeout(retry);
      socket.disconnect();
    };
  }, [businessId, client]);
}
