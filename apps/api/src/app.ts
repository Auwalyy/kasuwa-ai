import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';
import type { AppContext } from './context.js';
import { databaseIsReady } from './database/connection.js';
import { buildOpenApi } from './http/openapi.js';
import { ApiRouter } from './http/route.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { originCheck } from './middleware/origin-check.js';
import { apiLimiter } from './middleware/rate-limit.js';
import { accountRoutes } from './modules/account/account.routes.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { agentRoutes } from './modules/agents/agent.routes.js';
import { automationRoutes } from './modules/automations/automation.routes.js';
import { billingRoutes } from './modules/billing/billing.routes.js';
import { billingWebhooks } from './modules/billing/webhook.routes.js';
import { businessRoutes } from './modules/businesses/business.routes.js';
import { conversationRoutes } from './modules/conversations/conversation.routes.js';
import { customerRoutes } from './modules/customers/customer.routes.js';
import { invitationRoutes } from './modules/invitations/invitation.routes.js';
import { knowledgeRoutes } from './modules/knowledge/knowledge.routes.js';
import { membershipRoutes } from './modules/memberships/membership.routes.js';
import { notificationRoutes } from './modules/notifications/notification.routes.js';
import { orderRoutes } from './modules/orders/order.routes.js';
import { followUpRoutes } from './modules/follow-ups/follow-up.routes.js';
import { paymentRoutes } from './modules/payments/payment.routes.js';
import { paymentWebhooks } from './modules/payments/webhook.routes.js';
import { platformRoutes } from './modules/platform/platform.routes.js';
import { privacyRoutes } from './modules/privacy/privacy.routes.js';
import { productRoutes } from './modules/products/product.routes.js';
import { reportRoutes } from './modules/reports/report.routes.js';
import { taskRoutes } from './modules/tasks/task.routes.js';
import { whatsAppWebhooks } from './modules/whatsapp/webhook.routes.js';
import { whatsAppRoutes } from './modules/whatsapp/whatsapp.routes.js';
import { AppError } from './utils/errors.js';

/**
 * Longer than the web app and load balancers keep an idle connection (Google's: 10 minutes).
 * Otherwise a request can arrive on a connection that is being closed, and fail.
 */
export const KEEP_ALIVE_MS = 620_000;

export function createApp(ctx: AppContext): Express {
  const { env, logger } = ctx;
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');

  app.use(
    pinoHttp({
      logger,
      // Always generated here: a client-supplied ID could forge or pollute log correlation.
      genReqId: (_req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url === '/health' || req.url === '/ready' },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      serializers: {
        req: (req: { id: unknown; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          // The token of a payment link lets anyone who has it see and pay the order.
          url: req.url.replace(/(\/pay\/)[\w-]+/, '$1[redacted]'),
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(helmet());

  app.get('/health', (_req, res) => {
    res.json({ success: true, message: 'OK', data: null });
  });
  app.get('/ready', async (_req, res) => {
    if (!(await databaseIsReady())) {
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Database is not reachable');
    }
    res.json({ success: true, message: 'OK', data: null });
  });

  const api = new ApiRouter(ctx);
  authRoutes(api, ctx);
  accountRoutes(api, ctx);
  businessRoutes(api);
  membershipRoutes(api);
  invitationRoutes(api, ctx);
  customerRoutes(api);
  productRoutes(api);
  orderRoutes(api);
  conversationRoutes(api, ctx);
  agentRoutes(api, ctx);
  knowledgeRoutes(api, ctx);
  whatsAppRoutes(api, ctx);
  paymentRoutes(api, ctx);
  followUpRoutes(api, ctx);
  automationRoutes(api);
  taskRoutes(api);
  reportRoutes(api);
  notificationRoutes(api);
  billingRoutes(api, ctx);
  privacyRoutes(api, ctx);
  platformRoutes(api, ctx);
  // The document is public, and the administration is nobody else's concern.
  const openApi = buildOpenApi(api.docs.filter((d) => !d.path.startsWith('/platform/')));

  // Comes first: the signature covers the unparsed body, and the limits for browsers do not fit.
  app.use('/api/v1/webhooks/whatsapp', whatsAppWebhooks(ctx));
  app.use('/api/v1/webhooks/payments', paymentWebhooks(ctx));
  app.use('/api/v1/webhooks/billing', billingWebhooks(ctx));

  // There is deliberately no CORS middleware: the web app calls the API through its own origin.
  app.use(
    '/api/v1',
    apiLimiter(env.API_RATE_LIMIT_PER_MINUTE),
    originCheck(env.WEB_ORIGIN),
    // Runs first for imports only. The general parser then skips the already parsed body.
    express.json({ limit: '1mb', type: (req) => /\/import$/.test(req.url ?? '') }),
    express.json({ limit: '100kb' }),
    cookieParser(),
    (_req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      next();
    },
  );
  app.get('/api/v1/openapi.json', (_req, res) => {
    res.json(openApi);
  });
  app.use('/api/v1', api.router);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
