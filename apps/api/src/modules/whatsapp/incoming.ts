import type { Types } from 'mongoose';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { updateContact } from '../conversations/contact.js';
import type { MessageMedia } from '../conversations/conversation.model.js';
import { recordStatus } from '../conversations/delivery-status.js';
import { receiveMessage } from '../conversations/receive-message.js';
import type { WhatsAppConnection } from './connection.model.js';
import { explain } from './whatsapp.js';

const text = z.string().max(100_000);
const file = z.object({
  id: text,
  mime_type: text.optional(),
  caption: text.optional(),
  filename: text.optional(),
});
const seconds = z.string().regex(/^\d{1,12}$/);

const messageSchema = z.object({
  id: z.string().min(1).max(500),
  timestamp: seconds,
  type: z.string(),
  /** Missing when the person hides their number. */
  from: z.string().optional(),
  from_user_id: z.string().max(200).optional(),
  text: z.object({ body: text }).optional(),
  image: file.optional(),
  document: file.optional(),
  audio: file.optional(),
  video: file.optional(),
  sticker: file.optional(),
  button: z.object({ text }).optional(),
  interactive: z
    .object({
      button_reply: z.object({ title: text }).optional(),
      list_reply: z.object({ title: text }).optional(),
    })
    .optional(),
  location: z
    .object({
      latitude: z.number(),
      longitude: z.number(),
      name: text.optional(),
      address: text.optional(),
    })
    .optional(),
  system: z
    .object({
      type: z.string().optional(),
      wa_id: z.string().optional(),
      user_id: z.string().optional(),
      previous_user_id: z.string().optional(),
    })
    .optional(),
});
type Message = z.infer<typeof messageSchema>;

const statusSchema = z.object({
  id: z.string().min(1).max(500),
  status: z.string(),
  errors: z.array(z.object({ code: z.number() })).optional(),
});
const contactSchema = z.object({
  wa_id: z.string().optional(),
  user_id: z.string().optional(),
  profile: z.object({ name: z.string().optional() }).optional(),
});
/** Single messages are checked later, so that one unknown shape does not stop the others. */
const webhookSchema = z.object({
  entry: z.array(
    z.object({
      id: z.string(),
      changes: z.array(z.object({ field: z.string(), value: z.record(z.string(), z.unknown()) })),
    }),
  ),
});
const valueSchema = z.object({
  metadata: z.object({ phone_number_id: z.string() }),
  contacts: z.array(z.unknown()).optional(),
  messages: z.array(z.unknown()).optional(),
  statuses: z.array(z.unknown()).optional(),
});

const phoneOf = (waId: string | undefined) =>
  waId && /^\+?\d{7,15}$/.test(waId) ? `+${waId.replace('+', '')}` : null;

const FILES = {
  image: 'Image',
  document: 'Document',
  audio: 'Voice message',
  video: 'Video',
  sticker: 'Sticker',
} as const;

/** Text in square brackets describes what a text cannot show. Agents know this. */
function contentOf(message: Message): { text: string; media: MessageMedia | null } | null {
  const plain =
    message.text?.body ??
    message.button?.text ??
    message.interactive?.button_reply?.title ??
    message.interactive?.list_reply?.title;
  if (plain?.trim()) return { text: plain, media: null };
  for (const kind of Object.keys(FILES) as (keyof typeof FILES)[]) {
    const sent = message[kind];
    if (!sent) continue;
    const filename = sent.filename?.slice(0, 200) ?? null;
    const label = `[${FILES[kind]}${filename ? `: ${filename}` : ''}]`;
    return {
      text: sent.caption ? `${label} ${sent.caption}` : label,
      media: { kind, externalId: sent.id, mimeType: sent.mime_type ?? null, filename },
    };
  }
  if (message.location) {
    const { name, address, latitude, longitude } = message.location;
    const place = [name, address, `${latitude}, ${longitude}`].filter(Boolean).join(', ');
    return { text: `[Location] ${place}`, media: null };
  }
  // A reaction such as a thumbs-up needs no answer.
  if (message.type === 'reaction') return null;
  return { text: '[A message that cannot be shown here]', media: null };
}

async function handleSystem(ctx: AppContext, businessId: Types.ObjectId, message: Message) {
  const { user_id: id, previous_user_id: previousId, wa_id: waId } = message.system ?? {};
  const previous = previousId ?? message.from_user_id;
  if (id && previous && id !== previous) {
    await updateContact(ctx, businessId, 'whatsapp', previous, { id, phone: phoneOf(waId) });
  }
}

/** Handles a request whose signature was checked. Repeating it changes nothing. */
export async function handleWebhook(
  ctx: AppContext,
  { businessId, wabaId, phoneNumberId }: WhatsAppConnection,
  body: unknown,
): Promise<void> {
  const webhook = webhookSchema.safeParse(body);
  let skipped = webhook.success ? 0 : 1;
  for (const entry of webhook.data?.entry ?? []) {
    for (const { field, value } of entry.changes) {
      const parsed =
        field === 'messages' && entry.id === wabaId ? valueSchema.safeParse(value) : null;
      // An account can have other numbers, which are not connected here.
      if (!parsed?.success || parsed.data.metadata.phone_number_id !== phoneNumberId) {
        skipped++;
        continue;
      }
      const contacts = (parsed.data.contacts ?? []).flatMap(
        (c) => contactSchema.safeParse(c).data ?? [],
      );
      for (const raw of parsed.data.messages ?? []) {
        const { data: message } = messageSchema.safeParse(raw);
        if (message?.type === 'system') {
          await handleSystem(ctx, businessId, message);
          continue;
        }
        const id = message?.from_user_id ?? message?.from;
        const content = message && contentOf(message);
        if (!id || !content) {
          skipped++;
          continue;
        }
        const contact = contacts.find((c) => c.user_id === id || c.wa_id === id);
        const phone = phoneOf(message.from ?? contact?.wa_id);
        await receiveMessage(ctx, {
          businessId,
          channel: 'whatsapp',
          externalId: message.id,
          contact: {
            id,
            name: contact?.profile?.name?.trim() || phone || 'WhatsApp customer',
            phone,
          },
          text: content.text.slice(0, 10_000),
          media: content.media,
          sentAt: new Date(Number(message.timestamp) * 1000),
        });
      }
      for (const raw of parsed.data.statuses ?? []) {
        const { data: update } = statusSchema.safeParse(raw);
        const status = (['sent', 'delivered', 'read', 'failed'] as const).find(
          (s) => s === update?.status,
        );
        if (!update || !status) {
          skipped++;
          continue;
        }
        await recordStatus(ctx, {
          businessId,
          channel: 'whatsapp',
          externalId: update.id,
          status,
          error: status === 'failed' ? explain(update.errors?.[0]?.code) : null,
        });
      }
    }
  }
  if (skipped > 0) ctx.logger.info({ skipped }, 'Parts of a WhatsApp webhook were not used');
}
