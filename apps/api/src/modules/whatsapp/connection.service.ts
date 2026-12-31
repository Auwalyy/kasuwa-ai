import type { WhatsAppConnectionDto } from '@kasuwa/shared-types';
import type { ConnectWhatsAppInput } from '@kasuwa/validators';
import type { Types } from 'mongoose';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { isDuplicateKeyError, withTransaction } from '../../database/connection.js';
import type { TenantContext } from '../../middleware/request-types.js';
import { generateToken } from '../../utils/crypto.js';
import { AppError, conflict, notFound } from '../../utils/errors.js';
import { recordAudit, type AuditAction } from '../audit/audit.service.js';
import type { UserDocument } from '../users/user.model.js';
import { WhatsAppConnectionModel, type WhatsAppConnection } from './connection.model.js';
import { GraphError } from './graph-api.js';
import { explain, reveal, seal, type WhatsApp } from './whatsapp.js';

const numberSchema = z.object({
  id: z.string(),
  display_phone_number: z.string(),
  verified_name: z.string().nullish(),
  quality_rating: z.string().nullish(),
  status: z.string().nullish(),
});
const numbersSchema = z.object({ data: z.array(z.object({ id: z.string() })) });

export function requireWhatsApp({ whatsapp }: AppContext): WhatsApp {
  if (!whatsapp) {
    throw new AppError(503, 'CHANNEL_UNAVAILABLE', 'WhatsApp is not set up on this server');
  }
  return whatsapp;
}

const toDto = (
  { env }: AppContext,
  whatsapp: WhatsApp,
  c: WhatsAppConnection,
): WhatsAppConnectionDto => ({
  // Never "connected" before Meta has confirmed the webhook with the real app.
  status: c.error ? 'error' : c.webhookVerifiedAt ? 'connected' : 'waiting_for_webhook',
  error: c.error ?? null,
  displayPhoneNumber: c.displayPhoneNumber,
  verifiedName: c.verifiedName ?? null,
  qualityRating: c.qualityRating ?? null,
  numberStatus: c.numberStatus ?? null,
  wabaId: c.wabaId,
  phoneNumberId: c.phoneNumberId,
  webhookUrl: `${env.WEB_ORIGIN}/api/v1/webhooks/whatsapp/${c._id.toString()}`,
  verifyToken: reveal(whatsapp, c, 'verifyToken'),
  lastWebhookAt: c.lastWebhookAt?.toISOString() ?? null,
});

/** Turns a refusal by Meta into a message for the person who is connecting. */
const refused = (err: unknown, fallback: string) =>
  err instanceof GraphError
    ? new AppError(
        400,
        'VALIDATION_ERROR',
        err.isAccess
          ? 'Meta did not accept this token for these IDs. Check the token, its permissions and both IDs.'
          : err.code === null
            ? 'Meta could not be reached. Try again.'
            : `${fallback} (Meta error ${err.code})`,
      )
    : err;

async function fetchNumber(
  { graph }: WhatsApp,
  { phoneNumberId, wabaId }: { phoneNumberId: string; wabaId: string },
  token: string,
) {
  const query = { fields: 'id,display_phone_number,verified_name,quality_rating,status' };
  const number = numberSchema.parse(await graph.call('GET', phoneNumberId, { token, query }));
  const { data } = numbersSchema.parse(
    await graph.call('GET', `${wabaId}/phone_numbers`, {
      token,
      query: { fields: 'id', limit: '100' },
    }),
  );
  if (!data.some((n) => n.id === phoneNumberId)) {
    const message = 'This phone number does not belong to this WhatsApp Business Account';
    throw new AppError(400, 'VALIDATION_ERROR', message, [{ path: 'phoneNumberId', message }]);
  }
  return {
    displayPhoneNumber: number.display_phone_number,
    verifiedName: number.verified_name ?? null,
    qualityRating: number.quality_rating ?? null,
    numberStatus: number.status ?? null,
  };
}

async function change(
  tenant: TenantContext,
  actor: UserDocument,
  action: AuditAction,
  update: (
    session: Parameters<typeof recordAudit>[0],
  ) => Promise<WhatsAppConnection | null | undefined>,
): Promise<WhatsAppConnection> {
  return withTransaction(async (session) => {
    const connection = await update(session);
    if (!connection) throw notFound('Connection');
    await recordAudit(session, {
      businessId: tenant.businessId,
      actor,
      action,
      targetType: 'whatsapp_connection',
      targetId: connection._id,
      metadata: { phoneNumber: connection.displayPhoneNumber },
    });
    return connection;
  });
}

const find = ({ businessId }: TenantContext) =>
  WhatsAppConnectionModel.findOne({ businessId }).lean();

export async function getConnection(
  ctx: AppContext,
  tenant: TenantContext,
): Promise<WhatsAppConnectionDto | null> {
  const connection = await find(tenant);
  return connection && toDto(ctx, requireWhatsApp(ctx), connection);
}

/** Checks the credentials with Meta and stores them. Connecting again replaces them. */
export async function connect(
  ctx: AppContext,
  tenant: TenantContext,
  actor: UserDocument,
  { accessToken, appSecret, phoneNumberId, wabaId }: ConnectWhatsAppInput,
): Promise<WhatsAppConnectionDto> {
  const whatsapp = requireWhatsApp(ctx);
  const { businessId } = tenant;
  let number;
  try {
    number = await fetchNumber(whatsapp, { phoneNumberId, wabaId }, accessToken);
    // Without this, Meta does not send messages of the account to the app.
    await whatsapp.graph.call('POST', `${wabaId}/subscribed_apps`, { token: accessToken });
  } catch (err) {
    throw refused(err, 'Meta refused the connection');
  }
  const before = await find(tenant);
  // Another app has another webhook, which Meta has to confirm first.
  const sameApp = before && reveal(whatsapp, before, 'appSecret') === appSecret;
  try {
    const connection = await change(tenant, actor, 'whatsapp.connected', (session) =>
      WhatsAppConnectionModel.findOneAndUpdate(
        { businessId },
        {
          $set: {
            ...number,
            wabaId,
            phoneNumberId,
            accessToken: seal(whatsapp, businessId, 'accessToken', accessToken),
            appSecret: seal(whatsapp, businessId, 'appSecret', appSecret),
            error: null,
            ...(!sameApp && { webhookVerifiedAt: null, lastWebhookAt: null }),
          },
          $setOnInsert: {
            verifyToken: seal(whatsapp, businessId, 'verifyToken', generateToken()),
          },
        },
        { session, upsert: true, returnDocument: 'after' },
      ).lean(),
    );
    return toDto(ctx, whatsapp, connection);
  } catch (err) {
    throw isDuplicateKeyError(err)
      ? conflict('This number is already connected to a business on KASUWA AI')
      : err;
  }
}

/** Asks Meta for the current state of the number. */
export async function check(
  ctx: AppContext,
  tenant: TenantContext,
): Promise<WhatsAppConnectionDto> {
  const whatsapp = requireWhatsApp(ctx);
  const connection = await find(tenant);
  if (!connection) throw notFound('Connection');
  let result: object;
  try {
    const token = reveal(whatsapp, connection, 'accessToken');
    result = { ...(await fetchNumber(whatsapp, connection, token)), error: null };
  } catch (err) {
    if (!(err instanceof GraphError)) throw err;
    // An outage says nothing about the connection.
    if (!err.isAccess) throw refused(err, 'Meta refused the request');
    result = { error: explain(err.code) };
  }
  const updated = await WhatsAppConnectionModel.findOneAndUpdate(
    { businessId: tenant.businessId, _id: connection._id },
    result,
    { returnDocument: 'after' },
  ).lean();
  if (!updated) throw notFound('Connection');
  return toDto(ctx, whatsapp, updated);
}

/** Registers the number for the Cloud API. Meta allows only a few attempts. */
export async function register(
  ctx: AppContext,
  tenant: TenantContext,
  actor: UserDocument,
  pin: string,
): Promise<WhatsAppConnectionDto> {
  const whatsapp = requireWhatsApp(ctx);
  const connection = await find(tenant);
  if (!connection) throw notFound('Connection');
  try {
    await whatsapp.graph.call('POST', `${connection.phoneNumberId}/register`, {
      token: reveal(whatsapp, connection, 'accessToken'),
      body: { messaging_product: 'whatsapp', pin },
    });
  } catch (err) {
    throw refused(err, 'Meta did not register the number. Check the PIN');
  }
  await change(tenant, actor, 'whatsapp.registered', async () => connection);
  return check(ctx, tenant);
}

export async function disconnect(
  ctx: AppContext,
  tenant: TenantContext,
  actor: UserDocument,
): Promise<void> {
  const whatsapp = requireWhatsApp(ctx);
  const connection = await change(tenant, actor, 'whatsapp.disconnected', (session) =>
    WhatsAppConnectionModel.findOneAndDelete({ businessId: tenant.businessId }, { session }).lean(),
  );
  // The credentials are gone already, so nothing arrives any more, whatever Meta answers.
  ctx.background.run('unsubscribe from WhatsApp', () =>
    whatsapp.graph.call('DELETE', `${connection.wabaId}/subscribed_apps`, {
      token: reveal(whatsapp, connection, 'accessToken'),
    }),
  );
}

/** For a business that is deleted. It must not fail because Meta cannot be reached. */
export async function unsubscribe(ctx: AppContext, businessId: Types.ObjectId): Promise<void> {
  const connection = await WhatsAppConnectionModel.findOneAndDelete({ businessId }).lean();
  const { whatsapp } = ctx;
  if (!connection || !whatsapp) return;
  ctx.background.run('unsubscribe from WhatsApp', () =>
    whatsapp.graph.call('DELETE', `${connection.wabaId}/subscribed_apps`, {
      token: reveal(whatsapp, connection, 'accessToken'),
    }),
  );
}
