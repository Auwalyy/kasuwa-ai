import type { Types } from 'mongoose';
import type { Logger } from 'pino';
import {
  ChannelError,
  WINDOW_CLOSED,
  type ChannelAdapter,
  type OutgoingMessage,
} from '../../channels/channel.js';
import type { Env } from '../../config/env.js';
import { SecretBox } from '../../utils/secret-box.js';
import { WhatsAppConnectionModel, type WhatsAppConnection } from './connection.model.js';
import { GraphApi, GraphError } from './graph-api.js';

export type Secret = 'accessToken' | 'appSecret' | 'verifyToken';

/** What WhatsApp needs on this server. Null without an encryption key. */
export interface WhatsApp {
  graph: GraphApi;
  secrets: SecretBox;
}
export const createWhatsApp = (env: Env): WhatsApp | null =>
  env.ENCRYPTION_KEY ? { graph: new GraphApi(), secrets: new SecretBox(env.ENCRYPTION_KEY) } : null;

const context = (businessId: Types.ObjectId, field: Secret) =>
  `whatsapp:${businessId.toString()}:${field}`;
export const seal = (
  { secrets }: WhatsApp,
  businessId: Types.ObjectId,
  field: Secret,
  value: string,
) => secrets.seal(value, context(businessId, field));
export const reveal = ({ secrets }: WhatsApp, connection: WhatsAppConnection, field: Secret) =>
  secrets.open(connection[field], context(connection.businessId, field));

export const ACCESS_ERROR =
  'Meta no longer accepts the access token. Connect WhatsApp again with a new one.';

/** Explains Meta's error codes to the team. */
export function explain(code: number | null | undefined): string {
  switch (code) {
    case undefined:
      return 'WhatsApp could not deliver the message';
    case 0:
    case 10:
    case 190:
    case 200:
      return ACCESS_ERROR;
    case 131047:
      return WINDOW_CLOSED;
    case 131026:
      return 'WhatsApp cannot deliver to this person. They may not use WhatsApp any more.';
    case 130403:
      return 'This customer has blocked your number.';
    case 131049:
    case 131050:
      return 'WhatsApp did not deliver this message, because the customer gets or wants fewer of them.';
    case 131031:
    case 368:
      return 'Meta has restricted this WhatsApp account. See WhatsApp Manager.';
    case 131048:
      return 'Meta limits this number, because customers blocked or reported it.';
    case 133010:
      return 'This number is not registered yet. Register it under Integrations.';
    default:
      return code === null
        ? 'WhatsApp did not answer. The customer may or may not have received it.'
        : `WhatsApp did not accept the message (error ${code})`;
  }
}

/** Meta's ID for a person, such as `NG.1349...`. Phone numbers have no letters. */
const isUserId = (contactId: string) => /^[A-Z]{2}\./.test(contactId);

export class WhatsAppAdapter implements ChannelAdapter {
  constructor(
    private readonly whatsapp: WhatsApp,
    private readonly logger: Logger,
  ) {}

  async isConnected(businessId: Types.ObjectId): Promise<boolean> {
    return (await WhatsAppConnectionModel.exists({ businessId })) !== null;
  }

  async send({ businessId, to, text, template, signal }: OutgoingMessage) {
    const connection = await WhatsAppConnectionModel.findOne({ businessId }).lean();
    if (!connection) throw new ChannelError('WhatsApp is not connected');
    const content = template
      ? {
          type: 'template',
          template: {
            name: template.name,
            language: { code: template.language },
            ...(template.parameters.length > 0 && {
              components: [
                {
                  type: 'body',
                  parameters: template.parameters.map((p) => ({
                    type: 'text',
                    ...(p.name && { parameter_name: p.name }),
                    text: p.text,
                  })),
                },
              ],
            }),
          },
        }
      : { type: 'text', text: { body: text, preview_url: false } };
    try {
      const answer = (await this.whatsapp.graph.call(
        'POST',
        `${connection.phoneNumberId}/messages`,
        {
          token: reveal(this.whatsapp, connection, 'accessToken'),
          body: {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            ...(isUserId(to) ? { recipient: to } : { to }),
            ...content,
          },
          signal,
        },
      )) as { messages?: { id?: unknown }[] } | null;
      const externalId = answer?.messages?.[0]?.id;
      if (typeof externalId !== 'string') throw new GraphError(null, 'no message ID');
      return { externalId };
    } catch (err) {
      if (!(err instanceof GraphError)) throw err;
      this.logger.warn({ code: err.code }, 'WhatsApp refused a message');
      if (err.isAccess) {
        await WhatsAppConnectionModel.updateOne(
          { businessId, _id: connection._id },
          { error: ACCESS_ERROR },
        );
      }
      throw new ChannelError(explain(err.code));
    }
  }
}
