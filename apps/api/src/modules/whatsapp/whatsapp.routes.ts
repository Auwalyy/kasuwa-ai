import {
  connectWhatsAppSchema,
  registerWhatsAppSchema,
  sendTemplateSchema,
} from '@kasuwa/validators';
import type { AppContext } from '../../context.js';
import type { ApiRouter } from '../../http/route.js';
import { sharedLimiter } from '../../middleware/rate-limit.js';
import * as connection from './connection.service.js';
import { sendMedia } from './media.js';
import { listTemplates, sendTemplate } from './templates.js';

export function whatsAppRoutes(api: ApiRouter, ctx: AppContext) {
  const base = '/businesses/:businessId/whatsapp' as const;
  const conversation = '/businesses/:businessId/conversations/:conversationId' as const;
  const limiter = sharedLimiter({ name: 'whatsapp-setup', windowMinutes: 15, limit: 30 });

  api.tenant(
    'get',
    base,
    'integrations:manage',
    { summary: 'Get the WhatsApp connection, or null' },
    ({ tenant }) => connection.getConnection(ctx, tenant),
  );
  api.tenant(
    'post',
    base,
    'integrations:manage',
    {
      summary: 'Check credentials with Meta and connect, or replace the credentials',
      body: connectWhatsAppSchema,
      before: [limiter],
    },
    ({ auth, tenant, body }) => connection.connect(ctx, tenant, auth.user, body),
  );
  api.tenant(
    'post',
    `${base}/check`,
    'integrations:manage',
    { summary: 'Ask Meta for the current state', before: [limiter] },
    ({ tenant }) => connection.check(ctx, tenant),
  );
  api.tenant(
    'post',
    `${base}/register`,
    'integrations:manage',
    {
      summary: 'Register the number for the Cloud API',
      body: registerWhatsAppSchema,
      before: [limiter],
    },
    ({ auth, tenant, body }) => connection.register(ctx, tenant, auth.user, body.pin),
  );
  api.tenant(
    'delete',
    base,
    'integrations:manage',
    { summary: 'Disconnect and delete the credentials' },
    ({ auth, tenant }) => connection.disconnect(ctx, tenant, auth.user),
  );
  api.tenant(
    'get',
    `${base}/templates`,
    'conversations:write',
    { summary: 'List approved service templates' },
    ({ tenant }) => listTemplates(ctx, tenant),
  );
  api.tenant(
    'post',
    `${conversation}/template`,
    'conversations:write',
    {
      summary: 'Send an approved template. Safe to retry with the same idempotencyKey.',
      body: sendTemplateSchema,
      status: 201,
    },
    ({ auth, tenant, id, body }) =>
      sendTemplate(ctx, tenant, auth.user, id('conversationId'), body),
  );
  api.tenant(
    'get',
    `${conversation}/messages/:messageId/media`,
    'conversations:read',
    { summary: 'Get a file that a customer sent' },
    ({ res, tenant, id }) => sendMedia(ctx, tenant, id('conversationId'), id('messageId'), res),
  );
}
