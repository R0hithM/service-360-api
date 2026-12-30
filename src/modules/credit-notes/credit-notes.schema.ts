import { z } from 'zod';
import { optionalTenDigitPhoneSchema } from '../../utils/phone.utils';
import { PAGINATION } from '../../config/constants';

export type CreditNoteType = 'product' | 'direct';
export type CreditNoteStatus =
  | 'Draft'
  | 'Issued'
  | 'Adjusted'
  | 'Partially Refunded'
  | 'Refunded'
  | 'Refund Issued'
  | 'Partially Settled'
  | 'Invoiced'
  | 'Cancelled';
export type CreditNoteRefundStatus = 'None' | 'Partially Refunded' | 'Refunded' | 'Settled to Advance';
export type CreditNoteGstOption = 'Included' | 'Excluded';
export type CreditNoteDiscountType = 'amount' | 'percent';
export type CreditNoteItemType = 'product' | 'spare_part' | 'service';
export type CreditNoteTabFilter = 'all' | 'advance' | 'invoiced';
export type CreditNoteSortBy = 'createdAt' | 'issueDate' | 'code' | 'grandTotal' | 'creditAmount' | 'customerName';
export type CreditNoteSortOrder = 'asc' | 'desc';

export interface CreditNoteItemInput {
  itemType?: CreditNoteItemType;
  productId?: string | null;
  sparePartId?: string | null;
  serviceTypeId?: string | null;
  itemName: string;
  sku?: string | null;
  hsn?: string | null;
  taxId?: string | null;
  quantity: number;
  unitMrp: number;
  discountType?: CreditNoteDiscountType;
  discountValue?: number;
  offerPrice?: number;
  gstRate?: number;
}

export interface CreateCreditNoteInput {
  noteType?: CreditNoteType;
  customerId?: string | null;
  customerName: string;
  customerPhone?: string | null;
  customerEmail?: string | null;
  customerCity?: string | null;
  customerGstin?: string | null;
  customerAddress?: string | null;
  customerProductId?: string | null;
  sourceSalesOrderId?: string | null;
  issueDate?: number | string | null;
  reason: string;
  description?: string | null;
  status?: 'Draft' | 'Issued';
  gstOption?: CreditNoteGstOption;
  billDiscountType?: CreditNoteDiscountType;
  billDiscountValue?: number;
  creditAmount: number;
  paymentModeId?: string | null;
  paymentMode?: string | null;
  referenceNo?: string | null;
  notes?: string | null;
  items?: CreditNoteItemInput[];
}

export interface UpdateCreditNoteInput {
  noteType?: CreditNoteType;
  customerId?: string | null;
  customerName?: string;
  customerPhone?: string | null;
  customerEmail?: string | null;
  customerCity?: string | null;
  customerGstin?: string | null;
  customerAddress?: string | null;
  customerProductId?: string | null;
  sourceSalesOrderId?: string | null;
  issueDate?: number | string | null;
  reason?: string;
  description?: string | null;
  status?: 'Draft' | 'Issued' | 'Cancelled';
  gstOption?: CreditNoteGstOption;
  billDiscountType?: CreditNoteDiscountType;
  billDiscountValue?: number;
  creditAmount?: number;
  paymentModeId?: string | null;
  paymentMode?: string | null;
  referenceNo?: string | null;
  notes?: string | null;
  items?: CreditNoteItemInput[];
}

export interface RefundCreditNoteInput {
  requestedAmount: number;
  refundAmount: number;
  retainRemainingAsAdvance?: boolean;
  paymentModeId?: string | null;
  paymentMode: string;
  referenceNo?: string | null;
  refundDate?: number | string | null;
  notes?: string | null;
  idempotencyKey?: string | null;
}

export interface ConvertToInvoiceInput {
  dueDate?: number | string | null;
  dueNote?: string | null;
  notes?: string | null;
  additionalPaymentAmount?: number;
  additionalPaymentModeId?: string | null;
  additionalPaymentMode?: string | null;
  additionalPaymentDate?: number | string | null;
  additionalReferenceNo?: string | null;
}

export interface ApplyCreditNoteInput {
  invoiceId: string;
  amount?: number;
  notes?: string | null;
}

export interface ListCreditNotesQuery {
  page: number;
  limit: number;
  search?: string;
  status?: CreditNoteStatus;
  tab?: CreditNoteTabFilter;
  customerId?: string;
  issueDateFrom?: number;
  issueDateTo?: number;
  sortBy: CreditNoteSortBy;
  sortOrder: CreditNoteSortOrder;
}

export type CreditNoteListFilter = ListCreditNotesQuery & { organizationId: string };

export interface CreditNoteItemDto {
  id: string;
  creditNoteItemId: string;
  lineNo: number;
  itemType: CreditNoteItemType;
  productId: string | null;
  sparePartId: string | null;
  serviceTypeId: string | null;
  itemName: string;
  sku: string | null;
  hsn: string | null;
  taxId: string | null;
  quantity: number;
  unitMrp: number;
  discountType: CreditNoteDiscountType;
  discountValue: number;
  offerPrice: number;
  discountAmount: number;
  gstRate: number;
  taxableAmount: number;
  taxAmount: number;
  lineTotal: number;
}

export interface AddCreditNotePaymentInput {
  amount: number;
  paymentModeId?: string | null;
  paymentMode?: string | null;
  referenceNo?: string | null;
  paymentDate?: number | string | null;
  notes?: string | null;
}

export interface CreditNotePaymentDto {
  paymentId: string;
  creditNoteId: string;
  receiptNumber: string;
  amount: number;
  paymentModeId: string | null;
  paymentMode: string;
  referenceNo: string | null;
  paymentDate: number;
  notes: string | null;
  createdDate: number;
}

export interface CustomerRefundDto {
  refundId: string;
  code: string;
  customerId: string | null;
  refundSource: 'credit_note' | 'advance_payment';
  creditNoteId: string | null;
  requestedAmount: number;
  refundAmount: number;
  retainedToAdvanceAmount: number;
  unsettledBalanceSnapshot: number;
  eligibleBefore: number;
  eligibleAfter: number;
  paymentModeId: string | null;
  paymentMode: string;
  referenceNo: string | null;
  refundDate: number;
  notes: string | null;
  status: string;
  createdDate: number;
}

export interface LinkedCustomerProductDto {
  customerProductId: string;
  productName: string;
  brand: string | null;
  modelName: string | null;
  serialNumber: string | null;
  invoiceNumber: string | null;
  salesOrderId: string | null;
}

export interface CreditNoteDto {
  id: string;
  creditNoteId: string;
  organizationId: string;
  code: string;
  noteType: CreditNoteType;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  customerCity: string | null;
  customerGstin: string | null;
  customerAddress: string | null;
  customerProductId: string | null;
  sourceSalesOrderId: string | null;
  customerProductDetails: LinkedCustomerProductDto | null;
  issueDate: number;
  reason: string;
  description: string | null;
  status: CreditNoteStatus;
  refundStatus: CreditNoteRefundStatus;
  gstOption: CreditNoteGstOption;
  subtotalAmount: number;
  billDiscountType: CreditNoteDiscountType;
  billDiscountValue: number;
  discountAmount: number;
  taxableAmount: number;
  taxAmount: number;
  grandTotal: number;
  creditAmount: number;
  adjustedAmount: number;
  remainingCredit: number;
  refundedAmount: number;
  retainedAdvanceAmount: number;
  availableRefundableBalance: number;
  remainingUnsettledAmount: number;
  balancePayable: number;
  paymentModeId: string | null;
  paymentMode: string | null;
  referenceNo: string | null;
  paymentTransactionId: string | null;
  convertedSalesOrderId: string | null;
  convertedInvoiceId: string | null;
  convertedInvoiceNumber: string | null;
  convertedDate: number | null;
  notes: string | null;
  itemsSummary: string;
  itemsCount: number;
  createdDate: number;
  updatedDate: number;
  items?: CreditNoteItemDto[];
  payments?: CreditNotePaymentDto[];
  refundHistory?: CustomerRefundDto[];
}

export interface CreditNoteDetailDto extends CreditNoteDto {
  items: CreditNoteItemDto[];
}

export interface CreditNoteListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: CreditNoteDto[];
}

export interface CreditNoteStatsDto {
  totalNotes: number;
  draftCount: number;
  issuedCount: number;
  adjustedCount: number;
  partiallyRefundedCount: number;
  refundedCount: number;
  partiallySettledCount: number;
  invoicedCount: number;
  cancelledCount: number;
  pendingConversionCount: number;
  invoicedOrAdjustedCount: number;
  totalOrderValue: number;
  totalAdvanceHeld: number;
  totalAdjustedToInvoice: number;
  totalRefundedAmount: number;
  totalUnsettledAmount: number;
}

export interface CustomerCreditNoteSummaryDto {
  totalCreditNotes: number;
  productNotesCount: number;
  directNotesCount: number;
  activeCreditNotesCount: number;
  draftCount: number;
  invoicedCount: number;
  adjustedCount: number;
  totalOrderValue: number;
  totalCreditAmount: number;
  availableCreditAmount: number;
  adjustedCreditAmount: number;
  totalRefundedAmount: number;
  totalRetainedAdvanceAmount: number;
  totalUnsettledAmount: number;
}

export interface RefundCreditNoteResult {
  creditNote: CreditNoteDetailDto;
  refund: CustomerRefundDto;
  receiptNumber: string;
}

export interface CustomerCreditNotesResponse {
  customerId: string;
  summary: CustomerCreditNoteSummaryDto;
  creditNotes: CreditNoteDto[];
}

export interface ConvertToInvoiceResult {
  creditNote: CreditNoteDto;
  invoiceId: string;
  invoiceNumber: string;
  salesOrderId: string | null;
  receiptNumber: string | null;
  additionalPaymentReceiptNumber: string | null;
  additionalPaymentAmount: number;
  grandTotal: number;
  amountPaid: number;
  balanceDue: number;
  status: string;
}

export interface ApplyCreditNoteResult {
  creditNote: CreditNoteDto;
  invoiceId: string;
  invoiceNumber: string;
  appliedAmount: number;
  newInvoiceBalanceDue: number;
  newInvoiceStatus: string;
}

const optionalUuid = z.string().uuid('Invalid UUID').nullable().optional();

const creditNoteItemSchema: z.ZodType<CreditNoteItemInput> = z.object({
  itemType: z.enum(['product', 'spare_part', 'service']).optional().default('product'),
  productId: optionalUuid,
  sparePartId: optionalUuid,
  serviceTypeId: optionalUuid,
  itemName: z.string().trim().min(1, 'Item name is required').max(255),
  sku: z.string().trim().max(100).nullable().optional(),
  hsn: z.string().trim().max(15).nullable().optional(),
  taxId: optionalUuid,
  quantity: z.coerce.number().int().min(1, 'Quantity must be at least 1'),
  unitMrp: z.coerce.number().min(0, 'MRP must be non-negative'),
  discountType: z.enum(['amount', 'percent']).optional().default('amount'),
  discountValue: z.coerce.number().min(0).optional().default(0),
  offerPrice: z.coerce.number().min(0).optional(),
  gstRate: z.coerce.number().min(0).max(100).optional().default(0),
});

export const creditNotesSchemas = {
  idParams: z.object({
    id: z.string().trim().min(1, 'Credit note ID or code is required'),
  }),
  customerIdParams: z.object({
    customerId: z.string().trim().min(1, 'Customer ID or code is required'),
  }),
  list: z.object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce.number().int().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().trim().optional(),
    status: z
      .enum([
        'Draft',
        'Issued',
        'Adjusted',
        'Partially Refunded',
        'Refunded',
        'Refund Issued',
        'Partially Settled',
        'Invoiced',
        'Cancelled',
      ])
      .optional(),
    tab: z.enum(['all', 'advance', 'invoiced']).optional().default('all'),
    customerId: z.string().uuid().optional(),
    issueDateFrom: z.coerce.number().int().optional(),
    issueDateTo: z.coerce.number().int().optional(),
    sortBy: z.enum(['createdAt', 'issueDate', 'code', 'grandTotal', 'creditAmount', 'customerName']).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  }),
  create: z
    .object({
      noteType: z.enum(['product', 'direct']).optional().default('product'),
      customerId: optionalUuid,
      customerName: z.string().trim().min(1, 'Customer name is required').max(255),
      customerPhone: optionalTenDigitPhoneSchema('Customer phone'),
      customerEmail: z.string().trim().max(255).nullable().optional(),
      customerCity: z.string().trim().max(100).nullable().optional(),
      customerGstin: z.string().trim().max(15).nullable().optional(),
      customerAddress: z.string().trim().max(1000).nullable().optional(),
      customerProductId: optionalUuid,
      sourceSalesOrderId: optionalUuid,
      issueDate: z.union([z.number(), z.string()]).nullable().optional(),
      reason: z.string().trim().min(1, 'Reason is required').max(100),
      description: z.string().trim().max(1000).nullable().optional(),
      status: z.enum(['Draft', 'Issued']).optional().default('Issued'),
      gstOption: z.enum(['Included', 'Excluded']).optional().default('Included'),
      billDiscountType: z.enum(['amount', 'percent']).optional().default('amount'),
      billDiscountValue: z.coerce.number().min(0).optional().default(0),
      creditAmount: z.coerce.number().min(0, 'Credit amount must be non-negative'),
      paymentModeId: optionalUuid,
      paymentMode: z.string().trim().max(50).nullable().optional(),
      referenceNo: z.string().trim().max(100).nullable().optional(),
      notes: z.string().trim().max(2000).nullable().optional(),
      items: z.array(creditNoteItemSchema).optional().default([]),
    })
    .superRefine((val, ctx) => {
      if (val.noteType === 'product' && (!val.items || val.items.length === 0)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['items'],
          message: 'At least one product or service line item is required for Product-Based Credit Notes',
        });
      }
      if (val.noteType === 'direct' && val.status === 'Issued' && val.creditAmount <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['creditAmount'],
          message: 'Direct Credit Note amount must be greater than 0',
        });
      }
    }),
  update: z.object({
    noteType: z.enum(['product', 'direct']).optional(),
    customerId: optionalUuid,
    customerName: z.string().trim().min(1).max(255).optional(),
    customerPhone: optionalTenDigitPhoneSchema('Customer phone'),
    customerEmail: z.string().trim().max(255).nullable().optional(),
    customerCity: z.string().trim().max(100).nullable().optional(),
    customerGstin: z.string().trim().max(15).nullable().optional(),
    customerAddress: z.string().trim().max(1000).nullable().optional(),
    customerProductId: optionalUuid,
    sourceSalesOrderId: optionalUuid,
    issueDate: z.union([z.number(), z.string()]).nullable().optional(),
    reason: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    status: z.enum(['Draft', 'Issued', 'Cancelled']).optional(),
    gstOption: z.enum(['Included', 'Excluded']).optional(),
    billDiscountType: z.enum(['amount', 'percent']).optional(),
    billDiscountValue: z.coerce.number().min(0).optional(),
    creditAmount: z.coerce.number().min(0).optional(),
    paymentModeId: optionalUuid,
    paymentMode: z.string().trim().max(50).nullable().optional(),
    referenceNo: z.string().trim().max(100).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    items: z.array(creditNoteItemSchema).optional(),
  }),
  refund: z
    .object({
      requestedAmount: z.coerce.number().positive('Requested amount must be positive'),
      refundAmount: z.coerce.number().min(0, 'Refund amount cannot be negative'),
      retainRemainingAsAdvance: z.boolean().optional().default(false),
      paymentModeId: optionalUuid,
      paymentMode: z.string().trim().min(1, 'Refund payment mode is required').max(100),
      referenceNo: z.string().trim().max(120).nullable().optional(),
      refundDate: z.union([z.number(), z.string()]).nullable().optional(),
      notes: z.string().trim().max(1000).nullable().optional(),
      idempotencyKey: z.string().trim().max(100).nullable().optional(),
    })
    .superRefine((val, ctx) => {
      if (val.refundAmount <= 0 && !val.retainRemainingAsAdvance) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['refundAmount'],
          message: 'Refund amount must be greater than 0',
        });
      }
    }),
  convertToInvoice: z.object({
    dueDate: z.union([z.number(), z.string()]).nullable().optional(),
    dueNote: z.string().trim().max(1000).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    additionalPaymentAmount: z.coerce.number().min(0, 'Collected amount cannot be negative').optional(),
    additionalPaymentModeId: optionalUuid,
    additionalPaymentMode: z.string().trim().max(50).nullable().optional(),
    additionalPaymentDate: z.union([z.number(), z.string()]).nullable().optional(),
    additionalReferenceNo: z.string().trim().max(100).nullable().optional(),
  }),
  addPayment: z.object({
    amount: z.coerce.number().positive('Deposit amount must be greater than 0'),
    paymentModeId: optionalUuid,
    paymentMode: z.string().trim().max(50).nullable().optional(),
    referenceNo: z.string().trim().max(100).nullable().optional(),
    paymentDate: z.union([z.number(), z.string()]).nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
  }),
  applyToInvoice: z.object({
    invoiceId: z.string().uuid('Valid invoice ID is required'),
    amount: z.coerce.number().positive('Applied amount must be positive').optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
  }),
};
