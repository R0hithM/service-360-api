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

export type OrgTransactionDirection = 'Credit' | 'Debit';

export type OrgTransactionCategory =
  | 'Sale Payment'
  | 'Product Sale'
  | 'Due Collection'
  | 'Due Cleared'
  | 'Advance Payment'
  | 'Service Payment'
  | 'AMC Subscription'
  | 'Credit Note Advance'
  | 'Supplier Purchase'
  | 'Operating Expense'
  | 'Customer Refund'
  | 'Sales Return Refund'
  | 'Referral Payout';

export type OrgTransactionSourceModule =
  | 'payment_transaction'
  | 'invoice_payment'
  | 'sales_order_payment'
  | 'purchase_order_payment'
  | 'expense'
  | 'customer_refund'
  | 'credit_note'
  | 'sales_return'
  | 'referral_commission';

export type NormalizedPaymentChannel = 'Cash' | 'UPI' | 'Card' | 'Bank Transfer' | 'Cheque' | 'Other';

export interface ServiceAgentHandoverDto {
  technicianId: string | null;
  technicianName: string;
  collectedAmount: number;
  submittedAmount: number;
  remainingAmount: number;
  shortfallReason: string | null;
  settlementNotes: string | null;
}

export interface StaffCashHoldingSummaryDto {
  staffId: string | null;
  staffName: string;
  collectedAmount: number;
  submittedAmount: number;
  remainingAmount: number;
  serviceCount: number;
}

export interface OrgUnifiedTransactionDto {
  id: string;
  code: string;
  direction: OrgTransactionDirection;
  category: OrgTransactionCategory;
  moduleGroup: 'sales' | 'product' | 'service' | 'due' | 'expense' | 'purchase' | 'refund' | 'advance' | 'referral';
  sourceModule: OrgTransactionSourceModule;
  partyType: 'Customer' | 'Supplier' | 'Staff' | 'Expense' | 'Referral';
  partyId: string | null;
  partyName: string;
  partyPhone: string | null;
  customerSegment?: 'B2B' | 'B2C' | null;
  documentType: 'invoice' | 'purchase_order' | 'expense' | 'credit_note' | 'refund' | 'sales_return' | 'receipt' | 'referral_payout';
  documentId: string | null;
  documentNumber: string;
  receiptNumber: string | null;
  paymentMode: string;
  channel: NormalizedPaymentChannel;
  referenceNo: string | null;
  amount: number;
  transactionDate: number;
  dateKey: string;
  status: 'Completed' | 'Reversed' | 'Cancelled' | 'Pending';
  isRealized: boolean;
  isDueCleared: boolean;
  clearedInvoicesCount: number;
  allocatedInvoiceNumbers: string[];
  remarks: string | null;
  attachmentUrl: string | null;
  documentTotal?: number | null;
  remainingDue?: number | null;
  documentStatus?: 'Paid' | 'Partially Paid' | 'Due' | 'Completed' | 'Reversed' | 'Pending';
  serviceRequestId?: string | null;
  serviceScheduledDate?: string | null;
  serviceCompletedDate?: string | null;
  complaintId?: string | null;
  complaintNumber?: string | null;
  coverageType?: 'AMC' | 'Warranty' | null;
  coverageWaiverAmount?: number | null;
  isFullCoverage?: boolean;
  agentHandover?: ServiceAgentHandoverDto | null;
  channelSplit?: Array<{ channel: NormalizedPaymentChannel; amount: number }> | null;
}

export interface OrgChannelSummaryDto {
  channel: NormalizedPaymentChannel;
  creditAmount: number;
  debitAmount: number;
  netAmount: number;
  count: number;
}

export interface OrgPaymentsSummaryDto {
  totalCredit: number;
  totalDebit: number;
  netCashflow: number;
  realizedCreditCount: number;
  realizedDebitCount: number;
  monthCollected: number;
  monthOutflow: number;
  monthNetCashflow: number;
  dueClearedCount: number;
  totalCoveredValueGiven?: number;
  dueClearedAmount: number;
  pendingCustomerDueAmount: number;
  pendingCustomerDueCount: number;
  overdueCustomerDueAmount: number;
  overdueCustomerDueCount: number;
  pendingSupplierPayableAmount: number;
  pendingSupplierPayableCount: number;
  reversedCount: number;
  serviceCollectedAmount: number;
  productCollectedAmount: number;
  purchasePaidAmount: number;
  expensePaidAmount: number;
  referralPayoutAmount: number;
  periodSales: number;
  todaySummary: {
    openingCash: number;
    salesToday: number;
    collectedToday: number;
    dueToday: number;
    expensesToday: number;
    outgoingToday: number;
    closingCash: number;
    staffCashInHandToday: number;
    staffCashHoldingList?: StaffCashHoldingSummaryDto[];
  };
  todayChannels?: OrgChannelSummaryDto[];
  channels: OrgChannelSummaryDto[];
}

export interface OrgDayWiseLedgerRowDto {
  dateKey: string;
  openingBalance: number;
  totalCredit: number;
  totalDebit: number;
  netChange: number;
  closingBalance: number;
  transactionCount: number;
  transactions: OrgUnifiedTransactionDto[];
}

export interface OrgLedgerResponseDto {
  openingBalanceBeforeRange: number;
  totalCredit: number;
  totalDebit: number;
  netChange: number;
  finalClosingBalance: number;
  days: OrgDayWiseLedgerRowDto[];
}

export interface OrgPendingDueItemDto {
  id: string;
  dueType: 'customer_due' | 'supplier_payable';
  documentId: string;
  documentNumber: string;
  partyKey: string;
  partyId: string | null;
  partyName: string;
  partyPhone: string | null;
  category: string;
  originalAmount: number;
  paidAmount: number;
  outstandingAmount: number;
  issueDate: number;
  dueDate: number | null;
  status: 'Pending' | 'Partially Paid' | 'Overdue' | 'Settled';
  notes: string | null;
}

export const OrgTransactionsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(200).default(20),
  search: z.string().trim().max(120).optional(),
  direction: z.enum(['all', 'Credit', 'Debit']).default('all'),
  category: z.string().trim().max(80).default('all'),
  source: z.string().trim().max(60).default('all'),
  paymentMode: z.string().trim().max(60).default('all'),
  status: z.enum(['all', 'Completed', 'Reversed']).default('all'),
  paymentStatus: z.enum(['all', 'paid', 'due']).default('all'),
  customerSegment: z.enum(['all', 'B2B', 'B2C']).default('all'),
  fromDate: z.string().trim().max(30).optional(),
  toDate: z.string().trim().max(30).optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  tzOffsetMinutes: z.coerce.number().int().min(-720).max(840).default(330),
});

export const OrgLedgerQuerySchema = z.object({
  direction: z.enum(['all', 'Credit', 'Debit']).default('all'),
  category: z.string().trim().max(80).default('all'),
  fromDate: z.string().trim().max(30).optional(),
  toDate: z.string().trim().max(30).optional(),
  tzOffsetMinutes: z.coerce.number().int().min(-720).max(840).default(330),
});

export const OrgDuesQuerySchema = z.object({
  dueType: z.enum(['all', 'customer_due', 'supplier_payable']).default('all'),
  status: z.enum(['active', 'overdue', 'settled', 'all']).default('active'),
  search: z.string().trim().max(120).optional(),
  category: z.string().trim().max(80).default('all'),
});

export type OrgTransactionsQuery = z.infer<typeof OrgTransactionsQuerySchema>;
export type OrgLedgerQuery = z.infer<typeof OrgLedgerQuerySchema>;
export type OrgDuesQuery = z.infer<typeof OrgDuesQuerySchema>;
