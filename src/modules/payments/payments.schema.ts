import { z } from 'zod';

const twoDecimalNumber = (message: string) =>
  z
    .number()
    .finite(message)
    .positive(message)
    .refine((val) => Math.abs(Math.round(val * 100) - val * 100) < 1e-6, {
      message: 'Amount can have at most 2 decimal places',
    });

export const PaymentAllocationItemSchema = z.object({
  invoiceId: z.string().uuid('Invalid invoice ID format'),
  amount: twoDecimalNumber('Allocated amount must be positive'),
  notes: z.string().optional().nullable(),
});

export const CollectPaymentSchema = z.object({
  customerId: z.string().nullable().optional(),
  paymentDate: z.union([z.number(), z.string()]).optional(),
  paymentMode: z.enum(['Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Card', 'Online']).default('Cash'),
  transactionReference: z.string().optional().nullable(),
  totalAmount: twoDecimalNumber('Total amount must be greater than 0'),
  allowUnallocatedAdvance: z.boolean().default(false),
  allocations: z.array(PaymentAllocationItemSchema).min(1, 'At least one invoice allocation is required'),
  nextPromisedDate: z.union([z.number(), z.string()]).optional().nullable(),
  collectedBy: z.string().optional().nullable(),
  collectedByName: z.string().optional().nullable(),
  cashHandedOver: z.number().optional().nullable(),
  officeVerifiedCash: z.number().optional().nullable(),
  cashShortfall: z.number().optional().nullable(),
  shortfallReason: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

export const ReversePaymentSchema = z.object({
  reason: z.string().trim().min(3, 'Reversal reason must be at least 3 characters').max(500),
});

export const RefundCustomerAdvanceSchema = z.object({
  refundAmount: twoDecimalNumber('Refund amount must be greater than 0'),
  paymentModeId: z.string().uuid().nullable().optional(),
  paymentMode: z.string().trim().min(1, 'Refund payment mode is required').max(100),
  referenceNo: z.string().trim().max(120).nullable().optional(),
  refundDate: z.union([z.number(), z.string()]).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  idempotencyKey: z.string().trim().max(100).nullable().optional(),
});

export type CollectPaymentInput = z.infer<typeof CollectPaymentSchema>;
export type PaymentAllocationItemInput = z.infer<typeof PaymentAllocationItemSchema>;
export type ReversePaymentInput = z.infer<typeof ReversePaymentSchema>;
export type RefundCustomerAdvanceInput = z.infer<typeof RefundCustomerAdvanceSchema>;
