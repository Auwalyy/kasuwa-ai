import { objectIdSchema } from '@kasuwa/validators';
import express, { Router, type Request } from 'express';
import { createHmac } from 'node:crypto';
import type { AppContext } from '../../context.js';
import { apiLimiter } from '../../middleware/rate-limit.js';
import { safeEqual } from '../../utils/crypto.js';
import { AppError, forbidden, notFound } from '../../utils/errors.js';
import { WhatsAppConnectionModel } from './connection.model.js';
import { handleWebhook } from './incoming.js';
import { reveal } from './whatsapp.js';

/** All businesses can share the addresses of Meta's servers, so this is far above normal use. */
const REQUESTS_PER_MINUTE = 3_000;
/** Meta's own limit. */
const MAX_BYTES = '3mb';

/**
 * Requests from Meta. They have no session: the verify token and the signature prove the origin.
 * Meta repeats a request for days until it gets status 200, so nothing is lost during an outage.
 */
export function whatsAppWebhooks(ctx: AppContext): Router {
  const router = Router();
  router.use(apiLimiter(REQUESTS_PER_MINUTE));

  async function find(req: Request) {
    const id = objectIdSchema.safeParse(req.params.connectionId);
    // crossTenant: Meta names no business. The connection does, once the proof below is valid.
    const connection =
      id.success &&
      (await WhatsAppConnectionModel.findOne({ _id: id.data }, null, { crossTenant: true }).lean());
    if (!connection || !ctx.whatsapp) throw notFound();
    return { connection, whatsapp: ctx.whatsapp };
  }

  router.get('/:connectionId', async (req, res) => {
    const { connection, whatsapp } = await find(req);
    const query = (name: string) => {
      const value = req.query[`hub.${name}`];
      return typeof value === 'string' ? value : '';
    };
    const isValid =
      query('mode') === 'subscribe' &&
      safeEqual(query('verify_token'), reveal(whatsapp, connection, 'verifyToken')) &&
      /^[\w-]{1,200}$/.test(query('challenge'));
    if (!isValid) throw forbidden('The verify token does not match');
    const { businessId, _id } = connection;
    await WhatsAppConnectionModel.updateOne({ businessId, _id }, { webhookVerifiedAt: new Date() });
    res.type('text/plain').send(query('challenge'));
  });

  router.post(
    '/:connectionId',
    express.raw({ type: () => true, limit: MAX_BYTES }),
    async (req, res) => {
      const { connection, whatsapp } = await find(req);
      const { businessId, _id } = connection;
      const body: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const expected = createHmac('sha256', reveal(whatsapp, connection, 'appSecret'))
        .update(body)
        .digest('hex');
      if (!safeEqual(req.get('x-hub-signature-256') ?? '', `sha256=${expected}`)) {
        // Helps during setup. Afterwards strangers must not be able to cause this message.
        await WhatsAppConnectionModel.updateOne(
          { businessId, _id, lastWebhookAt: null },
          { error: 'A request had a wrong signature. Check the app secret and connect again.' },
        );
        throw forbidden('The signature does not match');
      }
      let content: unknown;
      try {
        content = JSON.parse(body.toString('utf8'));
      } catch {
        throw new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
      }
      await handleWebhook(ctx, connection, content);
      await WhatsAppConnectionModel.updateOne(
        { businessId, _id },
        [
          {
            $set: {
              lastWebhookAt: '$$NOW',
              // Only a valid signature can prove that an earlier wrong one is solved.
              error: { $cond: [{ $eq: ['$lastWebhookAt', null] }, null, '$error'] },
            },
          },
        ],
        { updatePipeline: true },
      );
      res.json({ success: true, message: 'OK', data: null });
    },
  );
  return router;
}
