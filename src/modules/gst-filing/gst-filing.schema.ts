import { z } from 'zod';

export type GstSegment = 'B2B' | 'B2C' | 'MIXED';
export type GstFilingStatus = 'Draft' | 'Filed';

export const gstInvoicesQuerySchema = z
  .object({
    fromDate: z.coerce.number().int().min(0).optional(),
    toDate: z.coerce.number().int().min(0).optional(),
    segment: z.enum(['all', 'B2B', 'B2C']).default('all'),
    dueStatus: z.enum(['all', 'Due', 'Completed']).default('all'),
    filingStatus: z.enum(['all', 'Unfiled', 'Draft', 'Filed']).default('all'),
    search: z.string().trim().max(120).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(500).default(50),
  })
  .strict()
  .refine(
    ({ fromDate, toDate }) =>
      fromDate === undefined || toDate === undefined || fromDate <= toDate,
    { message: 'fromDate must be less than or equal to toDate' },
  );

export const gstBundlesQuerySchema = z
  .object({
    filingStatus: z.enum(['all', 'Draft', 'Filed']).default('all'),
    segment: z.enum(['all', 'B2B', 'B2C', 'MIXED']).default('all'),
    returnPeriod: z
      .string()
      .regex(/^\d{4}-\d{2}$/)
      .optional(),
  })
  .strict();

export const gstBundleIdParamsSchema = z
  .object({
    bundleId: z.string().uuid(),
  })
  .strict();

export const createGstBundleSchema = z
  .object({
    title: z.string().trim().min(2).max(180),
    segment: z.enum(['B2B', 'B2C', 'MIXED']).default('B2C'),
    returnPeriod: z.string().regex(/^\d{4}-\d{2}$/, 'returnPeriod must be YYYY-MM'),
    filingStatus: z.enum(['Draft', 'Filed']).default('Filed'),
    filingDate: z.coerce.number().int().min(0).nullable().optional(),
    arnReference: z.string().trim().max(120).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    salesOrderIds: z.array(z.string().uuid()).min(1, 'Select at least one GST invoice'),
  })
  .strict();

export const updateGstBundleSchema = z
  .object({
    title: z.string().trim().min(2).max(180).optional(),
    returnPeriod: z
      .string()
      .regex(/^\d{4}-\d{2}$/, 'returnPeriod must be YYYY-MM')
      .optional(),
    filingStatus: z.enum(['Draft', 'Filed']).optional(),
    filingDate: z.coerce.number().int().min(0).nullable().optional(),
    arnReference: z.string().trim().max(120).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    addSalesOrderIds: z.array(z.string().uuid()).optional(),
    removeSalesOrderIds: z.array(z.string().uuid()).optional(),
  })
  .strict();

export const gstExportQuerySchema = z
  .object({
    bundleId: z.string().uuid().optional(),
    salesOrderIds: z.string().trim().optional(),
    fromDate: z.coerce.number().int().min(0).optional(),
    toDate: z.coerce.number().int().min(0).optional(),
    segment: z.enum(['all', 'B2B', 'B2C']).default('all'),
    dueStatus: z.enum(['all', 'Due', 'Completed']).default('all'),
    filingStatus: z.enum(['all', 'Unfiled', 'Draft', 'Filed']).default('all'),
    search: z.string().trim().max(120).optional(),
  })
  .strict();

export const updateGstSettingsSchema = z
  .object({
    gstStartDate: z.preprocess(
      (v) => (v === null || v === '' ? null : v),
      z.coerce.number().int().min(0).nullable(),
    ),
  })
  .strict();

export type GstInvoicesQuery = z.infer<typeof gstInvoicesQuerySchema>;
export type GstBundlesQuery = z.infer<typeof gstBundlesQuerySchema>;
export type CreateGstBundleInput = z.infer<typeof createGstBundleSchema>;
export type UpdateGstBundleInput = z.infer<typeof updateGstBundleSchema>;
export type GstExportQuery = z.infer<typeof gstExportQuerySchema>;
