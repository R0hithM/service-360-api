import { z } from 'zod';
import { optionalTenDigitPhoneSchema } from '../../utils/phone.utils';
import { PAGINATION } from '../../config/constants';

// ---------------------------------------------------------------------------
// Purchase Orders module – tsoa-compatible interfaces (OpenAPI models) + zod
// schemas (runtime validation). tsoa cannot resolve `z.infer` aliases, so the
// zod schemas are annotated with `z.ZodType<XxxInput>` to stay in sync.
//
// The client is the source of truth for every line / header money field
// (discounts, taxes, totals): the API only enforces the same CHECK constraints
// as the database so bad payloads fail as 400s instead of 500s. The server
// owns line_no (1..N in payload order) and amountPaid / balanceDue, which are
// always derived from purchase_order_payments. unitCost is GST exclusive.
// ---------------------------------------------------------------------------

export type PurchaseOrderStatus = 'Draft' | 'Completed';
export type PurchaseOrderItemType = 'product' | 'spare_part';
export type PurchaseOrderSortBy = 'createdAt' | 'poDate' | 'code' | 'grandTotal' | 'supplierName';
export type PurchaseOrderSortOrder = 'asc' | 'desc';

/** Query string for listing purchase orders (shape after zod coercion/defaults). */
export interface ListPurchaseOrdersQuery {
  /** Page number (1-based). */
  page: number;
  /** Number of records returned per page. */
  limit: number;
  /** Free-text search across code, supplier name and supplier phone. */
  search?: string;
  status?: PurchaseOrderStatus;
  /** Filter by the linked supplier (suppliers master). */
  supplierId?: string;
  /** Inclusive lower bound for po_date (unix seconds). */
  poDateFrom?: number;
  /** Inclusive upper bound for po_date (unix seconds). */
  poDateTo?: number;
  sortBy: PurchaseOrderSortBy;
  sortOrder: PurchaseOrderSortOrder;
}

/** Tenant-scoped list filter handed to the repository. */
export type PurchaseOrderListFilter = ListPurchaseOrdersQuery & { organizationId: string };

/**
 * One purchase order line; every money value is client-computed. Exactly one
 * of productId / sparePartId must be set, matching itemType.
 */
export interface PurchaseOrderItemInput {
  itemType: PurchaseOrderItemType;
  productId?: string | null;
  sparePartId?: string | null;
  itemName: string;
  sku?: string | null;
  hsn?: string | null;
  /** Taxes master row that supplied gstRate, when picked from masters. */
  taxId?: string | null;
  quantity: number;
  /** Purchase price per unit, GST exclusive. */
  unitCost: number;
  unitMrp: number;
  /** Rupees for the whole line. */
  discountAmount: number;
  gstRate: number;
  /** quantity * unitCost - discountAmount. */
  taxableAmount: number;
  taxAmount: number;
  lineTotal: number;
  /** Optional batch fields (used only when org has Batch-wise Inventory enabled). */
  batchNumber?: string | null;
  manufacturingDate?: string | null;
  expiryDate?: string | null;
}

/** One payment made to the supplier against a purchase order. */
export interface PurchaseOrderPaymentInput {
  paymentModeId: string;
  /** Must be greater than 0 and not exceed the outstanding balance. */
  amount: number;
  /** Payment date (unix seconds). */
  paymentDate: number;
  /** UTR / cheque / transaction id. */
  referenceNo?: string | null;
  notes?: string | null;
}

/** Request body for creating a purchase order. Code (PO00001 style) is system-allocated. */
export interface CreatePurchaseOrderInput {
  /** Existing supplier link; omit / null for a guest supplier. */
  supplierId?: string | null;
  supplierName: string;
  supplierPhone?: string | null;
  supplierGstin?: string | null;
  /** PO date (unix seconds). */
  poDate: number;
  grossAmount?: number;
  discountAmount?: number;
  taxableAmount?: number;
  taxAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  /** Freight / loading and other non-line charges. */
  otherCharges?: number;
  /** May be negative. */
  roundOff?: number;
  grandTotal?: number;
  /** Defaults to Draft. Completed posts line quantities into stock immediately. */
  status?: PurchaseOrderStatus;
  notes?: string | null;
  items: PurchaseOrderItemInput[];
  /** Optional payments recorded together with the PO. */
  payments?: PurchaseOrderPaymentInput[];
}

/**
 * Request body for editing a Draft purchase order (all fields optional; null
 * clears). When `items` is present the whole set is replaced.
 */
export interface UpdatePurchaseOrderInput {
  supplierId?: string | null;
  supplierName?: string;
  supplierPhone?: string | null;
  supplierGstin?: string | null;
  poDate?: number;
  grossAmount?: number;
  discountAmount?: number;
  taxableAmount?: number;
  taxAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  otherCharges?: number;
  roundOff?: number;
  grandTotal?: number;
  notes?: string | null;
  items?: PurchaseOrderItemInput[];
  payments?: PurchaseOrderPaymentInput[];
}

/** Light reference to the suppliers master row backing supplier_id. */
export interface PurchaseOrderSupplierRef {
  id: string;
  name: string;
}

/** Light reference to the payment_modes master row. */
export interface PurchaseOrderPaymentModeRef {
  id: string;
  name: string;
  paymentType: string;
}

export interface PurchaseOrderItemDto {
  id: string;
  lineNo: number;
  itemType: PurchaseOrderItemType;
  productId: string | null;
  sparePartId: string | null;
  itemName: string;
  sku: string | null;
  hsn: string | null;
  taxId: string | null;
  quantity: number;
  unitCost: number;
  unitMrp: number;
  discountAmount: number;
  gstRate: number;
  taxableAmount: number;
  taxAmount: number;
  lineTotal: number;
  batchNumber?: string | null;
  manufacturingDate?: string | null;
  expiryDate?: string | null;
  batchId?: string | null;
}

export interface PurchaseOrderPaymentDto {
  id: string;
  paymentMode: PurchaseOrderPaymentModeRef;
  amount: number;
  paymentDate: number;
  referenceNo: string | null;
  notes: string | null;
  createdAt: number;
}

/** Full purchase order (header + items + payments). */
export interface PurchaseOrderDetailDto {
  id: string;
  code: string;
  supplier: PurchaseOrderSupplierRef | null;
  supplierName: string;
  supplierPhone: string | null;
  supplierGstin: string | null;
  poDate: number;
  grossAmount: number;
  discountAmount: number;
  taxableAmount: number;
  taxAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  otherCharges: number;
  roundOff: number;
  grandTotal: number;
  amountPaid: number;
  balanceDue: number;
  status: PurchaseOrderStatus;
  completedAt: number | null;
  notes: string | null;
  items: PurchaseOrderItemDto[];
  payments: PurchaseOrderPaymentDto[];
  createdAt: number;
  updatedAt: number;
}

/** Row returned by GET /api/purchase-orders (items summarised as a count). */
export interface PurchaseOrderListDto {
  id: string;
  code: string;
  supplierId: string | null;
  supplierName: string;
  supplierPhone: string | null;
  poDate: number;
  taxableAmount: number;
  taxAmount: number;
  otherCharges: number;
  grandTotal: number;
  amountPaid: number;
  balanceDue: number;
  status: PurchaseOrderStatus;
  completedAt: number | null;
  itemsCount: number;
  createdAt: number;
}

/** Paginated purchase order list (same envelope as the other list endpoints). */
export interface PurchaseOrderListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: PurchaseOrderListDto[];
}

/** Payload returned by GET /api/purchase-orders/stats (non-deleted rows only). */
export interface PurchaseOrderStats {
  total: number;
  draftCount: number;
  completedCount: number;
  /** SUM(grand_total). */
  totalValue: number;
  /** SUM(amount_paid). */
  totalPaid: number;
  /** SUM(balance_due). */
  totalBalanceDue: number;
}

// ---------------------------------------------------------------------------
// Zod schemas (runtime validation used by the validate() middleware)
// ---------------------------------------------------------------------------

const optionalNullableText = (max?: number) =>
  max === undefined ? z.string().nullable().optional() : z.string().max(max).nullable().optional();

const optionalNullableUuid = z.string().uuid().nullable().optional();

/** Money columns mirror the DB CHECK constraints (>= 0). */
const money = z.number().min(0);

const statusEnum = z.enum(['Draft', 'Completed']);

export const listPurchaseOrdersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().min(1).max(255).optional(),
    status: statusEnum.optional(),
    supplierId: z.string().uuid().optional(),
    poDateFrom: z.coerce.number().int().min(0).optional(),
    poDateTo: z.coerce.number().int().min(0).optional(),
    sortBy: z
      .enum(['createdAt', 'poDate', 'code', 'grandTotal', 'supplierName'])
      .default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict();

const purchaseOrderItemSchema = z
  .object({
    itemType: z.enum(['product', 'spare_part']),
    productId: optionalNullableUuid,
    sparePartId: optionalNullableUuid,
    itemName: z.string().min(1, 'Item name is required').max(255),
    sku: optionalNullableText(100),
    hsn: optionalNullableText(15),
    taxId: optionalNullableUuid,
    quantity: z.number().int().min(1, 'Item quantity must be at least 1'),
    unitCost: money,
    unitMrp: money.default(0),
    discountAmount: money.default(0),
    gstRate: money,
    taxableAmount: money,
    taxAmount: money,
    lineTotal: money,
    batchNumber: optionalNullableText(100),
    manufacturingDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Manufacturing date must be YYYY-MM-DD')
      .nullable()
      .optional(),
    expiryDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expiry date must be YYYY-MM-DD')
      .nullable()
      .optional(),
  })
  .strict()
  .superRefine((item, ctx) => {
    if (item.manufacturingDate && item.expiryDate && item.expiryDate < item.manufacturingDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expiryDate'],
        message: 'Expiry date cannot be before manufacturing date',
      });
    }
    // Mirrors ck_purchase_order_items_item_ref: exactly one ref, matching itemType.
    const hasProduct = item.productId != null;
    const hasSparePart = item.sparePartId != null;
    if (item.itemType === 'product' && (!hasProduct || hasSparePart)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['productId'],
        message: 'Product lines require productId and must not set sparePartId',
      });
    }
    if (item.itemType === 'spare_part' && (!hasSparePart || hasProduct)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sparePartId'],
        message: 'Spare part lines require sparePartId and must not set productId',
      });
    }
  });

export const purchaseOrderPaymentSchema: z.ZodType<PurchaseOrderPaymentInput> = z
  .object({
    paymentModeId: z.string().uuid('A valid payment mode id is required'),
    amount: z.number().positive('Payment amount must be greater than 0'),
    paymentDate: z.number().int().min(0, 'paymentDate is required (unix seconds)'),
    referenceNo: optionalNullableText(100),
    notes: optionalNullableText(),
  })
  .strict();

export const createPurchaseOrderSchema: z.ZodType<CreatePurchaseOrderInput> = z
  .object({
    supplierId: optionalNullableUuid,
    supplierName: z.string().min(1, 'Supplier name is required').max(255),
    supplierPhone: optionalTenDigitPhoneSchema('Supplier phone'),
    supplierGstin: z.string().max(15).nullable().optional(),
    poDate: z.number().int().min(0, 'poDate is required (unix seconds)'),
    grossAmount: money.default(0),
    discountAmount: money.default(0),
    taxableAmount: money.default(0),
    taxAmount: money.default(0),
    cgstAmount: money.default(0),
    sgstAmount: money.default(0),
    igstAmount: money.default(0),
    otherCharges: money.default(0),
    roundOff: z.number().default(0),
    grandTotal: money.default(0),
    status: statusEnum.default('Draft'),
    notes: optionalNullableText(),
    items: z
      .array(purchaseOrderItemSchema)
      .min(1, 'At least one purchase order item is required')
      .max(500),
    payments: z.array(purchaseOrderPaymentSchema).max(50).optional(),
  })
  .strict() as z.ZodType<CreatePurchaseOrderInput>;

export const updatePurchaseOrderSchema: z.ZodType<UpdatePurchaseOrderInput> = z
  .object({
    supplierId: optionalNullableUuid,
    supplierName: z.string().min(1).max(255).optional(),
    supplierPhone: optionalTenDigitPhoneSchema('Supplier phone'),
    supplierGstin: z.string().max(15).nullable().optional(),
    poDate: z.number().int().min(0).optional(),
    grossAmount: money.optional(),
    discountAmount: money.optional(),
    taxableAmount: money.optional(),
    taxAmount: money.optional(),
    cgstAmount: money.optional(),
    sgstAmount: money.optional(),
    igstAmount: money.optional(),
    otherCharges: money.optional(),
    roundOff: z.number().optional(),
    grandTotal: money.optional(),
    notes: optionalNullableText(),
    items: z.array(purchaseOrderItemSchema).min(1).max(500).optional(),
    payments: z.array(purchaseOrderPaymentSchema).max(50).optional(),
  })
  .strict() as z.ZodType<UpdatePurchaseOrderInput>;

export const purchaseOrderIdParamsSchema = z
  .object({
    id: z.string().uuid('A valid purchase order id is required'),
  })
  .strict();

export const purchaseOrderPaymentParamsSchema = z
  .object({
    id: z.string().uuid('A valid purchase order id is required'),
    paymentId: z.string().uuid('A valid payment id is required'),
  })
  .strict();

/** Convenience barrel of all schemas used by the validation middleware. */
export const purchaseOrdersSchemas = {
  list: listPurchaseOrdersQuerySchema,
  create: createPurchaseOrderSchema,
  update: updatePurchaseOrderSchema,
  addPayment: purchaseOrderPaymentSchema,
  idParams: purchaseOrderIdParamsSchema,
  paymentParams: purchaseOrderPaymentParamsSchema,
} as const;
