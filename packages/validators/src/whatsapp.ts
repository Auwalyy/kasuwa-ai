import { z } from 'zod';

const metaId = z
  .string()
  .trim()
  .regex(/^\d{5,30}$/, 'Enter the number that Meta shows');

export const connectWhatsAppSchema = z.object({
  wabaId: metaId,
  phoneNumberId: metaId,
  accessToken: z
    .string()
    .trim()
    .regex(/^[\w|.-]{20,2000}$/, 'Paste the whole token'),
  appSecret: z
    .string()
    .trim()
    .regex(/^[a-f\d]{32}$/i, 'The app secret has 32 characters'),
});
export const registerWhatsAppSchema = z.object({
  pin: z.string().regex(/^\d{6}$/, 'Enter 6 digits'),
});
export const sendTemplateSchema = z.object({
  idempotencyKey: z.string().min(16).max(100),
  name: z.string().min(1).max(512),
  language: z.string().min(2).max(20),
  /** By variable. Meta refuses line breaks in them. */
  values: z.record(
    z.string().max(100),
    z
      .string()
      .trim()
      .min(1)
      .max(500)
      .regex(/^[^\n\r\t]*$/, 'Use one line'),
  ),
});

export type ConnectWhatsAppInput = z.infer<typeof connectWhatsAppSchema>;
export type SendTemplateInput = z.infer<typeof sendTemplateSchema>;
