import { z } from 'zod';
import {
  optionalTenDigitPhoneSchema,
  requiredTenDigitPhoneSchema,
} from '../../utils/phone.utils';
import { PAGINATION } from '../../config/constants';

// ---------------------------------------------------------------------------
// Quotations module – tsoa-compatible interfaces (OpenAPI models) + zod schemas
// (runtime validation). tsoa cannot resolve `z.infer` aliases, so the zod
// schemas are annotated with `z.ZodType<XxxInput>` to stay in sync.
//
// The client is the source of truth for every money field (offer_price,
// discounts, taxes, totals): the API only enforces the same CHECK constraints
// as the database so bad payloads fail as 400s instead of 500s. line_no is the
// only computed line column – the server numbers items 1..N in payload order.
// ---------------------------------------------------------------------------

export type QuotationSortBy = 'createdAt' | 'quoteDate' | 'code' | 'grandTotal' | 'customerName';
export type QuotationSortOrder = 'asc' | 'desc';
export type GstOption = 'included' | 'excluded';
export type DiscountType = 'percent' | 'amount';

/** Query string for listing quotations (shape after zod coercion/defaults). */
export interface ListQuotationsQuery {
  /** Page number (1-based). */
  page: number;
  /** Number of records returned per page. */
  limit: number;
  /** Free-text search across code, customer name, phone and referrer name. */
  search?: string;
  /** Filter by quotation status (quotation_statuses master). */
  statusId?: string;
  /** Filter by the quoted customer (optional customer_id on the header). */
  customerId?: string;
  /** Filter by the originating lead. */
  leadId?: string;
  /** Filter by lead source (lead_sources master). */
  sourceId?: string;
  /** Filter by quoted line-item product (quotation_items.product_id). */
  productId?: string;
  /** Inclusive lower bound for quote_date (unix seconds). */
  quoteDateFrom?: number;
  /** Inclusive upper bound for quote_date (unix seconds). */
  quoteDateTo?: number;
  sortBy: QuotationSortBy;
  sortOrder: QuotationSortOrder;
}

/** Tenant-scoped list filter handed to the repository. */
export type QuotationListFilter = ListQuotationsQuery & { organizationId: string };

/** One quotation line; every money value is client-computed. */
export interface QuotationItemInput {
  /** Catalog product when picked from masters; null for a name-only prefill. */
  productId?: string | null;
  productName: string;
  hsn: string;
  /** Taxes master row that supplied gstRate, when picked from masters. */
  taxId?: string | null;
  quantity: number;
  mrp: number;
  discountType: DiscountType;
  discountValue: number;
  offerPrice: number;
  /** Per unit: max(0, mrp - offerPrice). */
  discountAmount: number;
  discountPercent: number;
  gstRate: number;
  /** Line taxable value before the quotation-level extra discount. */
  taxableAmount: number;
  taxAmount: number;
  lineTotal: number;
}

export interface QuotationReferralRef {
  id: string;
  code: string;
  name: string;
}

/** Request body for creating a quotation. Code (QT00001 style) is system-allocated. */
export interface CreateQuotationInput {
  /** Existing customer link, when the quote is raised for a known customer. */
  customerId?: string | null;
  customerName: string;
  customerPhone: string;
  address?: string | null;
  sourceType?: 'lead_source' | 'referral';
  leadSourceId?: string | null;
  referralId?: string | null;
  /** Required by the API when the source is a reference person. */
  referrerName?: string | null;
  referrerPhone?: string | null;
  /** Set when the quotation is started from a lead. */
  leadId?: string | null;
  /** Quote date (unix seconds). */
  quoteDate: number;
  /** Validity date (unix seconds); must not be before quoteDate. */
  validUntil: number;
  /** Whether the line prices already include GST. */
  gstOption?: GstOption;
  /** Quotation-level extra discount input, interpreted with extraDiscountType. */
  extraDiscountType?: DiscountType;
  extraDiscountValue?: number;
  grossMrp?: number;
  itemDiscountAmount?: number;
  /** Rupee value of the quotation-level discount (extraDiscountValue applied). */
  overallDiscountAmount?: number;
  netTaxableAmount?: number;
  taxAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  /** May be negative (grandTotal minus the unrounded net taxable + tax). */
  roundOff?: number;
  grandTotal?: number;
  /** Defaults to the organization's default quotation status when omitted. */
  quotationStatusId?: string;
  items: QuotationItemInput[];
}

/**
 * Request body for editing a quotation (all fields optional; null clears).
 * When `items` is present the whole set is replaced (delete + reinsert).
 */
export interface UpdateQuotationInput {
  customerId?: string | null;
  customerName?: string;
  customerPhone?: string;
  address?: string | null;
  sourceType?: 'lead_source' | 'referral';
  leadSourceId?: string | null;
  referralId?: string | null;
  referrerName?: string | null;
  referrerPhone?: string | null;
  leadId?: string | null;
  quoteDate?: number;
  validUntil?: number;
  gstOption?: GstOption;
  extraDiscountType?: DiscountType;
  extraDiscountValue?: number;
  grossMrp?: number;
  itemDiscountAmount?: number;
  overallDiscountAmount?: number;
  netTaxableAmount?: number;
  taxAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  roundOff?: number;
  grandTotal?: number;
  quotationStatusId?: string;
  items?: QuotationItemInput[];
}

/** Request body for PATCH /api/quotations/:id/status. */
export interface ChangeQuotationStatusInput {
  quotationStatusId: string;
}

/** Light reference to a quotation_statuses master row. */
export interface QuotationStatusRef {
  id: string;
  name: string;
  color: string | null;
}

/** Light reference to the lead_sources master row backing lead_source_id. */
export interface QuotationSourceRef {
  id: string;
  name: string;
  color: string | null;
}

/** Quotation line returned inside the detail payload. */
export interface QuotationItemDto {
  id: string;
  lineNo: number;
  productId: string | null;
  productName: string;
  hsn: string;
  taxId: string | null;
  quantity: number;
  mrp: number;
  discountType: DiscountType;
  discountValue: number;
  offerPrice: number;
  discountAmount: number;
  discountPercent: number;
  gstRate: number;
  taxableAmount: number;
  taxAmount: number;
  lineTotal: number;
}

/** Full quotation (header + items) returned by create/update/changeStatus. */
export interface QuotationDetailDto {
  id: string;
  code: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  address: string | null;
  sourceType: 'lead_source' | 'referral';
  leadSource: QuotationSourceRef | null;
  referral: QuotationReferralRef | null;
  referrerName: string | null;
  referrerPhone: string | null;
  leadId: string | null;
  quoteDate: number;
  validUntil: number;
  gstOption: GstOption;
  extraDiscountType: DiscountType;
  extraDiscountValue: number;
  grossMrp: number;
  itemDiscountAmount: number;
  overallDiscountAmount: number;
  netTaxableAmount: number;
  taxAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  roundOff: number;
  grandTotal: number;
  status: QuotationStatusRef;
  items: QuotationItemDto[];
  createdAt: number;
  updatedAt: number;
}

/**
 * Row returned by GET /api/quotations. Header money columns are denormalized
 * so lists never sum lines; items are summarised as a count (one grouped query,
 * no N+1). Items are only expanded in the detail payload.
 */
export interface QuotationListDto {
  id: string;
  code: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  sourceType: 'lead_source' | 'referral';
  leadSource: QuotationSourceRef | null;
  referral: QuotationReferralRef | null;
  quoteDate: number;
  validUntil: number;
  gstOption: GstOption;
  extraDiscountType: DiscountType;
  extraDiscountValue: number;
  grossMrp: number;
  itemDiscountAmount: number;
  overallDiscountAmount: number;
  netTaxableAmount: number;
  taxAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  roundOff: number;
  grandTotal: number;
  status: QuotationStatusRef;
  itemsCount: number;
  createdAt: number;
}


/** Paginated quotation list (same envelope as the leads/customers lists). */
export interface QuotationListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: QuotationListDto[];
}

export interface QuotationStatusCount {
  id: string;
  name: string;
  color: string | null;
  count: number;
}

/** Payload returned by GET /api/quotations/stats. */
export interface QuotationStats {
  /** Non-deleted quotations in the organization. */
  total: number;
  /** Count per active quotation status, ordered by displayOrder. */
  byStatus: QuotationStatusCount[];
  /** SUM(grand_total) across non-deleted quotations. */
  totalQuotedValue: number;
  /** SUM(grand_total) of quotations whose status is Accepted (QST003). */
  acceptedValue: number;
  /** Quotations created in the last 30 days. */
  newThisMonth: number;
}

// ---------------------------------------------------------------------------
// Zod schemas (runtime validation used by the validate() middleware)
// ---------------------------------------------------------------------------

const optionalNullableText = (max?: number) =>
  max === undefined ? z.string().nullable().optional() : z.string().max(max).nullable().optional();

const optionalNullableUuid = z.string().uuid().nullable().optional();

/** Money columns mirror the DB CHECK constraints (>= 0). */
const money = z.number().min(0);

export const listQuotationsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().min(1).max(255).optional(),
    statusId: z.string().uuid().optional(),
    customerId: z.string().uuid().optional(),
    leadId: z.string().uuid().optional(),
    sourceId: z.string().uuid().optional(),
    productId: z.string().uuid().optional(),
    quoteDateFrom: z.coerce.number().int().min(0).optional(),
    quoteDateTo: z.coerce.number().int().min(0).optional(),
    sortBy: z
      .enum(['createdAt', 'quoteDate', 'code', 'grandTotal', 'customerName'])
      .default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict();

const quotationItemSchema = z
  .object({
    productId: optionalNullableUuid,
    productName: z.string().min(1, 'Item product name is required').max(255),
    hsn: z.string().min(1, 'Item hsn is required').max(15),
    taxId: optionalNullableUuid,
    quantity: z.number().int().min(1, 'Item quantity must be at least 1'),
    mrp: money,
    discountType: z.enum(['percent', 'amount']).default('percent'),
    discountValue: money.default(0),
    offerPrice: money,
    discountAmount: money,
    discountPercent: z.number().min(0).max(100).default(0),
    gstRate: money,
    taxableAmount: money,
    taxAmount: money,
    lineTotal: money,
  })
  .strict();

export const createQuotationSchema: z.ZodType<CreateQuotationInput> = z
  .object({
    customerId: optionalNullableUuid,
    customerName: z.string().min(1, 'Customer name is required').max(255),
    customerPhone: requiredTenDigitPhoneSchema('Customer phone'),
    address: optionalNullableText(),
    sourceType: z.enum(['lead_source', 'referral']).optional(),
    leadSourceId: optionalNullableUuid,
    referralId: optionalNullableUuid,
    referrerName: optionalNullableText(255),
    referrerPhone: optionalTenDigitPhoneSchema('Referrer phone'),
    leadId: optionalNullableUuid,
    quoteDate: z.number().int().min(0, 'quoteDate is required (unix seconds)'),
    validUntil: z.number().int().min(0, 'validUntil is required (unix seconds)'),
    gstOption: z.enum(['included', 'excluded']).default('excluded'),
    extraDiscountType: z.enum(['percent', 'amount']).default('amount'),
    extraDiscountValue: money.default(0),
    grossMrp: money.default(0),
    itemDiscountAmount: money.default(0),
    overallDiscountAmount: money.default(0),
    netTaxableAmount: money.default(0),
    taxAmount: money.default(0),
    cgstAmount: money.default(0),
    sgstAmount: money.default(0),
    igstAmount: money.default(0),
    roundOff: z.number().default(0),
    grandTotal: money.default(0),
    quotationStatusId: z.string().uuid().optional(),
    items: z.array(quotationItemSchema).min(1, 'At least one quotation item is required').max(500),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.validUntil < value.quoteDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['validUntil'],
        message: 'validUntil must not be before quoteDate',
      });
    }
    const effType = value.sourceType ?? (value.referralId ? 'referral' : 'lead_source');
    if (effType === 'referral' && !value.referralId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['referralId'],
        message: 'A valid referral id is required when sourceType is referral',
      });
    }
    if (effType === 'lead_source' && !value.leadSourceId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['leadSourceId'],
        message: 'A valid lead source id is required',
      });
    }
  }) as z.ZodType<CreateQuotationInput>;

export const updateQuotationSchema: z.ZodType<UpdateQuotationInput> = z
  .object({
    customerId: optionalNullableUuid,
    customerName: z.string().min(1).max(255).optional(),
    customerPhone: requiredTenDigitPhoneSchema('Customer phone').optional(),
    address: optionalNullableText(),
    sourceType: z.enum(['lead_source', 'referral']).optional(),
    leadSourceId: optionalNullableUuid,
    referralId: optionalNullableUuid,
    referrerName: optionalNullableText(255),
    referrerPhone: optionalTenDigitPhoneSchema('Referrer phone'),
    leadId: optionalNullableUuid,
    quoteDate: z.number().int().min(0).optional(),
    validUntil: z.number().int().min(0).optional(),
    gstOption: z.enum(['included', 'excluded']).optional(),
    extraDiscountType: z.enum(['percent', 'amount']).optional(),
    extraDiscountValue: money.optional(),
    grossMrp: money.optional(),
    itemDiscountAmount: money.optional(),
    overallDiscountAmount: money.optional(),
    netTaxableAmount: money.optional(),
    taxAmount: money.optional(),
    cgstAmount: money.optional(),
    sgstAmount: money.optional(),
    igstAmount: money.optional(),
    roundOff: z.number().optional(),
    grandTotal: money.optional(),
    quotationStatusId: z.string().uuid().optional(),
    items: z.array(quotationItemSchema).min(1).max(500).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.quoteDate !== undefined &&
      value.validUntil !== undefined &&
      value.validUntil < value.quoteDate
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['validUntil'],
        message: 'validUntil must not be before quoteDate',
      });
    }
  }) as z.ZodType<UpdateQuotationInput>;

export const changeQuotationStatusSchema: z.ZodType<ChangeQuotationStatusInput> = z
  .object({
    quotationStatusId: z.string().uuid('A valid quotation status id is required'),
  })
  .strict();

export const quotationIdParamsSchema = z
  .object({
    id: z.string().uuid('A valid quotation id is required'),
  })
  .strict();

/** Convenience barrel of all schemas used by the validation middleware. */
export const quotationsSchemas = {
  list: listQuotationsQuerySchema,
  create: createQuotationSchema,
  update: updateQuotationSchema,
  changeStatus: changeQuotationStatusSchema,
  idParams: quotationIdParamsSchema,
} as const;
