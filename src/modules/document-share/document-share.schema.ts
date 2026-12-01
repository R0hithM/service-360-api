import { z } from 'zod';

export const documentShareSchemas = {
  create: z.object({
    documentType: z.enum(['sales_invoice', 'purchase_invoice', 'quotation']),
    documentId: z.string().trim().min(1).max(120),
    documentNumber: z.string().trim().min(1).max(120).optional(),
    templateName: z.string().trim().min(1).max(64),
    templateVersion: z.string().trim().min(1).max(32).optional().default('1.0.0'),
    brandingSnapshot: z.record(z.unknown()),
    documentData: z.record(z.unknown()),
    html: z.string().min(1).max(10_000_000),
    expiresInDays: z.coerce.number().int().min(1).max(90).optional().default(7),
  }),
};

export type CreateDocumentShareInput = z.infer<typeof documentShareSchemas.create>;
