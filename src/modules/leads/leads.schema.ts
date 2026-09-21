import { z } from 'zod';
import { PAGINATION } from '../../config/constants';

// ---------------------------------------------------------------------------
// Leads module – tsoa-compatible interfaces (OpenAPI models) + zod schemas
// (runtime validation). tsoa cannot resolve `z.infer` aliases, so the zod
// schemas are annotated with `z.ZodType<XxxInput>` to stay in sync.
// ---------------------------------------------------------------------------

export type FollowUpPreset = 'today' | 'yesterday' | 'last_7' | 'missed';
export type LeadSortBy =
  'createdAt' | 'nextFollowUpAt' | 'estimatedValue' | 'customerName' | 'code';
export type LeadSortOrder = 'asc' | 'desc';

/** Query string for listing leads (shape after zod coercion/defaults). */
export interface ListLeadsQuery {
  /** Page number (1-based). */
  page: number;
  /** Number of records returned per page. */
  limit: number;
  /** Free-text search across customer name, phone, code, source and product. */
  search?: string;
  statusId?: string;
  sourceId?: string;
  productId?: string;
  /** Inclusive lower bound for next follow-up (unix seconds). */
  followUpFrom?: number;
  /** Exclusive upper bound for next follow-up (unix seconds). */
  followUpTo?: number;
  followUpPreset?: FollowUpPreset;
  /** Hide converted leads (default true to match the UI list). */
  excludeConverted: boolean;
  sortBy: LeadSortBy;
  sortOrder: LeadSortOrder;
}

/** Tenant-scoped list filter handed to the repository. */
export type LeadListFilter = ListLeadsQuery & { organizationId: string };

/** One product-interest line on the create payload. */
export interface LeadProductInput {
  productId: string;
  quantity: number;
}

/** Request body for creating a lead (staff). */
export interface CreateLeadInput {
  /** Customer name (1–255 characters). */
  customerName: string;
  /** Contact phone (max 20 characters). */
  phone: string;
  email?: string | null;
  address: string;
  leadSourceId: string;
  referrerName?: string | null;
  referrerPhone?: string | null;
  /** Defaults to the organization's default lead status when omitted. */
  leadStatusId?: string;
  products: LeadProductInput[];
  /** Defaults to the catalog MRP (sum of product lines) when omitted. */
  estimatedValue?: number;
  /** Unix seconds; also creates the first Scheduled follow-up row. */
  nextFollowUpAt?: number;
  initialNote?: string | null;
  assignedTo?: string;
}

/** Request body for editing a lead profile (all fields optional). */
export interface UpdateLeadInput {
  customerName?: string;
  phone?: string;
  email?: string | null;
  address?: string;
  leadSourceId?: string;
  referrerName?: string | null;
  referrerPhone?: string | null;
  initialNote?: string | null;
  estimatedValue?: number;
}

export interface LeadSourceRef {
  id: string;
  name: string;
}

export interface LeadStatusRef {
  id: string;
  name: string;
  color: string | null;
}

/** Row returned by GET /api/leads. */
export interface LeadListDto {
  id: string;
  code: string;
  customerName: string;
  phone: string;
  address: string;
  source: LeadSourceRef | null;
  productsSummary: string;
  estimatedValue: number;
  catalogMrp: number;
  nextFollowUpAt: number | null;
  status: LeadStatusRef | null;
  createdAt: number;
}

/** Paginated lead list (same envelope as the masters lists). */
export interface LeadListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: LeadListDto[];
}

export interface LeadStatusCount {
  id: string;
  name: string;
  count: number;
}

/** Payload returned by GET /api/leads/stats. */
export interface LeadStats {
  total: number;
  byStatus: LeadStatusCount[];
  missedFollowUps: number;
}

export interface LeadProductDto {
  id: string;
  productId: string;
  productName: string;
  productCode: string;
  quantity: number;
  unitMrp: number;
  lineMrp: number;
}

export interface LeadFollowUpDto {
  id: string;
  followUpTypeId: string | null;
  followUpTypeName: string | null;
  scheduledAt: number;
  status: string;
  callHappened: boolean | null;
  followUpResultId: string | null;
  followUpResultName: string | null;
  outcomeNotes: string | null;
  completedAt: number | null;
  createdAt: number;
}

export interface LeadLogDto {
  id: string;
  logType: string;
  message: string;
  metadata: Record<string, unknown> | null;
  performedBy: string | null;
  createdAt: number;
}

export interface LeadValueAdjustmentDto {
  id: string;
  catalogMrp: number;
  previousValue: number;
  newValue: number;
  discountPercent: number;
  reason: string | null;
  note: string | null;
  createdBy: string | null;
  createdAt: number;
}

/** Full lead detail returned by GET /api/leads/{id} and POST /api/leads. */
export interface LeadDetailDto {
  id: string;
  code: string;
  customerName: string;
  phone: string;
  email: string | null;
  address: string;
  source: LeadSourceRef | null;
  referrerName: string | null;
  referrerPhone: string | null;
  status: LeadStatusRef | null;
  lostReasonId: string | null;
  assignedTo: string | null;
  priorityId: string | null;
  catalogMrp: number;
  estimatedValue: number;
  initialNote: string | null;
  nextFollowUpAt: number | null;
  convertedCustomerId: string | null;
  convertedAt: number | null;
  origin: string;
  products: LeadProductDto[];
  openFollowUp: LeadFollowUpDto | null;
  followUps: LeadFollowUpDto[];
  logs: LeadLogDto[];
  /** Placeholder — empty until the quotations module lands. */
  quotations: unknown[];
  valueAdjustments: LeadValueAdjustmentDto[];
  createdAt: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// Zod schemas (runtime validation)
// ---------------------------------------------------------------------------

export const listLeadsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce.number().int().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
  search: z.string().optional(),
  statusId: z.string().uuid().optional(),
  sourceId: z.string().uuid().optional(),
  productId: z.string().uuid().optional(),
  followUpFrom: z.coerce.number().int().optional(),
  followUpTo: z.coerce.number().int().optional(),
  followUpPreset: z.enum(['today', 'yesterday', 'last_7', 'missed']).optional(),
  excludeConverted: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value !== 'false'),
  sortBy: z
    .enum(['createdAt', 'nextFollowUpAt', 'estimatedValue', 'customerName', 'code'])
    .default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const createLeadSchema: z.ZodType<CreateLeadInput> = z.object({
  customerName: z.string().min(1, 'Customer name is required').max(255),
  phone: z.string().min(1, 'Phone is required').max(20),
  email: z.string().email('A valid email is required').max(255).nullable().optional(),
  address: z.string().min(1, 'Address is required'),
  leadSourceId: z.string().uuid('A valid lead source is required'),
  referrerName: z.string().max(255).nullable().optional(),
  referrerPhone: z.string().max(20).nullable().optional(),
  leadStatusId: z.string().uuid().optional(),
  products: z
    .array(
      z.object({
        productId: z.string().uuid('A valid product id is required'),
        quantity: z.number().int().min(1, 'Quantity must be at least 1'),
      }),
    )
    .min(1, 'At least one product is required'),
  estimatedValue: z.number().min(0).optional(),
  nextFollowUpAt: z.number().int().min(0).optional(),
  initialNote: z.string().nullable().optional(),
  assignedTo: z.string().uuid().optional(),
});

export const updateLeadSchema: z.ZodType<UpdateLeadInput> = z.object({
  customerName: z.string().min(1).max(255).optional(),
  phone: z.string().min(1).max(20).optional(),
  email: z.string().email().max(255).nullable().optional(),
  address: z.string().min(1).optional(),
  leadSourceId: z.string().uuid().optional(),
  referrerName: z.string().max(255).nullable().optional(),
  referrerPhone: z.string().max(20).nullable().optional(),
  initialNote: z.string().nullable().optional(),
  estimatedValue: z.number().min(0).optional(),
});

export const leadIdParamsSchema = z.object({
  id: z.string().uuid('A valid lead id is required'),
});

/** Convenience barrel of all schemas used by the validation middleware. */
export const leadsSchemas = {
  list: listLeadsQuerySchema,
  create: createLeadSchema,
  update: updateLeadSchema,
  idParams: leadIdParamsSchema,
} as const;
