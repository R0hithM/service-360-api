import { z } from 'zod';
import type { PaymentStatus } from '../../models/entities/customer-service-request';

export type WorkStatus =
  | 'unassigned'
  | 'assigned'
  | 'in_progress'
  | 'work_completed'
  | 'cancelled';

export type WorkQueueTab =
  | 'all'
  | 'assigned'
  | 'pending_list'
  | 'pending_payment'
  | 'work_complete'
  | 'cancelled';

export type DatePreset =
  | 'all'
  | 'today'
  | 'tomorrow'
  | 'this_week'
  | 'last_7_days'
  | 'last_30_days'
  | 'custom';

export interface WorkQueueQuery {
  tab: WorkQueueTab;
  page: number;
  limit: number;
  sortBy?: 'default' | 'scheduledDate' | 'priority' | 'srNumber' | 'overdue' | 'settlementDelay' | 'amountDue';
  sortOrder?: 'asc' | 'desc';
  search?: string;
  priority?: string[];
  technicianId?: string[];
  serviceType?: string[];
  productCategoryId?: string[];
  warrantyType?: string[];
  customerKind?: 'all' | 'existing' | 'guest';
  datePreset: DatePreset;
  fromDate?: string;
  toDate?: string;
  area?: string;
  dueWindow?: 'all' | 'due_today' | 'upcoming' | 'overdue';
  overdueAgeBucket?: 'all' | '1_2_days' | '3_7_days' | '7_plus_days';
  paymentSubStatus?: 'all' | 'awaiting_approval' | 'customer_unpaid' | 'with_technician' | 'direct_office';
  paymentMode?: string;
  settlementDelayOverLimit?: boolean;
  settlementDelayLimitDays: number;
  settledFrom?: string;
  settledTo?: string;
  receivedBy?: string;
  cancelReason?: string;
  cancelledBy?: string;
}

export interface BulkAssignInput {
  serviceRequestIds: string[];
  technicianId: string;
  notes?: string;
}

export interface BulkRescheduleInput {
  serviceRequestIds: string[];
  scheduledDate: string;
  timeSlot: string;
  notes?: string;
}

export interface MarkPaymentReceivedInput {
  serviceRequestIds: string[];
  officeVerifiedCash?: number;
  shortfallReason?: string;
  notes?: string;
  nextServiceDates?: Array<{ serviceRequestId: string; nextServiceDate: string }>;
}

export interface ReopenServiceRequestInput {
  reason?: string;
}

export interface WorkQueueTransitionInput {
  targetWorkStatus: 'unassigned' | 'assigned' | 'work_completed';
  technicianId?: string;
  notes?: string;
}

export type ApprovalCollectionChannel =
  | 'amc_warranty_zero'
  | 'tech_handover'
  | 'direct_office'
  | 'mixed';

export interface ApproveAndSettleInput {
  serviceRequestId: string;
  collectionChannel: ApprovalCollectionChannel;
  officeVerifiedCash?: number;
  directOfficeAmount?: number;
  directOfficeMode?: string;
  directOfficeRef?: string;
  directOfficeReceived?: boolean;
  customerDueCollected?: number;
  shortfallReason?: string;
  notes?: string;
  saveInstalledImage?: boolean;
  selectedInstalledImageMediaId?: string | null;
  overrideInstalledImageUrl?: string | null;
  nextServiceDate: string;
}

export interface RejectApprovalInput {
  serviceRequestId: string;
  reason: string;
}

const csvOrArray = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((val) => {
    if (!val) return undefined;
    const raw = Array.isArray(val) ? val : val.split(',');
    const cleaned = raw.map((s) => s.trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : undefined;
  });

export const workQueueSchemas = {
  query: z.object({
    tab: z
      .enum([
        'all',
        'assigned',
        'pending_list',
        'pending_payment',
        'work_complete',
        'cancelled',
      ])
      .default('all'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(200).default(25),
    sortBy: z
      .enum([
        'default',
        'scheduledDate',
        'priority',
        'srNumber',
        'overdue',
        'settlementDelay',
        'amountDue',
      ])
      .optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
    search: z.string().trim().max(120).optional(),
    priority: csvOrArray,
    technicianId: csvOrArray,
    serviceType: csvOrArray,
    productCategoryId: csvOrArray,
    warrantyType: csvOrArray,
    customerKind: z.enum(['all', 'existing', 'guest']).optional().default('all'),
    datePreset: z
      .enum(['all', 'today', 'tomorrow', 'this_week', 'last_7_days', 'last_30_days', 'custom'])
      .default('all'),
    fromDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    toDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    area: z.string().trim().max(120).optional(),
    dueWindow: z.enum(['all', 'due_today', 'upcoming', 'overdue']).optional(),
    overdueAgeBucket: z.enum(['all', '1_2_days', '3_7_days', '7_plus_days']).optional(),
    paymentSubStatus: z.enum(['all', 'awaiting_approval', 'customer_unpaid', 'with_technician', 'direct_office']).optional(),
    paymentMode: z.string().trim().max(50).optional(),
    settlementDelayOverLimit: z
      .union([z.boolean(), z.string()])
      .optional()
      .transform((v) => v === true || v === 'true'),
    settlementDelayLimitDays: z.coerce.number().int().min(1).max(60).default(2),
    settledFrom: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    settledTo: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    receivedBy: z.string().trim().max(150).optional(),
    cancelReason: z.string().trim().max(200).optional(),
    cancelledBy: z.string().trim().max(150).optional(),
  }) as z.ZodType<WorkQueueQuery>,

  summaryQuery: z.object({
    settlementDelayLimitDays: z.coerce.number().int().min(1).max(60).default(2),
  }),

  bulkAssign: z.object({
    serviceRequestIds: z.array(z.string().uuid()).min(1).max(200),
    technicianId: z.string().uuid(),
    notes: z.string().trim().max(500).optional(),
  }) as z.ZodType<BulkAssignInput>,

  bulkReschedule: z.object({
    serviceRequestIds: z.array(z.string().uuid()).min(1).max(200),
    scheduledDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
    timeSlot: z.string().trim().min(1).max(50),
    notes: z.string().trim().max(500).optional(),
  }) as z.ZodType<BulkRescheduleInput>,

  markReceived: z.object({
    serviceRequestIds: z.array(z.string().uuid()).min(1).max(200),
    officeVerifiedCash: z.coerce.number().min(0).optional(),
    shortfallReason: z.string().trim().max(100).optional(),
    notes: z.string().trim().max(500).optional(),
    nextServiceDates: z
      .array(
        z.object({
          serviceRequestId: z.string().uuid(),
          nextServiceDate: z
            .string()
            .trim()
            .regex(/^\d{4}-\d{2}-\d{2}$/, 'Next service date must be in YYYY-MM-DD format'),
        }),
      )
      .optional(),
  }) as z.ZodType<MarkPaymentReceivedInput>,

  reopen: z.object({
    reason: z.string().trim().max(500).optional(),
  }) as z.ZodType<ReopenServiceRequestInput>,

  transition: z.object({
    targetWorkStatus: z.enum(['unassigned', 'assigned', 'work_completed']),
    technicianId: z.string().uuid().optional(),
    notes: z.string().trim().max(500).optional(),
  }) as z.ZodType<WorkQueueTransitionInput>,

  approve: z.object({
    serviceRequestId: z.string().uuid(),
    collectionChannel: z.enum(['amc_warranty_zero', 'tech_handover', 'direct_office', 'mixed']),
    officeVerifiedCash: z.coerce.number().min(0).optional().default(0),
    directOfficeAmount: z.coerce.number().min(0).optional().default(0),
    directOfficeMode: z.string().trim().max(50).optional(),
    directOfficeRef: z.string().trim().max(150).optional(),
    directOfficeReceived: z.boolean().optional(),
    customerDueCollected: z.coerce.number().min(0).optional().default(0),
    shortfallReason: z.string().trim().max(100).optional(),
    notes: z.string().trim().max(500).optional(),
    saveInstalledImage: z.boolean().optional(),
    selectedInstalledImageMediaId: z.string().uuid().optional().nullable(),
    overrideInstalledImageUrl: z.string().trim().max(2000).optional().nullable(),
    nextServiceDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Next service date must be in YYYY-MM-DD format'),
  }) as z.ZodType<ApproveAndSettleInput>,

  reject: z.object({
    serviceRequestId: z.string().uuid(),
    reason: z.string().trim().min(3).max(500),
  }) as z.ZodType<RejectApprovalInput>,
};

export type { PaymentStatus };
