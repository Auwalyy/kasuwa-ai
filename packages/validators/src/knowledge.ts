import { z } from 'zod';

export const MAX_KNOWLEDGE_FILE_BYTES = 5 * 1024 * 1024;
/** Written texts are sent as JSON. Files may hold more, see the API. */
export const MAX_KNOWLEDGE_TEXT = 20_000;

const title = z.string().trim().min(2, 'Enter at least 2 characters').max(120);
const text = z.string().trim().min(20, 'Enter at least 20 characters').max(MAX_KNOWLEDGE_TEXT);

export const createKnowledgeSchema = z.object({ title, text });
export const updateKnowledgeSchema = z
  .object({ title, text })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update');
export const knowledgeFileQuerySchema = z.object({ filename: z.string().trim().min(1).max(200) });
export const knowledgeSearchSchema = z.object({ query: z.string().trim().min(2).max(500) });

export type CreateKnowledgeInput = z.infer<typeof createKnowledgeSchema>;
export type UpdateKnowledgeInput = z.infer<typeof updateKnowledgeSchema>;
