import { z } from 'zod';
import {
  optionalTenDigitPhoneSchema,
  requiredTenDigitPhoneSchema,
} from '../../utils/phone.utils';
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
  /** Filter by assigned user (matches idx_leads_org_assigned). */
  assignedTo?: string;
  /** Filter by priority. */
  priorityId?: string;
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
  sourceType?: 'lead_source' | 'referral';
  leadSourceId?: string | null;
  referralId?: string | null;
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
  sourceType?: 'lead_source' | 'referral';
  leadSourceId?: string | null;
  referralId?: string | null;
  referrerName?: string | null;
  referrerPhone?: string | null;
  initialNote?: string | null;
  estimatedValue?: number;
  /** Assign/reassign the lead to an organization user (null unassigns). */
  assignedTo?: string | null;
  /** Set/clear the lead priority (null clears it). */
  priorityId?: string | null;
}

/** Request body for adding a product-interest line to a lead. */
export interface AddLeadProductInput {
  productId: string;
  quantity: number;
}

/** Request body for changing a product-line quantity. */
export interface UpdateLeadProductInput {
  quantity: number;
}

/** Request body for scheduling a follow-up on a lead. */
export interface ScheduleFollowUpInput {
  /** Unix seconds; also mirrors onto leads.next_follow_up_at. */
  scheduledAt: number;
  followUpTypeId?: string | null;
}

/** Request body for rescheduling the open Scheduled follow-up. */
export interface RescheduleFollowUpInput {
  scheduledAt: number;
}

/**
 * Request body for logging the outcome of the open Scheduled follow-up.
 * Completes the row, clears leads.next_follow_up_at and optionally moves the
 * lead to a new status.
 */
export interface FollowUpOutcomeInput {
  callHappened?: boolean;
  followUpResultId?: string | null;
  outcomeNotes?: string | null;
  /** Optional lead status change recorded together with the outcome. */
  newStatusId?: string | null;
  /** Required when newStatusId resolves to a "Lost" status. */
  lostReasonId?: string | null;
}

/** Request body for changing the lead status. */
export interface ChangeLeadStatusInput {
  statusId: string;
  /** Required when the target status is a "Lost" status. */
  lostReasonId?: string | null;
}

/** Request body for converting a lead (marks Won + records conversion). */
export interface ConvertLeadInput {
  /** Optional customer id once the customers module lands. */
  convertedCustomerId?: string | null;
  /** Optional status (typically Won) to move the lead to. */
  statusId?: string | null;
}

/** Request body for adding a note to the lead timeline. */
export interface AddLeadNoteInput {
  note: string;
}

/** Request body for negotiating the deal value with a reason. */
export interface CreateValueAdjustmentInput {
  newValue: number;
  /** e.g. Customer Budget Request, Competitive Match, Festival Offer, Bulk / Quantity Discount, Other. */
  reason?: string | null;
  note?: string | null;
}

export interface LeadSourceRef {
  id: string;
  name: string;
}

export interface LeadReferralRef {
  id: string;
  code: string;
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
  sourceType: 'lead_source' | 'referral';
  source: LeadSourceRef | null;
  referral: LeadReferralRef | null;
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
  performedByName?: string | null;
  createdAt: number;
}

/** Timeline log types allowed by the lead_logs CHECK constraint. */
export type LeadLogType =
  | 'system'
  | 'note'
  | 'call'
  | 'status_change'
  | 'product_change'
  | 'deal_value_change'
  | 'quotation'
  | 'follow_up'
  | 'conversion';

/** Query string for the paginated lead timeline (GET /api/leads/:id/logs). */
export interface ListLeadLogsQuery {
  /** Page number (1-based). */
  page: number;
  /** Number of records returned per page. */
  limit: number;
  /** Optional filter by timeline log type. */
  logType?: LeadLogType;
}

/** Paginated lead timeline (same envelope as the leads list). */
export interface LeadLogsResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: LeadLogDto[];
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
  sourceType: 'lead_source' | 'referral';
  source: LeadSourceRef | null;
  referral: LeadReferralRef | null;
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
  quotations: Array<{
    id: string;
    quotationNumber: string;
    amount: number;
    totalAmount: number;
    quoteDate: number;
    status: string;
    createdAt: number;
  }>;
  valueAdjustments: LeadValueAdjustmentDto[];
  createdAt: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// Zod schemas (runtime validation)
// ---------------------------------------------------------------------------

export const listLeadsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce.number().int().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().optional(),
    statusId: z.string().uuid().optional(),
    sourceId: z.string().uuid().optional(),
    productId: z.string().uuid().optional(),
    assignedTo: z.string().uuid().optional(),
    priorityId: z.string().uuid().optional(),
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
  })
  .strict();

/** Query for GET /api/leads/:id/logs. */
export const listLeadLogsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce.number().int().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
    logType: z
      .enum([
        'system',
        'note',
        'call',
        'status_change',
        'product_change',
        'deal_value_change',
        'quotation',
        'follow_up',
        'conversion',
      ])
      .optional(),
  })
  .strict();

export const createLeadSchema: z.ZodType<CreateLeadInput> = z
  .object({
    customerName: z.string().min(1, 'Customer name is required').max(255),
    phone: requiredTenDigitPhoneSchema('Phone'),
    email: z.string().email('A valid email is required').max(255).nullable().optional(),
    address: z.string().min(1, 'Address is required'),
    sourceType: z.enum(['lead_source', 'referral']).optional(),
    leadSourceId: z.string().uuid('A valid lead source is required').nullable().optional(),
    referralId: z.string().uuid('A valid referral is required').nullable().optional(),
    referrerName: z.string().max(255).nullable().optional(),
    referrerPhone: optionalTenDigitPhoneSchema('Referrer phone'),
    leadStatusId: z.string().uuid().optional(),
    products: z
      .array(
        z
          .object({
            productId: z.string().uuid('A valid product id is required'),
            quantity: z.number().int().min(1, 'Quantity must be at least 1'),
          })
          .strict(),
      )
      .min(1, 'At least one product is required'),
    estimatedValue: z.number().min(0).optional(),
    nextFollowUpAt: z.number().int().min(0).optional(),
    initialNote: z.string().nullable().optional(),
    assignedTo: z.string().uuid().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const type = value.sourceType ?? (value.referralId ? 'referral' : 'lead_source');
    if (type === 'referral' && !value.referralId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['referralId'],
        message: 'A valid referral is required when sourceType is referral',
      });
    } else if (type === 'lead_source' && !value.leadSourceId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['leadSourceId'],
        message: 'A valid lead source is required',
      });
    }
  }) as z.ZodType<CreateLeadInput>;

export const updateLeadSchema: z.ZodType<UpdateLeadInput> = z
  .object({
    customerName: z.string().min(1).max(255).optional(),
    phone: requiredTenDigitPhoneSchema('Phone').optional(),
    email: z.string().email().max(255).nullable().optional(),
    address: z.string().min(1).optional(),
    sourceType: z.enum(['lead_source', 'referral']).optional(),
    leadSourceId: z.string().uuid().nullable().optional(),
    referralId: z.string().uuid().nullable().optional(),
    referrerName: z.string().max(255).nullable().optional(),
    referrerPhone: optionalTenDigitPhoneSchema('Referrer phone'),
    initialNote: z.string().nullable().optional(),
    estimatedValue: z.number().min(0).optional(),
    assignedTo: z.string().uuid().nullable().optional(),
    priorityId: z.string().uuid().nullable().optional(),
  })
  .strict() as z.ZodType<UpdateLeadInput>;

export const addLeadProductSchema: z.ZodType<AddLeadProductInput> = z
  .object({
    productId: z.string().uuid('A valid product id is required'),
    quantity: z.number().int().min(1, 'Quantity must be at least 1'),
  })
  .strict() as z.ZodType<AddLeadProductInput>;

export const updateLeadProductSchema: z.ZodType<UpdateLeadProductInput> = z
  .object({
    quantity: z.number().int().min(1, 'Quantity must be at least 1'),
  })
  .strict() as z.ZodType<UpdateLeadProductInput>;

export const scheduleFollowUpSchema: z.ZodType<ScheduleFollowUpInput> = z
  .object({
    scheduledAt: z.number().int().min(0, 'scheduledAt is required (unix seconds)'),
    followUpTypeId: z.string().uuid().nullable().optional(),
  })
  .strict() as z.ZodType<ScheduleFollowUpInput>;

export const rescheduleFollowUpSchema: z.ZodType<RescheduleFollowUpInput> = z
  .object({
    scheduledAt: z.number().int().min(0, 'scheduledAt is required (unix seconds)'),
  })
  .strict() as z.ZodType<RescheduleFollowUpInput>;

export const followUpOutcomeSchema: z.ZodType<FollowUpOutcomeInput> = z
  .object({
    callHappened: z.boolean().optional(),
    followUpResultId: z.string().uuid().nullable().optional(),
    outcomeNotes: z.string().nullable().optional(),
    newStatusId: z.string().uuid().nullable().optional(),
    lostReasonId: z.string().uuid().nullable().optional(),
  })
  .strict() as z.ZodType<FollowUpOutcomeInput>;

export const changeLeadStatusSchema: z.ZodType<ChangeLeadStatusInput> = z
  .object({
    statusId: z.string().uuid('A valid lead status id is required'),
    lostReasonId: z.string().uuid().nullable().optional(),
  })
  .strict() as z.ZodType<ChangeLeadStatusInput>;

export const convertLeadSchema: z.ZodType<ConvertLeadInput> = z
  .object({
    convertedCustomerId: z.string().uuid().nullable().optional(),
    statusId: z.string().uuid().nullable().optional(),
  })
  .strict() as z.ZodType<ConvertLeadInput>;

export const addLeadNoteSchema: z.ZodType<AddLeadNoteInput> = z
  .object({
    note: z.string().min(1, 'Note text is required'),
  })
  .strict() as z.ZodType<AddLeadNoteInput>;

export const createValueAdjustmentSchema: z.ZodType<CreateValueAdjustmentInput> = z
  .object({
    newValue: z.number().min(0, 'New value must be at least 0'),
    reason: z.string().max(128).nullable().optional(),
    note: z.string().nullable().optional(),
  })
  .strict() as z.ZodType<CreateValueAdjustmentInput>;

export const leadIdParamsSchema = z
  .object({
    id: z.string().uuid('A valid lead id is required'),
  })
  .strict();

export const leadProductParamsSchema = z
  .object({
    id: z.string().uuid('A valid lead id is required'),
    lineId: z.string().uuid('A valid lead product line id is required'),
  })
  .strict();

export const followUpParamsSchema = z
  .object({
    id: z.string().uuid('A valid lead id is required'),
    followUpId: z.string().uuid('A valid follow-up id is required'),
  })
  .strict();

export const leadCodeParamsSchema = z
  .object({
    code: z.string().min(1, 'A lead code is required').max(50),
  })
  .strict();

/** Convenience barrel of all schemas used by the validation middleware. */
export const leadsSchemas = {
  list: listLeadsQuerySchema,
  create: createLeadSchema,
  update: updateLeadSchema,
  idParams: leadIdParamsSchema,
  addProduct: addLeadProductSchema,
  updateProduct: updateLeadProductSchema,
  productParams: leadProductParamsSchema,
  scheduleFollowUp: scheduleFollowUpSchema,
  rescheduleFollowUp: rescheduleFollowUpSchema,
  followUpOutcome: followUpOutcomeSchema,
  followUpParams: followUpParamsSchema,
  changeStatus: changeLeadStatusSchema,
  convert: convertLeadSchema,
  addNote: addLeadNoteSchema,
  valueAdjustment: createValueAdjustmentSchema,
  codeParams: leadCodeParamsSchema,
  listLogs: listLeadLogsQuerySchema,
} as const;
