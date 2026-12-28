import {
  conversationNoteSchema,
  conversationQuerySchema,
  pageQuerySchema,
  sendMessageSchema,
  simulatedMessageSchema,
  updateConversationSchema,
} from '@kasuwa/validators';
import { randomUUID } from 'node:crypto';
import type { AppContext } from '../../context.js';
import type { ApiRouter } from '../../http/route.js';
import { createTicket } from '../../services/realtime.js';
import { AppError } from '../../utils/errors.js';
import { normalizePhone } from '../../utils/phone.js';
import * as conversations from './conversation.service.js';
import { receiveMessage } from './receive-message.js';

export function conversationRoutes(api: ApiRouter, ctx: AppContext) {
  const base = '/businesses/:businessId/conversations' as const;
  const one = `${base}/:conversationId` as const;

  api.tenant(
    'get',
    base,
    'conversations:read',
    { summary: 'Filter conversations, latest message first', query: conversationQuerySchema },
    ({ auth, tenant, query }) => conversations.listConversations(tenant, auth.user, query),
  );
  api.tenant(
    'get',
    one,
    'conversations:read',
    { summary: 'Get a conversation' },
    ({ tenant, id }) => conversations.getConversation(tenant, id('conversationId')),
  );
  api.tenant(
    'patch',
    one,
    'conversations:write',
    { summary: 'Assign, resolve, prioritise or tag', body: updateConversationSchema },
    ({ auth, tenant, id, body }) =>
      conversations.updateConversation(ctx, tenant, auth.user, id('conversationId'), body),
  );
  api.tenant(
    'post',
    `${one}/read`,
    'conversations:write',
    { summary: 'Mark as read for the whole team' },
    ({ tenant, id }) => conversations.markRead(ctx, tenant, id('conversationId')),
  );
  api.tenant(
    'get',
    `${one}/messages`,
    'conversations:read',
    { summary: 'List messages, notes and events, newest first', query: pageQuerySchema },
    ({ tenant, id, query }) => conversations.listMessages(tenant, id('conversationId'), query),
  );
  api.tenant(
    'post',
    `${one}/messages`,
    'conversations:write',
    {
      summary: 'Reply to the customer. Safe to retry with the same idempotencyKey.',
      body: sendMessageSchema,
      status: 201,
    },
    ({ auth, tenant, id, body }) =>
      conversations.sendReply(ctx, tenant, auth.user, id('conversationId'), body),
  );
  api.tenant(
    'post',
    `${one}/messages/:messageId/retry`,
    'conversations:write',
    { summary: 'Send a failed message again' },
    ({ tenant, id }) =>
      conversations.retryMessage(ctx, tenant, id('conversationId'), id('messageId')),
  );
  api.tenant(
    'post',
    `${one}/notes`,
    'conversations:write',
    { summary: 'Add a note that only the team can see', body: conversationNoteSchema, status: 201 },
    ({ auth, tenant, id, body }) =>
      conversations.addNote(ctx, tenant, auth.user, id('conversationId'), body.text),
  );
  api.tenant(
    'post',
    '/businesses/:businessId/realtime-ticket',
    'conversations:read',
    { summary: 'Get a ticket, valid for one minute, to open the live connection' },
    async ({ tenant }) => ({ ticket: createTicket(ctx.env, tenant.businessId) }),
  );

  // Does not exist in production, where createChannels leaves the simulator out as well.
  if (ctx.env.NODE_ENV !== 'production') {
    api.tenant(
      'post',
      '/businesses/:businessId/simulated-messages',
      'conversations:write',
      { summary: 'Development only: pretend that a customer wrote', body: simulatedMessageSchema },
      ({ tenant, body }) => {
        const phone = normalizePhone(body.phone, tenant.country);
        if (!phone) throw new AppError(400, 'VALIDATION_ERROR', 'Enter a valid phone number');
        return receiveMessage(ctx, {
          businessId: tenant.businessId,
          channel: 'simulator',
          externalId: randomUUID(),
          contact: { id: phone, name: body.name, phone },
          text: body.text,
        });
      },
    );
  }
}
