import { z } from 'zod';
import { optionalTenDigitPhoneSchema } from '../../utils/phone.utils';
import { PAGINATION } from '../../config/constants';

// ---------------------------------------------------------------------------
// Sales Orders module – tsoa-compatible interfaces (OpenAPI models) + zod
// schemas (runtime validation). tsoa cannot resolve `z.infer` aliases, so the
// zod schemas are annotated with `z.ZodType<XxxInput>` to stay in sync.
//
// The client is the source of truth for every line / header money field
// (discounts, taxes, totals): the API only enforces the same CHECK constraints
// as the database so bad payloads fail as 400s instead of 500s. The server
// owns line_no (1..N in payload order) and amountPaid / balanceDue, which are
// always derived from sales_order_payments. unitPrice is GST exclusive.
// Lines may be products, spare parts or service types (see the `sales`
// context of GET /api/masters/item-search); only product and spare part
// lines move stock.
// ---------------------------------------------------------------------------

export type SalesOrderStatus = 'Draft' | 'Completed';
export type SalesOrderItemType = 'product' | 'spare_part' | 'service';
export type SalesOrderSortBy = 'createdAt' | 'orderDate' | 'code' | 'grandTotal' | 'customerName';
export type SalesOrderSortOrder = 'asc' | 'desc';

/** Query string for listing sales orders (shape after zod coercion/defaults). */
export interface ListSalesOrdersQuery {
  /** Page number (1-based). */
  page: number;
  /** Number of records returned per page. */
  limit: number;
  /** Free-text search across code, customer name and customer phone. */
  search?: string;
  status?: SalesOrderStatus;
  paymentStatus?: 'paid' | 'due';
  customerSegment?: 'B2B' | 'B2C';
  categoryId?: string;
  /** Filter by the linked customer (customers master). */
  customerId?: string;
  /** Inclusive lower bound for order_date (unix seconds). */
  orderDateFrom?: number;
  /** Inclusive upper bound for order_date (unix seconds). */
  orderDateTo?: number;
  sortBy: SalesOrderSortBy;
  sortOrder: SalesOrderSortOrder;
}

/** Tenant-scoped list filter handed to the repository. */
export type SalesOrderListFilter = ListSalesOrdersQuery & { organizationId: string };

/**
 * One sales order line; every money value is client-computed. Exactly one
 * of productId / sparePartId / serviceTypeId must be set, matching itemType.
 */
export interface SalesOrderItemInput {
  salesOrderItemId?: string | null;
  itemType: SalesOrderItemType;
  productId?: string | null;
  sparePartId?: string | null;
  serviceTypeId?: string | null;
  itemName: string;
  sku?: string | null;
  hsn?: string | null;
  /** Taxes master row that supplied gstRate, when picked from masters. */
  taxId?: string | null;
  quantity: number;
  /** Selling price per unit, GST exclusive. */
  unitPrice: number;
  unitMrp: number;
  /** Rupees for the whole line. */
  discountAmount: number;
  gstRate: number;
  /** quantity * unitPrice - discountAmount. */
  taxableAmount: number;
  taxAmount: number;
  lineTotal: number;
  /** Whether this product line creates/updates a customer_products profile record. */
  addToCustomerProfile?: boolean;
  /** Optional batch allocation (used only when org has Batch-wise Inventory enabled). */
  batchAllocationMode?: 'FEFO' | 'MANUAL';
  batchAllocations?: Array<{
    batchId: string;
    quantity: number;
  }>;
  returnedQuantity?: number;
  availableReturnQuantity?: number;
}

/** One payment received from the customer against a sales order. */
export interface SalesOrderPaymentInput {
  paymentModeId: string;
  /** Must be greater than 0 and not exceed the outstanding balance. */
  amount: number;
  /** Payment date (unix seconds). */
  paymentDate: number;
  /** UTR / cheque / transaction id. */
  referenceNo?: string | null;
  notes?: string | null;
}

/** Request body for creating a sales order. Code (INV00001 style) is system-allocated. */
export interface CreateSalesOrderInput {
  /** Existing customer link; omit / null for a guest customer. */
  customerId?: string | null;
  customerName: string;
  customerPhone?: string | null;
  customerGstin?: string | null;
  customerSegment?: 'B2B' | 'B2C' | null;
  /** Order date (unix seconds). */
  orderDate: number;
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
  /** Optional non-cash advance wallet credit applied during checkout (existing customers only). */
  advanceAppliedAmount?: number;
  /**
   * Defaults to Draft. Completed deducts product / spare part quantities from
   * stock and updates the linked customer's roll-ups immediately.
   */
  status?: SalesOrderStatus;
  notes?: string | null;
  items: SalesOrderItemInput[];
  /** Optional payments recorded together with the sales order. */
  payments?: SalesOrderPaymentInput[];
}

/**
 * Request body for editing a Draft sales order (all fields optional; null
 * clears). When `items` is present the whole set is replaced.
 */
export interface UpdateSalesOrderInput {
  customerId?: string | null;
  customerName?: string;
  customerPhone?: string | null;
  customerGstin?: string | null;
  customerSegment?: 'B2B' | 'B2C' | null;
  orderDate?: number;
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
  /** Optional non-cash advance wallet credit applied during checkout (existing customers only). */
  advanceAppliedAmount?: number;
  status?: SalesOrderStatus;
  notes?: string | null;
  items?: SalesOrderItemInput[];
  payments?: SalesOrderPaymentInput[];
}

/** Light reference to the customers master row backing customer_id. */
export interface SalesOrderCustomerRef {
  id: string;
  name: string;
}

/** Light reference to the payment_modes master row. */
export interface SalesOrderPaymentModeRef {
  id: string;
  name: string;
  paymentType: string;
}

export interface SalesOrderItemDto {
  id: string;
  lineNo: number;
  itemType: SalesOrderItemType;
  productId: string | null;
  sparePartId: string | null;
  serviceTypeId: string | null;
  itemName: string;
  sku: string | null;
  hsn: string | null;
  taxId: string | null;
  quantity: number;
  unitPrice: number;
  unitMrp: number;
  discountAmount: number;
  gstRate: number;
  taxableAmount: number;
  taxAmount: number;
  lineTotal: number;
  /** Whether this product line creates/updates a customer_products profile record. */
  addToCustomerProfile?: boolean;
  /** Optional batch allocation (used only when org has Batch-wise Inventory enabled). */
  batchAllocationMode?: 'FEFO' | 'MANUAL';
  batchAllocations?: Array<{
    batchId: string;
    quantity: number;
  }>;
  returnedQuantity?: number;
  availableReturnQuantity?: number;
}

export interface SalesOrderPaymentDto {
  id: string;
  paymentMode: SalesOrderPaymentModeRef;
  amount: number;
  paymentDate: number;
  referenceNo: string | null;
  notes: string | null;
  createdAt: number;
}

/** Full sales order (header + items + payments). */
export interface SalesOrderDetailDto {
  id: string;
  code: string;
  customer: SalesOrderCustomerRef | null;
  customerName: string;
  customerPhone: string | null;
  customerGstin: string | null;
  customerSegment?: 'B2B' | 'B2C' | null;
  orderDate: number;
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
  status: SalesOrderStatus;
  completedAt: number | null;
  notes: string | null;
  items: SalesOrderItemDto[];
  payments: SalesOrderPaymentDto[];
  returns?: SalesReturnDto[];
  createdAt: number;
  updatedAt: number;
}

/** Row returned by GET /api/sales-orders (items summarised as a count). */
export interface SalesOrderListDto {
  id: string;
  code: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  customerSegment?: 'B2B' | 'B2C';
  orderDate: number;
  taxableAmount: number;
  taxAmount: number;
  otherCharges: number;
  grandTotal: number;
  amountPaid: number;
  advanceAppliedAmount?: number;
  balanceDue: number;
  status: SalesOrderStatus;
  completedAt: number | null;
  itemsCount: number;
  createdAt: number;
}

/** Paginated sales order list (same envelope as the other list endpoints). */
export interface SalesOrderListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: SalesOrderListDto[];
}

/** Payload returned by GET /api/sales-orders/stats (non-deleted rows only). */
export interface SalesOrderStats {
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

export type SalesReturnResolution = 'Refund' | 'Replacement' | 'Repair' | 'Store Credit';

export interface CreateSalesReturnItemInput {
  salesOrderItemId: string;
  quantity: number;
  returnReason: string;
  productCondition: string;
  serialNumber?: string | null;
  inspectionRemarks?: string | null;
}

export interface CreateSalesReturnInput {
  returnDate?: number;
  resolution: SalesReturnResolution;
  paymentModeId?: string | null;
  refundReference?: string | null;
  notes?: string | null;
  items: CreateSalesReturnItemInput[];
}

export interface SalesReturnItemDto {
  id: string;
  salesReturnId: string;
  salesOrderItemId: string;
  itemType: string;
  productId: string | null;
  sparePartId: string | null;
  serviceTypeId: string | null;
  itemName: string;
  sku: string | null;
  hsn: string | null;
  quantity: number;
  unitPrice: number;
  gstRate: number;
  taxableAmount: number;
  taxAmount: number;
  returnTotal: number;
  returnReason: string;
  productCondition: string;
  serialNumber: string | null;
  inspectionRemarks: string | null;
  inventoryRestocked: boolean;
  createdDate: number;
}

export interface SalesReturnDto {
  id: string;
  code: string;
  salesOrderId: string;
  salesOrderCode: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  returnDate: number;
  resolution: string;
  paymentModeId: string | null;
  refundReference: string | null;
  totalTaxableAmount: number;
  totalTaxAmount: number;
  totalReturnAmount: number;
  status: string;
  notes: string | null;
  createdDate: number;
  items: SalesReturnItemDto[];
}

// Zod schemas (runtime validation used by the validate() middleware)
// ---------------------------------------------------------------------------

const optionalNullableText = (max?: number) =>
  max === undefined ? z.string().nullable().optional() : z.string().max(max).nullable().optional();

const optionalNullableUuid = z.string().uuid().nullable().optional();

/** Money columns mirror the DB CHECK constraints (>= 0). */
const money = z.number().min(0);

const statusEnum = z.enum(['Draft', 'Completed']);

export const listSalesOrdersQuerySchema = z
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
    paymentStatus: z.enum(['paid', 'due']).optional(),
    customerSegment: z.enum(['B2B', 'B2C']).optional(),
    categoryId: z.string().uuid().optional(),
    customerId: z.string().uuid().optional(),
    orderDateFrom: z.coerce.number().int().min(0).optional(),
    orderDateTo: z.coerce.number().int().min(0).optional(),
    sortBy: z
      .enum(['createdAt', 'orderDate', 'code', 'grandTotal', 'customerName'])
      .default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict();

const salesOrderItemSchema = z
  .object({
    salesOrderItemId: optionalNullableUuid,
    itemType: z.enum(['product', 'spare_part', 'service']),
    productId: optionalNullableUuid,
    sparePartId: optionalNullableUuid,
    serviceTypeId: optionalNullableUuid,
    itemName: z.string().min(1, 'Item name is required').max(255),
    sku: optionalNullableText(100),
    hsn: optionalNullableText(15),
    taxId: optionalNullableUuid,
    quantity: z.number().int().min(1, 'Item quantity must be at least 1'),
    unitPrice: money,
    unitMrp: money.default(0),
    discountAmount: money.default(0),
    gstRate: money,
    taxableAmount: money,
    taxAmount: money,
    lineTotal: money,
    addToCustomerProfile: z.boolean().optional(),
    batchAllocationMode: z.enum(['FEFO', 'MANUAL']).optional(),
    batchAllocations: z
      .array(
        z
          .object({
            batchId: z.string().uuid(),
            quantity: z.number().int().min(1),
          })
          .strict(),
      )
      .optional(),
  })
  .strict()
  .superRefine((item, ctx) => {
    // Mirrors ck_sales_order_items_item_ref: exactly one ref, matching itemType.
    const refs = {
      product: { path: 'productId', label: 'Product', set: item.productId != null },
      spare_part: { path: 'sparePartId', label: 'Spare part', set: item.sparePartId != null },
      service: { path: 'serviceTypeId', label: 'Service', set: item.serviceTypeId != null },
    } as const;
    const expected = refs[item.itemType];
    const othersSet = Object.entries(refs).some(
      ([type, ref]) => type !== item.itemType && ref.set,
    );
    if (!expected.set || othersSet) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [expected.path],
        message: `${expected.label} lines require ${expected.path} and must not set any other item reference`,
      });
    }
  });

export const salesOrderPaymentSchema: z.ZodType<SalesOrderPaymentInput> = z
  .object({
    paymentModeId: z.string().uuid('A valid payment mode id is required'),
    amount: z.number().positive('Payment amount must be greater than 0'),
    paymentDate: z.number().int().min(0, 'paymentDate is required (unix seconds)'),
    referenceNo: optionalNullableText(100),
    notes: optionalNullableText(),
  })
  .strict();

export const createSalesOrderSchema: z.ZodType<CreateSalesOrderInput> = z
  .object({
    customerId: optionalNullableUuid,
    customerName: z.string().min(1, 'Customer name is required').max(255),
    customerPhone: optionalTenDigitPhoneSchema('Customer phone'),
    customerGstin: z.string().max(15).nullable().optional(),
    customerSegment: z.enum(['B2B', 'B2C']).nullable().optional(),
    orderDate: z.number().int().min(0, 'orderDate is required (unix seconds)'),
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
    advanceAppliedAmount: money.optional().default(0),
    status: statusEnum.default('Draft'),
    notes: optionalNullableText(),
    items: z
      .array(salesOrderItemSchema)
      .min(1, 'At least one sales order item is required')
      .max(500),
    payments: z.array(salesOrderPaymentSchema).max(50).optional(),
  })
  .strict() as z.ZodType<CreateSalesOrderInput>;

export const updateSalesOrderSchema: z.ZodType<UpdateSalesOrderInput> = z
  .object({
    customerId: optionalNullableUuid,
    customerName: z.string().min(1).max(255).optional(),
    customerPhone: optionalTenDigitPhoneSchema('Customer phone'),
    customerGstin: z.string().max(15).nullable().optional(),
    customerSegment: z.enum(['B2B', 'B2C']).nullable().optional(),
    orderDate: z.number().int().min(0).optional(),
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
    status: statusEnum.optional(),
    notes: optionalNullableText(),
    items: z.array(salesOrderItemSchema).min(1).max(500).optional(),
    payments: z.array(salesOrderPaymentSchema).optional(),
  })
  .strict() as z.ZodType<UpdateSalesOrderInput>;


export const createSalesReturnItemSchema: z.ZodType<CreateSalesReturnItemInput> = z
  .object({
    salesOrderItemId: z.string().uuid('A valid sales order item id is required'),
    quantity: z.number().int().min(1, 'Quantity must be at least 1'),
    returnReason: z.string().min(1, 'Return reason is required').max(100),
    productCondition: z.string().min(1, 'Product condition is required').max(50),
    serialNumber: optionalNullableText(100),
    inspectionRemarks: optionalNullableText(),
  })
  .strict();

export const createSalesReturnSchema: z.ZodType<CreateSalesReturnInput> = z
  .object({
    returnDate: z.number().int().min(0).optional(),
    resolution: z.enum(['Refund', 'Replacement', 'Repair', 'Store Credit']),
    paymentModeId: optionalNullableUuid,
    refundReference: optionalNullableText(100),
    notes: optionalNullableText(),
    items: z
      .array(createSalesReturnItemSchema)
      .min(1, 'At least one item must be selected for return')
      .max(100),
  })
  .strict();

export interface SalesAnalyticsQuery {
  fromDate?: number;
  toDate?: number;
}

export interface SalesAnalyticsKpisDto {
  periodInvoiced: number;
  periodCollected: number;
  periodOutstanding: number;
  periodOrders: number;
  completedOrders: number;
  avgOrderValue: number;
  collectionRatePct: number;
  returnsTotal: number;
  netRevenue: number;
  previousPeriodInvoiced: number;
  invoicedDeltaPct: number;
  totalQuotesCount: number;
  totalQuotedValue: number;
  acceptedQuotedValue: number;
  quoteAcceptancePct: number;
  overallOutstanding: number;
}

export interface SalesAnalyticsFunnelDto {
  leadsCount: number;
  quotationSharedLeads: number;
  quotationsCount: number;
  quotedValue: number;
  acceptedQuotesCount: number;
  acceptedValue: number;
  ordersCount: number;
  invoicedValue: number;
  collectedOrdersCount: number;
  collectedValue: number;
}

export interface SalesAnalyticsTrendPointDto {
  date: string;
  invoiced: number;
  collected: number;
  orders: number;
}

export interface SalesTopProductDto {
  itemName: string;
  itemType: string;
  quantity: number;
  revenue: number;
}

export interface SalesTopExecutiveDto {
  userId: string | null;
  name: string;
  ordersCount: number;
  invoiced: number;
  collected: number;
}

export interface SalesTopCustomerDto {
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  ordersCount: number;
  invoiced: number;
  collected: number;
  outstanding: number;
}

export interface SalesStatusBreakdownDto {
  status: string;
  count: number;
  amount: number;
}

export interface SalesActionQuotationDto {
  id: string;
  code: string;
  customerName: string;
  grandTotal: number;
  validUntil: number;
  itemsCount: number;
  statusName: string;
}

export interface SalesActionInvoiceDto {
  id: string;
  code: string;
  customerName: string;
  grandTotal: number;
  balanceDue: number;
  orderDate: number;
  status: string;
}

export interface SalesAnalyticsDto {
  fromDate: number;
  toDate: number;
  kpis: SalesAnalyticsKpisDto;
  funnel: SalesAnalyticsFunnelDto;
  trend: SalesAnalyticsTrendPointDto[];
  topProducts: SalesTopProductDto[];
  topExecutives: SalesTopExecutiveDto[];
  topCustomers: SalesTopCustomerDto[];
  statusBreakdown: SalesStatusBreakdownDto[];
  actionItems: {
    pendingQuotations: SalesActionQuotationDto[];
    unpaidInvoices: SalesActionInvoiceDto[];
  };
}

export const salesAnalyticsQuerySchema = z
  .object({
    fromDate: z.coerce.number().int().min(0).optional(),
    toDate: z.coerce.number().int().min(0).optional(),
  })
  .strict()
  .refine(
    ({ fromDate, toDate }) =>
      fromDate === undefined || toDate === undefined || fromDate <= toDate,
    { message: 'fromDate must be less than or equal to toDate' },
  );

export const salesOrderIdParamsSchema = z
  .object({
    id: z.string().uuid('A valid sales order id is required'),
  })
  .strict();

export const salesOrderPaymentParamsSchema = z
  .object({
    id: z.string().uuid('A valid sales order id is required'),
    paymentId: z.string().uuid('A valid payment id is required'),
  })
  .strict();

/** Convenience barrel of all schemas used by the validation middleware. */
export const salesOrdersSchemas = {
  list: listSalesOrdersQuerySchema,
  analytics: salesAnalyticsQuerySchema,
  create: createSalesOrderSchema,
  update: updateSalesOrderSchema,
  addPayment: salesOrderPaymentSchema,
  idParams: salesOrderIdParamsSchema,
  createReturn: createSalesReturnSchema,
  paymentParams: salesOrderPaymentParamsSchema,
} as const;
