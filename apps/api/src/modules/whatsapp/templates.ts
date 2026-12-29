import type { MessageDto, WhatsAppTemplateDto } from '@kasuwa/shared-types';
import type { SendTemplateInput } from '@kasuwa/validators';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { BusinessContext, TenantContext } from '../../middleware/request-types.js';
import { AppError } from '../../utils/errors.js';
import { sendReply } from '../conversations/conversation.service.js';
import type { UserDocument } from '../users/user.model.js';
import { WhatsAppConnectionModel } from './connection.model.js';
import { requireWhatsApp } from './connection.service.js';
import { GraphError } from './graph-api.js';
import { explain, reveal } from './whatsapp.js';

const VARIABLE = /\{\{\s*(\w+)\s*\}\}/g;

const templateSchema = z.object({
  name: z.string(),
  language: z.string(),
  status: z.string(),
  category: z.string(),
  components: z.array(
    z.object({
      type: z.string(),
      format: z.string().optional(),
      text: z.string().optional(),
      buttons: z.array(z.object({ type: z.string(), url: z.string().optional() })).optional(),
    }),
  ),
});
type Template = z.infer<typeof templateSchema>;

/** Only what can be filled in completely here: variables in the text, and nothing else. */
function isSupported({ components }: Template) {
  return components.every(({ type, format, text, buttons }) => {
    if (type === 'BODY') return Boolean(text);
    if (type === 'HEADER') return format === 'TEXT' && !text?.includes('{{');
    if (type === 'FOOTER') return true;
    return (
      type === 'BUTTONS' &&
      buttons?.every(
        (b) =>
          ['QUICK_REPLY', 'PHONE_NUMBER'].includes(b.type) ||
          (b.type === 'URL' && !b.url?.includes('{{')),
      ) === true
    );
  });
}

/**
 * Approved templates for service messages. Marketing templates are left out, because they need a
 * recorded consent of the customer, which does not exist yet.
 */
export async function listTemplates(
  ctx: AppContext,
  { businessId }: BusinessContext,
): Promise<WhatsAppTemplateDto[]> {
  const whatsapp = requireWhatsApp(ctx);
  const connection = await WhatsAppConnectionModel.findOne({ businessId }).lean();
  if (!connection) throw new AppError(409, 'CHANNEL_UNAVAILABLE', 'WhatsApp is not connected');
  let answer: unknown;
  try {
    answer = await whatsapp.graph.call('GET', `${connection.wabaId}/message_templates`, {
      token: reveal(whatsapp, connection, 'accessToken'),
      query: { fields: 'name,language,status,category,components', limit: '200' },
    });
  } catch (err) {
    if (!(err instanceof GraphError)) throw err;
    throw new AppError(
      503,
      'CHANNEL_UNAVAILABLE',
      err.isAccess ? explain(err.code) : 'WhatsApp could not list the templates. Try again.',
    );
  }
  const rows = z.object({ data: z.array(z.unknown()) }).parse(answer).data;
  return rows.flatMap((row) => {
    const { data: t } = templateSchema.safeParse(row);
    if (t?.status !== 'APPROVED' || t.category !== 'UTILITY' || !isSupported(t)) return [];
    const text = t.components.find((c) => c.type === 'BODY')?.text;
    if (!text) return [];
    const variables = [...new Set([...text.matchAll(VARIABLE)].map(([, name = '']) => name))];
    return [{ name: t.name, language: t.language, text, variables }];
  });
}

/** Fills in an approved template, or refuses if anything is missing. */
export async function buildTemplate(
  ctx: AppContext,
  tenant: BusinessContext,
  { name, language, values }: Pick<SendTemplateInput, 'name' | 'language' | 'values'>,
) {
  const template = (await listTemplates(ctx, tenant)).find(
    (t) => t.name === name && t.language === language,
  );
  if (!template) throw new AppError(409, 'INVALID_STATE', 'This template is not approved any more');
  const { variables } = template;
  const missing = variables.filter((v) => !values[v]);
  if (missing.length > 0) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Fill in every field of the template',
      missing.map((v) => ({ path: `values.${v}`, message: 'Required' })),
    );
  }
  // Numbered variables go in their order, named ones with their name.
  const isNumbered = variables.every((v) => /^\d+$/.test(v));
  const ordered = isNumbered ? variables.toSorted((a, b) => Number(a) - Number(b)) : variables;
  return {
    text: template.text.replace(VARIABLE, (_match, v: string) => values[v] ?? ''),
    template: {
      name,
      language,
      parameters: ordered.map((v) => ({ name: isNumbered ? null : v, text: values[v] ?? '' })),
    },
  };
}

/** Sends an approved template, which is allowed after the reply window has closed too. */
export async function sendTemplate(
  ctx: AppContext,
  tenant: TenantContext,
  actor: UserDocument,
  conversationId: string,
  { idempotencyKey, ...choice }: SendTemplateInput,
): Promise<MessageDto> {
  const content = await buildTemplate(ctx, tenant, choice);
  return sendReply(ctx, tenant, actor, conversationId, { idempotencyKey, ...content });
}
