import express, { Router } from 'express';
import type { AppContext } from '../../context.js';
import { apiLimiter } from '../../middleware/rate-limit.js';
import { AppError, forbidden, notFound } from '../../utils/errors.js';
import { PaymentError } from '../payments/provider.js';
import { InvoiceModel } from './billing.model.js';
import { confirmInvoice } from './billing.service.js';

/** Requests from Paystack about payments for plans. They only say which invoice to ask about. */
export function billingWebhooks(ctx: AppContext): Router {
  const router = Router();
  router.use(apiLimiter(600));
  router.post('/', express.raw({ type: () => true, limit: '1mb' }), async (req, res) => {
    const { billing } = ctx;
    if (!billing) throw notFound();
    const { api, secretKey, webhookSecret } = billing;
    const body: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!api.isAuthentic({ headers: req.headers, body, secretKey, webhookSecret })) {
      throw forbidden('The signature does not match');
    }
    let content: unknown;
    try {
      content = JSON.parse(body.toString('utf8'));
    } catch {
      throw new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
    }
    const reference = api.subjectOf(content)?.reference;
    // crossTenant: the provider names no business. The reference is unique and leads to one.
    const invoice =
      reference && (await InvoiceModel.findOne({ reference }, null, { crossTenant: true }).lean());
    if (invoice) {
      try {
        await confirmInvoice(ctx, invoice);
      } catch (err) {
        if (!(err instanceof PaymentError)) throw err;
        // The provider sends the request again later.
        throw new AppError(503, 'SERVICE_UNAVAILABLE', 'The payment could not be checked');
      }
    }
    res.json({ success: true, message: 'OK', data: null });
  });
  return router;
}
