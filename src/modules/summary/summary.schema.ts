import { z } from 'zod';

export const summaryTabKeySchema = z.enum([
  'customers',
  'amc',
  'warranty',
  'sales',
  'service',
  'inventory',
  'crm',
]);

export type SummaryTabKey = z.infer<typeof summaryTabKeySchema>;

export const summaryQuerySchema = z
  .object({
    fromDate: z.coerce.number().int().min(0).optional(),
    toDate: z.coerce.number().int().min(0).optional(),
    search: z.string().trim().max(120).optional(),
  })
  .strict()
  .refine(
    ({ fromDate, toDate }) =>
      fromDate === undefined || toDate === undefined || fromDate <= toDate,
    { message: 'fromDate must be less than or equal to toDate' },
  );

export const summaryTabParamsSchema = z
  .object({
    tabKey: summaryTabKeySchema,
  })
  .strict();

export type SummaryQueryParams = z.infer<typeof summaryQuerySchema>;
