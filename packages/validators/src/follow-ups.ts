import { z } from 'zod';

export const createFollowUpSchema = z.object({
  note: z.string().trim().min(2, 'Write what it is about').max(500),
  dueAt: z.iso.datetime('Choose a date and time'),
});
export type CreateFollowUpInput = z.infer<typeof createFollowUpSchema>;
