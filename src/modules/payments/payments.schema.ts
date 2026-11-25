import { z } from 'zod';

export const PaymentAllocationItemSchema = z.object({
  invoiceId: z.string().uuid('Invalid invoice ID format'),
  amount: z.number().positive('Allocated amount must be positive'),
  notes: z.string().optional().nullable(),
});

export const CollectPaymentSchema = z.object({
  customerId: z.string().min(1, 'Customer ID is required'),
  paymentDate: z.union([z.number(), z.string()]).optional(),
  paymentMode: z.enum(['Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Card', 'Online']).default('Cash'),
  transactionReference: z.string().optional().nullable(),
  totalAmount: z.number().positive('Total amount must be greater than 0'),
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

export type CollectPaymentInput = z.infer<typeof CollectPaymentSchema>;
export type PaymentAllocationItemInput = z.infer<typeof PaymentAllocationItemSchema>;
