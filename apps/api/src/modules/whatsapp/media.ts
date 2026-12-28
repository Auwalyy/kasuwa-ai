import type { Response } from 'express';
import type { AppContext } from '../../context.js';
import type { TenantContext } from '../../middleware/request-types.js';
import { AppError, notFound } from '../../utils/errors.js';
import { MessageModel } from '../conversations/conversation.model.js';
import { WhatsAppConnectionModel } from './connection.model.js';
import { requireWhatsApp } from './connection.service.js';
import { GraphError } from './graph-api.js';
import { reveal } from './whatsapp.js';

/** Types that a browser only displays and never runs. Everything else is downloaded. */
const SAFE = /^(image\/(jpeg|png|webp)|audio\/(ogg|mpeg|mp4|aac|amr)|video\/(mp4|3gpp))$/;

/** Passes on a file that a customer sent. It is not stored. */
export async function sendMedia(
  ctx: AppContext,
  { businessId }: TenantContext,
  conversationId: string,
  messageId: string,
  res: Response,
): Promise<void> {
  const whatsapp = requireWhatsApp(ctx);
  const filter = { businessId, conversationId, _id: messageId, channel: 'whatsapp' as const };
  const [message, connection] = await Promise.all([
    MessageModel.findOne(filter).lean(),
    WhatsAppConnectionModel.findOne({ businessId }).lean(),
  ]);
  if (!message?.media || !connection) throw notFound('File');
  const { externalId, mimeType, filename } = message.media;
  let data: Buffer;
  try {
    const token = reveal(whatsapp, connection, 'accessToken');
    data = await whatsapp.graph.media(externalId, connection.phoneNumberId, token);
  } catch (err) {
    if (!(err instanceof GraphError)) throw err;
    throw new AppError(404, 'NOT_FOUND', 'WhatsApp no longer has this file, or it is over 16 MB');
  }
  const type = mimeType?.split(';')[0]?.trim().toLowerCase() ?? '';
  const isSafe = SAFE.test(type);
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.attachment(filename ?? undefined);
  if (isSafe) res.setHeader('Content-Disposition', 'inline');
  res.type(isSafe ? type : 'application/octet-stream').send(data);
}
