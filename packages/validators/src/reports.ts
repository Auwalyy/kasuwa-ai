import { REPORT_DAYS } from '@kasuwa/shared-types';
import { z } from 'zod';

export const reportQuerySchema = z.object({
  days: z.coerce.number().pipe(z.literal(REPORT_DAYS)).default(30),
});
