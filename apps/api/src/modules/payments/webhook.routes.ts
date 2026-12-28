import { objectIdSchema } from '@kasuwa/validators';
import express, { Router } from 'express';
import type { AppContext } from '../../context.js';
import { apiLimiter } from '../../middleware/rate-limit.js';
import { AppError, forbidden, notFound } from '../../utils/errors.js';
import { confirmAttempt } from './confirm.js';
import { PaymentAccountModel, PaymentAttemptModel } from './payment.model.js';
import { openSecret } from './payments.js';
import { PaymentError } from './provider.js';

/** All businesses share the addresses of the providers, so this is far above normal use. */
const REQUESTS_PER_MINUTE = 3_000;

/**
 * Requests from Paystack and Flutterwave. Even a proven request only says which payment to look at:
 * the status and the amount always come from asking the provider.
 */
export function paymentWebhooks(ctx: AppContext): Router {
  const router = Router();
  router.use(apiLimiter(REQUESTS_PER_MINUTE));

  router.post('/:accountId', express.raw({ type: () => true, limit: '1mb' }), async (req, res) => {
    const { payments } = ctx;
    const id = objectIdSchema.safeParse(req.params.accountId);
    // crossTenant: providers name no business. The account does, once the proof below is valid.
    const account =
      id.success &&
      (await PaymentAccountModel.findOne({ _id: id.data }, null, { crossTenant: true }).lean());
    const secretKey = account && payments && openSecret(payments, account, 'secretKey');
    if (!account || !payments || !secretKey) throw notFound();
    const { businessId, provider } = account;
    const api = payments.providers[provider];
    const body: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const isAuthentic = api.isAuthentic({
      headers: req.headers,
      body,
      secretKey,
      webhookSecret: openSecret(payments, account, 'webhookSecret'),
    });
    if (!isAuthentic) throw forbidden('The signature does not match');
    let content: unknown;
    try {
      content = JSON.parse(body.toString('utf8'));
    } catch {
      throw new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
    }
    await PaymentAccountModel.updateOne(
      { businessId, _id: account._id },
      { lastWebhookAt: new Date() },
      // `updatedAt` tells when the key changed.
      { timestamps: false },
    );
    const subject = api.subjectOf(content);
    const attempt =
      subject &&
      (await PaymentAttemptModel.findOne({
        businessId,
        provider,
        reference: subject.reference,
      }).lean());
    // Other events and other sales of the business are not ours to handle.
    if (attempt) {
      try {
        await confirmAttempt(ctx, attempt, subject.id);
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
