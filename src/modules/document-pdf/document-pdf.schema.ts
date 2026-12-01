import { z } from 'zod';

export const documentPdfSchemas = {
  generate: z.object({
    documentType: z.enum(['sales_invoice', 'purchase_invoice', 'quotation']),
    documentId: z.string().trim().min(1).max(120),
    documentVersion: z.coerce.number().int().min(1).optional().default(1),
    templateName: z.string().trim().min(1).max(64),
    templateVersion: z.string().trim().min(1).max(32).optional().default('1.0.0'),
    filename: z.string().trim().min(1).max(160).optional(),
    html: z.string().min(1).max(10_000_000),
  }),
};

export type GenerateDocumentPdfInput = z.infer<typeof documentPdfSchemas.generate>;
