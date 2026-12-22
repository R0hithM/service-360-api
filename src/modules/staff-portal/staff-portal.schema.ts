import { z } from 'zod';
import { completeAndCloseServiceRequestSchema } from '../customer-service-requests/customer-service-request.schema';

export const createAllowanceClaimSchema = z
  .object({
    title: z.string().trim().min(2, 'Allowance title is required').max(200),
    category: z.enum(['Fixed', 'Reimbursement', 'Incentive']).default('Reimbursement'),
    amount: z.coerce.number().positive('Amount must be greater than zero').max(1000000),
    monthYear: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must be YYYY-MM')
      .optional(),
    notes: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

export type CreateAllowanceClaimInput = z.infer<typeof createAllowanceClaimSchema>;

export const returnPortalSpareSchema = z
  .object({
    sparePartId: z.string().uuid('Valid sparePartId is required'),
    quantity: z.coerce.number().int().positive('Quantity must be at least 1'),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export type ReturnPortalSpareInput = z.infer<typeof returnPortalSpareSchema>;

export const submitPortalPaymentSchema = z
  .object({
    submittedCash: z.coerce.number().min(0).default(0),
    submittedUpi: z.coerce.number().min(0).default(0),
    upiReference: z.string().trim().max(120).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable(),
  })
  .strict()
  .refine((v) => v.submittedCash > 0 || v.submittedUpi > 0, {
    message: 'Enter a Cash or UPI amount greater than zero',
  });

export type SubmitPortalPaymentInput = z.infer<typeof submitPortalPaymentSchema>;

export const submitServiceFeedbackSchema = z
  .object({
    feedbackType: z.enum(['reschedule_request', 'cancel_request']),
    note: z.string().trim().min(3, 'Please enter a reason or note (min 3 chars)').max(1000),
    requestedDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Requested date must be YYYY-MM-DD')
      .optional()
      .nullable(),
  })
  .strict();

export type SubmitServiceFeedbackInput = z.infer<typeof submitServiceFeedbackSchema>;

export const startPortalServiceSchema = z
  .object({
    productVerified: z.boolean().optional().default(true),
    verificationNotes: z.string().trim().max(500).optional().nullable(),
    scannedSerialCode: z.string().trim().max(120).optional().nullable(),
    barcodeVerificationMethod: z
      .enum(['barcode_scan', 'manual_entry'])
      .optional()
      .nullable(),
  })
  .strict();

export type StartPortalServiceInput = z.infer<typeof startPortalServiceSchema>;

export const completePortalServiceSchema = completeAndCloseServiceRequestSchema
  .omit({
    cashHandedOver: true,
    handoverCashAmount: true,
    handoverUpiAmount: true,
    officeVerifiedCash: true,
    shortfallReason: true,
    settlementRemarks: true,
    officeNotes: true,
  })
  .strict();

export type CompletePortalServiceInput = z.infer<typeof completePortalServiceSchema>;

export const portalServiceInvoicePdfSchema = z
  .object({
    templateName: z.string().trim().min(1).max(64).optional().default('service-classic'),
    templateVersion: z.string().trim().min(1).max(32).optional().default('1.0.0'),
    filename: z.string().trim().min(1).max(160).optional(),
    html: z.string().min(1).max(10_000_000),
  })
  .strict();

export type PortalServiceInvoicePdfInput = z.infer<typeof portalServiceInvoicePdfSchema>;

export const portalServiceInvoiceShareSchema = z
  .object({
    documentNumber: z.string().trim().min(1).max(120).optional(),
    templateName: z.string().trim().min(1).max(64).optional().default('service-classic'),
    templateVersion: z.string().trim().min(1).max(32).optional().default('1.0.0'),
    brandingSnapshot: z.record(z.unknown()),
    documentData: z.record(z.unknown()),
    html: z.string().min(1).max(10_000_000),
    expiresInDays: z.coerce.number().int().min(1).max(90).optional().default(7),
  })
  .strict();

export type PortalServiceInvoiceShareInput = z.infer<typeof portalServiceInvoiceShareSchema>;
