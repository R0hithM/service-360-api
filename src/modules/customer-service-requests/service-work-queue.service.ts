import { type EntityManager, In, IsNull } from 'typeorm';
import { Container } from 'typedi';
import { MediaService } from '../media/media.service';
import { StaffNotificationService } from '../staff-portal/staff-notifications.service';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import {
  CustomerServiceRequest,
  type ApprovalStatus,
  type PaymentStatus,
} from '../../models/entities/customer-service-request';
import { CustomerProduct } from '../../models/entities/customer-product';
import { CustomerAmcContract } from '../../models/entities/customer-amc-contract';
import { AmcServiceVisit } from '../../models/entities/amc-service-visit';
import { CustomerWarrantyService } from '../../models/entities/customer-warranty-service';
import { Complaint } from '../../models/entities/complaint';
import {
  NextServiceDateHistory,
  type NextServiceDateChangeSource,
} from '../../models/entities/next-service-date-history';
import { DuePayment } from '../../models/entities/due-payment';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { ServiceRequestAuditLog } from '../../models/entities/service-request-audit-log';
import { StaffMember } from '../../models/entities/staff-member';
import { unixSeconds } from '../../utils/unix-time';
import type {
  ApproveAndSettleInput,
  BulkAssignInput,
  BulkRescheduleInput,
  DatePreset,
  MarkPaymentReceivedInput,
  RejectApprovalInput,
  ReopenServiceRequestInput,
  WorkQueueQuery,
  WorkQueueTransitionInput,
  WorkStatus,
} from './service-work-queue.schema';

export interface WorkQueueItemDto {
  id: string;
  srNumber: string;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  isGuest: boolean;
  complaintId?: string | null;
  complaintNumber?: string | null;
  serviceCategory: string;
  warrantyType: string;
  equipment: string | null;
  productCategoryId: string | null;
  productCategoryName: string | null;
  priority: string;
  scheduledDate: string;
  scheduledSlot: string;
  technicianId: string | null;
  technicianName: string | null;
  status: string;
  workStatus: WorkStatus;
  paymentStatus: PaymentStatus;
  approvalStatus: ApprovalStatus;
  city: string | null;
  pin: string | null;
  serviceLocation: string;
  totalCharges: number;
  amountDue: number;
  amountCollected: number;
  directOfficeAmount: number;
  cashHandedOver: number;
  officeVerifiedCash: number;
  cashShortfall: number;
  shortfallReason?: string | null;
  shortfallSettlementNotes?: string | null;
  paymentMode: string | null;
  collectedAt: number | null;
  settledAt: number | null;
  receivedBy: string | null;
  approvedAt: number | null;
  approvedBy: string | null;
  completedDate: string | null;
  closureTimestamp: number | null;
  completionNotes: string | null;
  cancellationReason: string | null;
  cancelledBy: string | null;
  overdue: boolean;
  overdueHours: number;
  overdueLabel: string | null;
  dueToday: boolean;
  upcoming: boolean;
  settlementDelayDays: number;
  isSettlementDelayed: boolean;
  createdDate: number;
}

export interface WorkQueueSummaryDto {
  cards: {
    active: number;
    pending: number;
    overdue: number;
    moneyWithTechnicians: number;
  };
  tabs: {
    all: number;
    assigned: number;
    pendingList: number;
    pendingPayment: number;
    workComplete: number;
    cancelled: number;
  };
}

export interface WorkQueueListResponseDto {
  items: WorkQueueItemDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface RawCsrRow {
  id: string;
  srNumber: string;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  isGuest?: boolean | null;
  complaintId?: string | null;
  complaintNumber?: string | null;
  serviceCategory: string;
  warrantyType: string;
  equipment: string | null;
  productCategoryId?: string | null;
  productCategoryName?: string | null;
  complaintRemarks?: string | null;
  priority: string;
  scheduledDate: string;
  scheduledSlot: string;
  technicianId: string | null;
  technicianName: string | null;
  status: string;
  paymentStatus: string | null;
  approvalStatus: string | null;
  city: string | null;
  pin: string | null;
  serviceLocation: string;
  totalCharges: number;
  amountDue: number;
  amountCollected: number;
  directOfficeAmount: number;
  cashHandedOver: number;
  officeVerifiedCash: number;
  cashShortfall: number;
  shortfallReason?: string | null;
  shortfallSettlementNotes?: string | null;
  paymentMode: string | null;
  collectedAt: number | null;
  settledAt: number | null;
  receivedBy: string | null;
  approvedAt: number | null;
  approvedBy: string | null;
  completedDate: string | null;
  completionNotes: string | null;
  closureTimestamp: number | null;
  cancellationReason: string | null;
  cancelledBy: string | null;
  createdDate: number;
}

function toIstIsoDate(unixSec: number): string {
  const ist = new Date((unixSec + 19800) * 1000);
  return ist.toISOString().slice(0, 10);
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function mapDbStatusToWorkStatus(dbStatus: string): WorkStatus {
  switch (dbStatus) {
    case 'Scheduled':
      return 'unassigned';
    case 'Assigned':
      return 'assigned';
    case 'In Progress':
      return 'in_progress';
    case 'Completed':
      return 'work_completed';
    case 'Cancelled':
      return 'cancelled';
    default:
      return 'unassigned';
  }
}

export function deriveEffectivePaymentStatus(
  workStatus: WorkStatus,
  storedPaymentStatus: string | null,
  amountDue: number,
  amountCollected: number,
  cashHandedOver: number,
  officeVerifiedCash: number,
  approvalStatus: string | null = 'approved',
  directOfficeAmount: number = 0,
): PaymentStatus {
  if (workStatus !== 'work_completed') return 'not_applicable';
  if (
    storedPaymentStatus === 'awaiting_approval' ||
    storedPaymentStatus === 'customer_unpaid' ||
    storedPaymentStatus === 'with_technician' ||
    storedPaymentStatus === 'direct_office' ||
    storedPaymentStatus === 'settled'
  ) {
    return storedPaymentStatus;
  }
  if (amountDue > 0) return 'customer_unpaid';
  const techCollected = Math.max(0, amountCollected - directOfficeAmount);
  if (techCollected > 0 && Math.max(officeVerifiedCash, cashHandedOver) < techCollected) {
    return 'with_technician';
  }
  if (directOfficeAmount > 0 && approvalStatus === 'pending') return 'direct_office';
  if (approvalStatus === 'pending') return 'awaiting_approval';
  return amountCollected > 0 ? 'settled' : 'not_applicable';
}

export function isPendingApprovalItem(item: Pick<WorkQueueItemDto, 'workStatus' | 'approvalStatus' | 'paymentStatus'>): boolean {
  if (item.workStatus !== 'work_completed') return false;
  if (item.approvalStatus === 'approved') return false;
  return (
    item.approvalStatus === 'pending' ||
    item.paymentStatus === 'awaiting_approval' ||
    item.paymentStatus === 'with_technician' ||
    item.paymentStatus === 'customer_unpaid' ||
    item.paymentStatus === 'direct_office'
  );
}

export function isPendingListItem(
  item: Pick<WorkQueueItemDto, 'workStatus' | 'overdue' | 'overdueHours' | 'scheduledDate'>,
  todayIso: string,
): boolean {
  if (item.workStatus === 'unassigned') return true;
  if (item.workStatus !== 'assigned' && item.workStatus !== 'in_progress') return false;
  return item.overdue && (item.scheduledDate < todayIso || item.overdueHours >= 24);
}

/**
 * Parses slot end clock time (e.g. "Morning (09:00 - 12:00)", "14:00 - 16:00",
 * "02:30 PM - 04:30 PM") and returns IST epoch seconds for slot end on `scheduledDate`.
 */
export function parseSlotEndIstSec(scheduledDate: string, slot: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate)) return Number.MAX_SAFE_INTEGER;
  const s = (slot || '').trim();
  // Match 12h or 24h range end: "... - HH:MM (AM|PM)?"
  const rangeMatch = s.match(/-\s*(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  let hour = 23;
  let minute = 59;

  if (rangeMatch) {
    hour = Number(rangeMatch[1]);
    minute = Number(rangeMatch[2]);
    const meridiem = rangeMatch[3]?.toUpperCase();
    if (meridiem === 'PM' && hour < 12) hour += 12;
    if (meridiem === 'AM' && hour === 12) hour = 0;
  } else {
    const lower = s.toLowerCase();
    if (lower.includes('morning')) {
      hour = 12;
      minute = 0;
    } else if (lower.includes('afternoon')) {
      hour = 16;
      minute = 0;
    } else if (lower.includes('evening')) {
      hour = 19;
      minute = 0;
    }
  }

  const hh = String(Math.min(23, Math.max(0, hour))).padStart(2, '0');
  const mm = String(Math.min(59, Math.max(0, minute))).padStart(2, '0');
  return Math.floor(new Date(`${scheduledDate}T${hh}:${mm}:00+05:30`).getTime() / 1000);
}

export function formatOverdueLabel(overdueHours: number): string {
  if (overdueHours < 24) {
    const hrs = Math.max(1, Math.round(overdueHours));
    return `${hrs} ${hrs === 1 ? 'hour' : 'hours'} overdue`;
  }
  const days = Math.max(1, Math.floor(overdueHours / 24));
  return `${days} ${days === 1 ? 'day' : 'days'} overdue`;
}

export function enrichWorkQueueRow(
  row: RawCsrRow,
  nowSec: number,
  todayIso: string,
  settlementDelayLimitDays: number,
): WorkQueueItemDto {
  const workStatus = mapDbStatusToWorkStatus(row.status);
  const effectiveWorkStatus: WorkStatus =
    workStatus === 'unassigned' && row.technicianId ? 'assigned' : workStatus;

  const approvalStatus: ApprovalStatus =
    row.approvalStatus === 'pending' || row.approvalStatus === 'rejected'
      ? row.approvalStatus
      : 'approved';

  const paymentStatus = deriveEffectivePaymentStatus(
    effectiveWorkStatus,
    row.paymentStatus,
    Number(row.amountDue || 0),
    Number(row.amountCollected || 0),
    Number(row.cashHandedOver || 0),
    Number(row.officeVerifiedCash || 0),
    approvalStatus,
    Number(row.directOfficeAmount || 0),
  );

  const isPendingWork =
    effectiveWorkStatus === 'unassigned' ||
    effectiveWorkStatus === 'assigned' ||
    effectiveWorkStatus === 'in_progress';

  const slotEndSec = parseSlotEndIstSec(row.scheduledDate, row.scheduledSlot);
  const overdue =
    (effectiveWorkStatus === 'unassigned' || effectiveWorkStatus === 'assigned') &&
    slotEndSec < nowSec;
  const overdueHours = overdue ? Math.max(1, Math.round((nowSec - slotEndSec) / 3600)) : 0;
  const overdueLabel = overdue ? formatOverdueLabel(overdueHours) : null;

  const dueToday = isPendingWork && row.scheduledDate === todayIso && !overdue;
  const upcoming = isPendingWork && row.scheduledDate > todayIso;

  let settlementDelayDays = 0;
  if (
    effectiveWorkStatus === 'work_completed' &&
    (approvalStatus === 'pending' ||
      paymentStatus === 'awaiting_approval' ||
      paymentStatus === 'customer_unpaid' ||
      paymentStatus === 'with_technician' ||
      paymentStatus === 'direct_office')
  ) {
    const completedEpoch =
      row.closureTimestamp ??
      (row.completedDate && /^\d{4}-\d{2}-\d{2}$/.test(row.completedDate)
        ? Math.floor(new Date(`${row.completedDate}T18:00:00+05:30`).getTime() / 1000)
        : row.createdDate);
    settlementDelayDays = Math.max(0, Math.floor((nowSec - completedEpoch) / 86400));
  }

  const remarkCatMatch = !row.productCategoryName && row.complaintRemarks
    ? row.complaintRemarks.match(/Product Category:\s*([^\r\n]+)/i)
    : null;
  const resolvedProductCategoryName =
    row.productCategoryName ?? (remarkCatMatch ? remarkCatMatch[1].trim() || null : null);

  return {
    id: row.id,
    srNumber: row.srNumber,
    customerId: row.customerId,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    isGuest: Boolean(row.isGuest),
    complaintId: row.complaintId ?? null,
    complaintNumber: row.complaintNumber ?? null,
    serviceCategory: row.serviceCategory,
    warrantyType: row.warrantyType,
    equipment: row.equipment,
    productCategoryId: row.productCategoryId ?? null,
    productCategoryName: resolvedProductCategoryName,
    priority: row.priority,
    scheduledDate: row.scheduledDate,
    scheduledSlot: row.scheduledSlot,
    technicianId: row.technicianId,
    technicianName: row.technicianName,
    status: row.status,
    workStatus: effectiveWorkStatus,
    paymentStatus,
    approvalStatus,
    city: row.city,
    pin: row.pin,
    serviceLocation: row.serviceLocation,
    totalCharges: Number(row.totalCharges || 0),
    amountDue: Number(row.amountDue || 0),
    amountCollected: Number(row.amountCollected || 0),
    directOfficeAmount: Number(row.directOfficeAmount || 0),
    cashHandedOver: Number(row.cashHandedOver || 0),
    officeVerifiedCash: Number(row.officeVerifiedCash || 0),
    cashShortfall: Number(row.cashShortfall || 0),
    shortfallReason: row.shortfallReason ?? null,
    shortfallSettlementNotes: row.shortfallSettlementNotes ?? null,
    paymentMode: row.paymentMode,
    collectedAt: row.collectedAt ? Number(row.collectedAt) : null,
    settledAt: row.settledAt ? Number(row.settledAt) : null,
    receivedBy: row.receivedBy,
    approvedAt: row.approvedAt ? Number(row.approvedAt) : null,
    approvedBy: row.approvedBy,
    completedDate: row.completedDate,
    closureTimestamp: row.closureTimestamp ? Number(row.closureTimestamp) : null,
    completionNotes: row.completionNotes,
    cancellationReason: row.cancellationReason,
    cancelledBy: row.cancelledBy,
    overdue,
    overdueHours,
    overdueLabel,
    dueToday,
    upcoming,
    settlementDelayDays,
    isSettlementDelayed: settlementDelayDays > settlementDelayLimitDays,
    createdDate: Number(row.createdDate),
  };
}

function resolveDatePresetBounds(
  preset: DatePreset,
  todayIso: string,
  customFrom?: string,
  customTo?: string,
): { fromIso: string | null; toIso: string | null } {
  switch (preset) {
    case 'today':
      return { fromIso: todayIso, toIso: todayIso };
    case 'tomorrow': {
      const tom = addDaysIso(todayIso, 1);
      return { fromIso: tom, toIso: tom };
    }
    case 'this_week': {
      const d = new Date(`${todayIso}T00:00:00Z`);
      const day = d.getUTCDay();
      const diff = day === 0 ? -6 : 1 - day;
      d.setUTCDate(d.getUTCDate() + diff);
      const start = d.toISOString().slice(0, 10);
      return { fromIso: start, toIso: addDaysIso(start, 6) };
    }
    case 'last_7_days':
      return { fromIso: addDaysIso(todayIso, -6), toIso: todayIso };
    case 'last_30_days':
      return { fromIso: addDaysIso(todayIso, -29), toIso: todayIso };
    case 'custom':
      return { fromIso: customFrom ?? null, toIso: customTo ?? null };
    case 'all':
    default:
      return { fromIso: null, toIso: null };
  }
}

export class ServiceWorkQueueService {
  static async resolveActor(
    organizationId: string,
    userId?: string,
    fallbackEmail?: string,
  ): Promise<{ actorName: string; isAccountsOrAdmin: boolean }> {
    if (!userId) {
      return { actorName: fallbackEmail ?? 'System', isAccountsOrAdmin: false };
    }
    const rows = (await dbConfig.query(
      `SELECT
         u.full_name AS "fullName",
         r.name AS "roleName",
         COALESCE(r.is_system, FALSE) AS "isSystem",
         EXISTS (
           SELECT 1
           FROM role_permissions rp
           INNER JOIN permissions p ON p.permission_id = rp.permission_id
           WHERE rp.role_id = u.role_id
             AND p.code IN ('view_ledger', 'approve_expenses', 'manage_roles')
         ) OR EXISTS (
           SELECT 1
           FROM user_permissions up
           INNER JOIN permissions p ON p.permission_id = up.permission_id
           WHERE up.user_id = u.user_id
             AND p.code IN ('view_ledger', 'approve_expenses', 'manage_roles')
         ) AS "hasFinancePerm"
       FROM users u
       LEFT JOIN roles r ON r.role_id = u.role_id
       WHERE u.organization_id = $1 AND u.user_id = $2
       LIMIT 1`,
      [organizationId, userId],
    )) as Array<{
      fullName: string;
      roleName: string | null;
      isSystem: boolean;
      hasFinancePerm: boolean;
    }>;

    const row = rows[0];
    if (!row) {
      return { actorName: fallbackEmail ?? 'User', isAccountsOrAdmin: false };
    }
    const actorName = row.fullName || fallbackEmail || 'User';
    const roleLower = (row.roleName ?? '').toLowerCase();
    const isAccountsOrAdmin =
      Boolean(row.isSystem) ||
      Boolean(row.hasFinancePerm) ||
      roleLower.includes('admin') ||
      roleLower.includes('owner') ||
      roleLower.includes('account') ||
      roleLower.includes('finance') ||
      roleLower.includes('manager');

    return { actorName, isAccountsOrAdmin };
  }

  private static async loadAllOrganizationRequests(organizationId: string): Promise<RawCsrRow[]> {
    return (await dbConfig.query(
      `SELECT
         csr.service_request_id AS id,
         csr.request_number AS "srNumber",
         csr.customer_id AS "customerId",
         COALESCE(c.name, 'Customer') AS "customerName",
         c.phone AS "customerPhone",
         COALESCE(c.is_guest, FALSE) AS "isGuest",
         COALESCE(NULLIF(TRIM(csr.service_category), ''), 'Service') AS "serviceCategory",
         COALESCE(NULLIF(TRIM(csr.service_type), ''), 'Paid Service') AS "warrantyType",
         cp.product_name AS equipment,
         pc.product_category_id AS "productCategoryId",
         pc.name AS "productCategoryName",
         COALESCE(cmp.remarks, csr.complaint_remarks) AS "complaintRemarks",
         cmp.complaint_id AS "complaintId",
         cmp.complaint_number AS "complaintNumber",
         COALESCE(NULLIF(TRIM(csr.priority), ''), 'Medium') AS priority,
         csr.scheduled_date AS "scheduledDate",
         COALESCE(NULLIF(TRIM(csr.time_slot), ''), '09:00 - 18:00') AS "scheduledSlot",
         csr.technician_id AS "technicianId",
         csr.technician_name AS "technicianName",
         csr.status,
         csr.payment_status AS "paymentStatus",
         COALESCE(csr.approval_status, 'approved') AS "approvalStatus",
         c.city,
         c.pincode AS pin,
         csr.service_location AS "serviceLocation",
         COALESCE(csr.total_charges, 0)::numeric AS "totalCharges",
         COALESCE(csr.customer_balance_due, 0)::numeric AS "amountDue",
         COALESCE(csr.customer_paid_amount, 0)::numeric AS "amountCollected",
         COALESCE(csr.direct_office_amount, 0)::numeric AS "directOfficeAmount",
         COALESCE(csr.cash_handed_over, 0)::numeric AS "cashHandedOver",
         COALESCE(csr.office_verified_cash, 0)::numeric AS "officeVerifiedCash",
         COALESCE(csr.cash_shortfall, 0)::numeric AS "cashShortfall",
         csr.shortfall_reason AS "shortfallReason",
         csr.shortfall_settlement_notes AS "shortfallSettlementNotes",
         csr.payment_mode AS "paymentMode",
         csr.collected_at AS "collectedAt",
         csr.settled_at AS "settledAt",
         csr.received_by AS "receivedBy",
         csr.approved_at AS "approvedAt",
         csr.approved_by AS "approvedBy",
         csr.completed_date AS "completedDate",
         csr.completion_notes AS "completionNotes",
         csr.closure_timestamp AS "closureTimestamp",
         csr.cancellation_reason AS "cancellationReason",
         csr.cancelled_by AS "cancelledBy",
         csr.created_date AS "createdDate"
       FROM customer_service_requests csr
       LEFT JOIN customers c ON c.customer_id = csr.customer_id
       LEFT JOIN customer_products cp ON cp.customer_product_id = csr.customer_product_id
       LEFT JOIN products p ON p.product_id = cp.product_id
       LEFT JOIN product_categories pc ON pc.product_category_id = COALESCE(csr.product_category_id, cp.category_id, p.category_id)
       LEFT JOIN LATERAL (
         SELECT complaint_id, complaint_number, remarks
         FROM complaints
         WHERE organization_id = csr.organization_id
           AND service_request_id = csr.service_request_id
           AND is_deleted = FALSE
         ORDER BY created_date DESC
         LIMIT 1
       ) cmp ON TRUE
       WHERE csr.organization_id = $1 AND csr.is_deleted = FALSE`,
      [organizationId],
    )) as RawCsrRow[];
  }

  static async getSummary(
    organizationId: string,
    settlementDelayLimitDays: number = 2,
  ): Promise<WorkQueueSummaryDto> {
    const nowSec = unixSeconds();
    const todayIso = toIstIsoDate(nowSec);
    const rawRows = await this.loadAllOrganizationRequests(organizationId);
    const enriched = rawRows.map((r) =>
      enrichWorkQueueRow(r, nowSec, todayIso, settlementDelayLimitDays),
    );

    let assigned = 0;
    let pendingList = 0;
    let pendingPayment = 0;
    let workComplete = 0;
    let cancelled = 0;
    let overdue = 0;
    let moneyWithTechnicians = 0;

    for (const item of enriched) {
      if (item.overdue) overdue += 1;
      if (isPendingListItem(item, todayIso)) {
        pendingList += 1;
      } else if (item.workStatus === 'assigned' || item.workStatus === 'in_progress') {
        assigned += 1;
      } else if (item.workStatus === 'work_completed') {
        if (isPendingApprovalItem(item)) {
          pendingPayment += 1;
          const techHeld = Math.max(
            0,
            item.amountCollected -
              item.directOfficeAmount -
              Math.max(item.officeVerifiedCash, item.cashHandedOver),
          );
          moneyWithTechnicians += techHeld;
        } else {
          workComplete += 1;
        }
      } else if (item.workStatus === 'cancelled') {
        cancelled += 1;
      }
    }

    return {
      cards: {
        active: assigned,
        pending: pendingList,
        overdue,
        moneyWithTechnicians: Math.round(moneyWithTechnicians),
      },
      tabs: {
        all: enriched.length,
        assigned,
        pendingList,
        pendingPayment,
        workComplete,
        cancelled,
      },
    };
  }

  static async list(
    organizationId: string,
    query: WorkQueueQuery,
  ): Promise<WorkQueueListResponseDto> {
    const nowSec = unixSeconds();
    const todayIso = toIstIsoDate(nowSec);
    const rawRows = await this.loadAllOrganizationRequests(organizationId);
    let items = rawRows.map((r) =>
      enrichWorkQueueRow(r, nowSec, todayIso, query.settlementDelayLimitDays),
    );

    // 1. Tab filter
    items = items.filter((item) => {
      switch (query.tab) {
        case 'assigned':
          return (
            (item.workStatus === 'assigned' || item.workStatus === 'in_progress') &&
            !isPendingListItem(item, todayIso)
          );
        case 'pending_list':
          return isPendingListItem(item, todayIso);
        case 'pending_payment':
          return isPendingApprovalItem(item);
        case 'work_complete':
          return item.workStatus === 'work_completed' && !isPendingApprovalItem(item);
        case 'cancelled':
          return item.workStatus === 'cancelled';
        case 'all':
        default:
          return true;
      }
    });

    // 2. Common filters (7)
    if (query.search) {
      const q = query.search.trim().toLowerCase();
      items = items.filter((item) =>
        [
          item.srNumber,
          item.complaintNumber ?? '',
          item.customerName,
          item.customerPhone ?? '',
          item.technicianName ?? '',
          item.equipment ?? '',
          item.productCategoryName ?? '',
          item.serviceCategory,
        ].some((val) => val.toLowerCase().includes(q)),
      );
    }
    if (query.priority?.length) {
      const set = new Set(query.priority.map((p) => p.toLowerCase()));
      items = items.filter((i) => set.has(i.priority.toLowerCase()));
    }
    if (query.technicianId?.length) {
      const includeUnassigned = query.technicianId.includes('unassigned');
      const idSet = new Set(query.technicianId.filter((id) => id !== 'unassigned'));
      items = items.filter(
        (i) =>
          (includeUnassigned && !i.technicianId) ||
          (i.technicianId ? idSet.has(i.technicianId) : false),
      );
    }
    if (query.serviceType?.length) {
      const set = new Set(query.serviceType.map((s) => s.toLowerCase()));
      items = items.filter((i) => set.has(i.serviceCategory.toLowerCase()));
    }
    if (query.productCategoryId?.length) {
      const idSet = new Set(query.productCategoryId);
      const nameSet = new Set<string>();
      if (dbConfig.isInitialized) {
        const catRows = (await dbConfig
          .query(
            `SELECT name FROM product_categories
             WHERE organization_id = $1 AND product_category_id = ANY($2::uuid[])`,
            [organizationId, query.productCategoryId],
          )
          .catch(() => [])) as Array<{ name: string | null }>;
        for (const r of catRows) {
          if (r.name) nameSet.add(r.name.trim().toLowerCase());
        }
      }
      items = items.filter((i) => {
        if (i.productCategoryId && idSet.has(i.productCategoryId)) return true;
        if (i.productCategoryName && nameSet.has(i.productCategoryName.trim().toLowerCase())) {
          return true;
        }
        return false;
      });
    }
    if (query.warrantyType?.length) {
      const set = new Set(query.warrantyType.map((w) => w.toLowerCase()));
      items = items.filter((i) => set.has(i.warrantyType.toLowerCase()));
    }
    if (query.customerKind === 'existing') {
      items = items.filter((i) => !i.isGuest);
    } else if (query.customerKind === 'guest') {
      items = items.filter((i) => i.isGuest);
    }
    const { fromIso, toIso } = resolveDatePresetBounds(
      query.datePreset,
      todayIso,
      query.fromDate,
      query.toDate,
    );
    if (fromIso) items = items.filter((i) => i.scheduledDate >= fromIso);
    if (toIso) items = items.filter((i) => i.scheduledDate <= toIso);
    if (query.area) {
      const a = query.area.toLowerCase();
      items = items.filter(
        (i) =>
          (i.city ?? '').toLowerCase().includes(a) ||
          (i.pin ?? '').toLowerCase().includes(a) ||
          i.serviceLocation.toLowerCase().includes(a),
      );
    }

    // 3. Tab-specific extra filters
    if (query.dueWindow && query.dueWindow !== 'all') {
      items = items.filter((i) => {
        if (query.dueWindow === 'due_today') return i.dueToday;
        if (query.dueWindow === 'upcoming') return i.upcoming;
        if (query.dueWindow === 'overdue') return i.overdue;
        return true;
      });
    }
    if (query.overdueAgeBucket && query.overdueAgeBucket !== 'all') {
      items = items.filter((i) => {
        const days = i.overdueHours / 24;
        if (query.overdueAgeBucket === '1_2_days') return days <= 2;
        if (query.overdueAgeBucket === '3_7_days') return days > 2 && days <= 7;
        if (query.overdueAgeBucket === '7_plus_days') return days > 7;
        return true;
      });
    }
    if (query.paymentSubStatus && query.paymentSubStatus !== 'all') {
      items = items.filter((i) => i.paymentStatus === query.paymentSubStatus);
    }
    if (query.paymentMode && query.paymentMode !== 'all') {
      const pm = query.paymentMode.toLowerCase();
      items = items.filter((i) => (i.paymentMode ?? '').toLowerCase() === pm);
    }
    if (query.settlementDelayOverLimit) {
      items = items.filter((i) => i.isSettlementDelayed);
    }
    if (query.settledFrom || query.settledTo) {
      items = items.filter((i) => {
        if (!i.settledAt) return false;
        const settledIso = toIstIsoDate(i.settledAt);
        if (query.settledFrom && settledIso < query.settledFrom) return false;
        if (query.settledTo && settledIso > query.settledTo) return false;
        return true;
      });
    }
    if (query.receivedBy) {
      const rb = query.receivedBy.toLowerCase();
      items = items.filter((i) => (i.receivedBy ?? '').toLowerCase().includes(rb));
    }
    if (query.cancelReason) {
      const cr = query.cancelReason.toLowerCase();
      items = items.filter((i) => (i.cancellationReason ?? '').toLowerCase().includes(cr));
    }
    if (query.cancelledBy) {
      const cb = query.cancelledBy.toLowerCase();
      items = items.filter((i) => (i.cancelledBy ?? '').toLowerCase().includes(cb));
    }

    // 4. Sorting
    const prioWeight: Record<string, number> = { Critical: 4, High: 3, Medium: 2, Low: 1 };
    const sortBy = query.sortBy ?? 'default';
    const dir = query.sortOrder === 'desc' ? -1 : 1;

    items.sort((a, b) => {
      if (sortBy === 'default') {
        if (query.tab === 'pending_list') return b.overdueHours - a.overdueHours || a.scheduledDate.localeCompare(b.scheduledDate);
        if (query.tab === 'assigned') {
          return a.scheduledDate.localeCompare(b.scheduledDate);
        }
        if (query.tab === 'pending_payment') {
          return (
            (a.completedDate ?? '').localeCompare(b.completedDate ?? '') ||
            b.settlementDelayDays - a.settlementDelayDays
          );
        }
        return b.createdDate - a.createdDate;
      }
      if (sortBy === 'scheduledDate') return a.scheduledDate.localeCompare(b.scheduledDate) * dir;
      if (sortBy === 'srNumber') return a.srNumber.localeCompare(b.srNumber) * dir;
      if (sortBy === 'priority') {
        return ((prioWeight[a.priority] ?? 0) - (prioWeight[b.priority] ?? 0)) * dir;
      }
      if (sortBy === 'overdue') return (a.overdueHours - b.overdueHours) * dir;
      if (sortBy === 'settlementDelay') {
        return (a.settlementDelayDays - b.settlementDelayDays) * dir;
      }
      if (sortBy === 'amountDue') return (a.amountDue - b.amountDue) * dir;
      return (a.createdDate - b.createdDate) * dir;
    });

    const total = items.length;
    const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);
    const offset = (query.page - 1) * query.limit;

    return {
      items: items.slice(offset, offset + query.limit),
      total,
      page: query.page,
      limit: query.limit,
      totalPages,
    };
  }

  static async bulkAssign(
    organizationId: string,
    input: BulkAssignInput,
    actorUserId?: string,
    actorName?: string,
  ): Promise<{ updatedCount: number }> {
    const now = unixSeconds();
    const staff = await dbConfig.getRepository(StaffMember).findOne({
      where: {
        organizationId,
        staffMemberId: input.technicianId,
        isActive: true,
        isDeleted: false,
      },
    });
    if (!staff) {
      throw new ApiError('WorkQueue.bulkAssign', 'Selected technician not found or inactive');
    }

    let updatedCount = 0;
    // Service calls newly given to this technician; notified once, after commit.
    const newlyAssignedIds: string[] = [];
    await dbConfig.transaction(async (manager) => {
      const repo = manager.getRepository(CustomerServiceRequest);
      const auditRepo = manager.getRepository(ServiceRequestAuditLog);
      const rows = await repo.find({
        where: {
          organizationId,
          serviceRequestId: In(input.serviceRequestIds),
          isDeleted: false,
        },
      });

      for (const row of rows) {
        if (row.status === 'Completed' || row.status === 'Cancelled') continue;
        const prev = row.technicianName ? `${row.status} (${row.technicianName})` : row.status;
        if (row.technicianId !== staff.staffMemberId) {
          newlyAssignedIds.push(row.serviceRequestId);
        }
        row.technicianId = staff.staffMemberId;
        row.technicianName = staff.name;
        if (row.status === 'Scheduled') {
          row.status = 'Assigned';
        }
        row.updatedBy = actorUserId ?? null;
        row.updatedDate = now;
        await repo.save(row);

        await auditRepo.save(
          auditRepo.create({
            organizationId,
            serviceRequestId: row.serviceRequestId,
            action: prev.includes('(') ? 'REASSIGN_TECHNICIAN' : 'ASSIGN_TECHNICIAN',
            fromStatus: prev,
            toStatus: `${row.status} (${staff.name})`,
            notes: input.notes ?? null,
            actorUserId: actorUserId ?? null,
            actorName: actorName ?? null,
            createdDate: now,
          }),
        );
        updatedCount += 1;
      }
    });

    if (newlyAssignedIds.length > 0) {
      void StaffNotificationService.loadSummaries(organizationId, newlyAssignedIds)
        .then((services) =>
          StaffNotificationService.notifyAssigned({
            organizationId,
            technicianId: staff.staffMemberId,
            actorUserId: actorUserId ?? null,
            services,
          }),
        )
        .catch(() => undefined);
    }

    return { updatedCount };
  }

  static async bulkReschedule(
    organizationId: string,
    input: BulkRescheduleInput,
    actorUserId?: string,
    actorName?: string,
  ): Promise<{ updatedCount: number }> {
    const now = unixSeconds();
    let updatedCount = 0;

    await dbConfig.transaction(async (manager) => {
      const repo = manager.getRepository(CustomerServiceRequest);
      const auditRepo = manager.getRepository(ServiceRequestAuditLog);
      const rows = await repo.find({
        where: {
          organizationId,
          serviceRequestId: In(input.serviceRequestIds),
          isDeleted: false,
        },
      });

      for (const row of rows) {
        if (row.status === 'Completed' || row.status === 'Cancelled') continue;
        const prevSlot = `${row.scheduledDate} ${row.timeSlot}`;
        row.scheduledDate = input.scheduledDate;
        row.timeSlot = input.timeSlot;
        row.updatedBy = actorUserId ?? null;
        row.updatedDate = now;
        await repo.save(row);

        await auditRepo.save(
          auditRepo.create({
            organizationId,
            serviceRequestId: row.serviceRequestId,
            action: 'RESCHEDULE',
            fromStatus: prevSlot,
            toStatus: `${input.scheduledDate} ${input.timeSlot}`,
            notes: input.notes ?? null,
            actorUserId: actorUserId ?? null,
            actorName: actorName ?? null,
            createdDate: now,
          }),
        );
        updatedCount += 1;
      }
    });

    return { updatedCount };
  }

  static async markPaymentReceived(
    organizationId: string,
    input: MarkPaymentReceivedInput,
    actorUserId?: string,
    actorName?: string,
  ): Promise<{ settledCount: number }> {
    const scope = 'WorkQueue.markPaymentReceived';
    const now = unixSeconds();
    let settledCount = 0;

    await dbConfig.transaction(async (manager) => {
      const repo = manager.getRepository(CustomerServiceRequest);
      const auditRepo = manager.getRepository(ServiceRequestAuditLog);
      const invRepo = manager.getRepository(Invoice);
      const payRepo = manager.getRepository(InvoicePayment);
      const dueRepo = manager.getRepository(DuePayment);
      const cpRepo = manager.getRepository(CustomerProduct);

      const rows = await repo.find({
        where: {
          organizationId,
          serviceRequestId: In(input.serviceRequestIds),
          isDeleted: false,
        },
        order: { createdDate: 'ASC', serviceRequestId: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });

      const eligibleRows = rows.filter(
        (r) => r.status === 'Completed' && r.approvalStatus !== 'approved',
      );

      const nextDateMap = new Map<string, string>();
      for (const entry of input.nextServiceDates ?? []) {
        if (entry?.serviceRequestId && /^\d{4}-\d{2}-\d{2}$/.test(String(entry.nextServiceDate || '').trim())) {
          nextDateMap.set(entry.serviceRequestId, String(entry.nextServiceDate).trim());
        }
      }
      for (const er of eligibleRows) {
        if (er.customerProductId && !nextDateMap.has(er.serviceRequestId)) {
          throw new ApiError(
            scope,
            `Next Service Date is required for ${er.requestNumber || er.serviceRequestId}`,
            400,
          );
        }
      }

      const totalBatchTechCollected = eligibleRows.reduce(
        (sum, r) =>
          sum + Math.max(0, Number(r.customerPaidAmount ?? 0) - Number(r.directOfficeAmount ?? 0)),
        0,
      );
      let remainingVerifiedToAllocate =
        input.officeVerifiedCash !== undefined
          ? Math.min(Math.max(0, Number(input.officeVerifiedCash)), totalBatchTechCollected)
          : null;

      for (const row of eligibleRows) {
        const prevPaymentStatus = row.paymentStatus ?? 'with_technician';
        const techCollected = Math.max(
          0,
          Number(row.customerPaidAmount ?? 0) - Number(row.directOfficeAmount ?? 0),
        );
        const alreadyVerified = Math.max(
          Number(row.officeVerifiedCash ?? 0),
          Number(row.cashHandedOver ?? 0),
        );

        let verifiedForRow: number;
        if (remainingVerifiedToAllocate !== null) {
          verifiedForRow = Math.min(techCollected, remainingVerifiedToAllocate);
          remainingVerifiedToAllocate = Math.max(0, remainingVerifiedToAllocate - verifiedForRow);
        } else {
          verifiedForRow = Math.max(techCollected, alreadyVerified);
        }
        const shortfallForRow = Math.max(0, techCollected - verifiedForRow);
        const custDueForRow = Math.max(0, Number(row.customerBalanceDue ?? 0));

        row.cashHandedOver = verifiedForRow;
        row.officeVerifiedCash = verifiedForRow;
        row.cashShortfall = shortfallForRow;
        row.shortfallReason =
          shortfallForRow > 0 ? input.shortfallReason?.trim() || 'Technician Retention' : null;
        row.shortfallSettlementNotes = shortfallForRow > 0 ? input.notes?.trim() || null : null;
        if (input.notes?.trim()) {
          row.verificationNotes = input.notes.trim();
        }
        row.paymentStatus =
          shortfallForRow > 0
            ? 'with_technician'
            : custDueForRow > 0
              ? 'customer_unpaid'
              : Number(row.customerPaidAmount ?? 0) > 0
                ? 'settled'
                : 'not_applicable';
        row.approvalStatus = 'approved';
        row.approvedAt = now;
        row.approvedBy = actorName ?? 'Accounts';
        row.approvedById = actorUserId ?? null;
        if (shortfallForRow === 0 && custDueForRow === 0) {
          row.settledAt = now;
          row.receivedBy = actorName ?? 'Accounts';
          row.receivedById = actorUserId ?? null;
        }
        row.updatedBy = actorUserId ?? null;
        row.updatedDate = now;
        const rowNextDate = nextDateMap.get(row.serviceRequestId) ?? null;
        if (rowNextDate) {
          row.nextServiceDate = rowNextDate;
        }
        await repo.save(row);

        if (row.invoiceId) {
          const inv = await invRepo.findOne({
            where: { organizationId, invoiceId: row.invoiceId, isDeleted: false },
          });
          if (inv) {
            const paidAmt = Number(row.customerPaidAmount ?? inv.amountPaid ?? 0);
            inv.amountPaid = paidAmt;
            inv.balanceDue = custDueForRow;
            inv.status =
              custDueForRow === 0 ? 'Paid' : paidAmt > 0 ? 'Partially Paid' : inv.status;
            inv.updatedDate = now;
            inv.updatedBy = actorUserId ?? null;
            await invRepo.save(inv);

            if (paidAmt > 0) {
              const existingPayment = await payRepo.findOne({
                where: { organizationId, invoiceId: inv.invoiceId, isReversed: false },
              });
              if (!existingPayment) {
                await payRepo.save(
                  payRepo.create({
                    organizationId,
                    invoiceId: inv.invoiceId,
                    customerId: row.customerId,
                    paymentMode: row.paymentMode || 'Cash',
                    amount: paidAmt,
                    paymentDate: row.collectedAt || now,
                    referenceNo: row.paymentReference || null,
                    paymentSource: 'service_closure',
                    isReversed: false,
                    notes: `Office bulk settlement for ${row.requestNumber}`,
                    createdBy: actorUserId ?? null,
                    createdDate: now,
                  }),
                );
              }
            }

            const dueRow = await dueRepo.findOne({
              where: { organizationId, invoiceId: inv.invoiceId },
            });
            if (dueRow) {
              dueRow.paidAmount = paidAmt;
              dueRow.outstandingAmount = custDueForRow;
              dueRow.status =
                custDueForRow === 0 ? 'Settled' : paidAmt > 0 ? 'Partially Paid' : 'Pending';
              dueRow.updatedDate = now;
              await dueRepo.save(dueRow);
            } else if (custDueForRow > 0 && row.customerId) {
              const dueDateEpoch =
                typeof inv.dueDate === 'number' && Number.isFinite(inv.dueDate)
                  ? inv.dueDate
                  : now + 7 * 86400;
              await dueRepo.save(
                dueRepo.create({
                  organizationId,
                  invoiceId: inv.invoiceId,
                  customerId: row.customerId,
                  customerName: inv.customerName || 'Customer',
                  customerPhone: inv.customerPhone || null,
                  invoiceCategory: 'Service Booking',
                  revenueStream: 'service',
                  productCategoryId: row.productCategoryId ?? null,
                  originalAmount: Number(inv.grandTotal ?? row.totalCharges ?? 0),
                  paidAmount: paidAmt,
                  outstandingAmount: custDueForRow,
                  dueDate: dueDateEpoch,
                  status: paidAmt > 0 ? 'Partially Paid' : 'Pending',
                  notes: input.notes || inv.notes || null,
                  isDeleted: false,
                  createdDate: now,
                  updatedDate: now,
                  createdBy: actorUserId ?? null,
                  updatedBy: actorUserId ?? null,
                }),
              );
            }
          }
        }

        const isInstallation = row.serviceCategory?.trim().toLowerCase() === 'installation';
        if (row.customerProductId) {
          const cp = await cpRepo.findOne({
            where: { organizationId, customerProductId: row.customerProductId, isDeleted: false },
          });
          if (cp) {
            if (isInstallation) {
              cp.installationStatus = 'Completed';
              const regDone =
                (cp.registrationStatus || (cp.serialNumber ? 'Completed' : 'Pending')) ===
                'Completed';
              cp.status = regDone ? 'Completed' : 'Pending Registration';
            } else {
              const completedIso = (row.completedDate || row.scheduledDate || '').slice(0, 10);
              if (/^\d{4}-\d{2}-\d{2}$/.test(completedIso)) {
                cp.lastCompletedServiceDate = completedIso;
              }
            }
            const catLower = (row.serviceCategory || '').trim().toLowerCase();
            const isAmcService =
              !isInstallation &&
              (catLower.includes('amc') || (row.serviceType || '').trim().toUpperCase() === 'AMC');
            const isWarrantyService =
              !isInstallation &&
              (catLower.includes('warranty') || (row.serviceType || '').trim().toUpperCase() === 'WARRANTY');
            if (isAmcService) {
              await ServiceWorkQueueService.completeNextAmcVisitAndSyncContract(manager, {
                organizationId,
                row,
                nextServiceDate: rowNextDate ?? null,
                completedByFallback: actorName ?? 'Accounts',
                actorUserId: actorUserId ?? null,
                now,
              });
            } else if (isWarrantyService) {
              await ServiceWorkQueueService.completeNextWarrantyVisit(manager, {
                organizationId,
                row,
                completedByFallback: actorName ?? 'Accounts',
                actorUserId: actorUserId ?? null,
                now,
              });
            }
            await ServiceWorkQueueService.autoResolveLinkedComplaint(
              manager,
              organizationId,
              row,
              actorUserId ?? null,
              now,
              'Bulk Office Approval',
            );
            if (rowNextDate) {
              const prevNext = cp.nextServiceDate ?? null;
              cp.nextServiceDate = rowNextDate;
              cp.nextServiceDateUpdatedAt = now;
              cp.nextServiceDateUpdatedBy = actorName ?? 'Accounts';

              await manager.getRepository(NextServiceDateHistory).save(
                manager.getRepository(NextServiceDateHistory).create({
                  organizationId,
                  customerId: row.customerId,
                  customerProductId: cp.customerProductId,
                  serviceRequestId: row.serviceRequestId,
                  amcContractId: null,
                  serviceCategory: isInstallation
                    ? 'Warranty'
                    : catLower.includes('amc')
                      ? 'AMC'
                      : catLower.includes('warranty')
                        ? 'Warranty'
                        : 'Paid',
                  previousDate: prevNext,
                  newDate: rowNextDate,
                  changeSource: isInstallation ? 'INSTALLATION_APPROVAL' : 'BULK_APPROVAL',
                  reason: `Set during bulk technician handover & approval (${row.requestNumber})`,
                  changedBy: actorName ?? 'Accounts',
                  changedById: actorUserId ?? null,
                  changedAt: now,
                }),
              );
            }
            cp.updatedBy = actorUserId ?? null;
            cp.updatedDate = now;
            await cpRepo.save(cp);
          }
        }

        await auditRepo.save(
          auditRepo.create({
            organizationId,
            serviceRequestId: row.serviceRequestId,
            action: shortfallForRow > 0 ? 'PARTIAL_HANDOVER_VERIFIED' : 'PAYMENT_SETTLED',
            fromStatus: prevPaymentStatus,
            toStatus: row.paymentStatus,
            notes:
              input.notes ??
              `Technician handover ₹${verifiedForRow} of ₹${techCollected} verified by ${actorName ?? 'Accounts'}${shortfallForRow > 0 ? ` (Pending staff submission: ₹${shortfallForRow})` : ''}`,
            actorUserId: actorUserId ?? null,
            actorName: actorName ?? null,
            createdDate: now,
          }),
        );
        settledCount += 1;
      }
    });

    return { settledCount };
  }

  static async approveAndSettle(
    organizationId: string,
    input: ApproveAndSettleInput,
    actorUserId?: string,
    actorName?: string,
  ): Promise<{ id: string; approvalStatus: ApprovalStatus; paymentStatus: PaymentStatus }> {
    const scope = 'WorkQueue.approveAndSettle';
    const now = unixSeconds();

    return dbConfig.transaction(async (manager) => {
      const repo = manager.getRepository(CustomerServiceRequest);
      const auditRepo = manager.getRepository(ServiceRequestAuditLog);
      const row = await repo.findOne({
        where: {
          organizationId,
          serviceRequestId: input.serviceRequestId,
          isDeleted: false,
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) {
        throw new ApiError(scope, 'Service request not found');
      }
      if (row.status !== 'Completed') {
        throw new ApiError(scope, 'Only completed service requests can be verified & approved');
      }
      if (row.approvalStatus === 'approved') {
        throw new ApiError(scope, 'Service request is already approved', 409);
      }

      const prevState = `${row.approvalStatus ?? 'pending'}:${row.paymentStatus ?? 'awaiting_approval'}`;
      const totalBill = Number(row.totalCharges ?? 0);
      const prevDirect = Number(row.directOfficeAmount ?? 0);
      const prevPaidTotal = Number(row.customerPaidAmount ?? 0);
      const prevTechCollected = Math.max(0, prevPaidTotal - prevDirect);

      let nextApproval: ApprovalStatus = 'approved';
      let nextPayment: PaymentStatus = 'settled';
      let auditNote = input.notes ?? '';

      if (input.collectionChannel === 'amc_warranty_zero') {
        if (totalBill > 0 && Number(row.customerBalanceDue ?? 0) > 0) {
          throw new ApiError(scope, 'Cannot approve as ₹0 AMC/Warranty when bill has an outstanding balance');
        }
        row.paymentStatus = 'not_applicable';
        row.approvalStatus = 'approved';
        row.approvedAt = now;
        row.approvedBy = actorName ?? 'Office Staff';
        row.approvedById = actorUserId ?? null;
        nextPayment = 'not_applicable';
        auditNote = input.notes || 'AMC / Warranty work verified & approved by office';
      } else if (
        input.collectionChannel === 'direct_office' &&
        input.directOfficeReceived === false
      ) {
        const unreceivedAmount = Math.max(
          prevDirect,
          Number(input.directOfficeAmount ?? 0),
          prevPaidTotal,
        );
        row.directOfficeAmount = 0;
        row.officeVerifiedCash = 0;
        row.cashHandedOver = 0;
        row.cashShortfall = unreceivedAmount;
        row.shortfallReason =
          input.shortfallReason?.trim() || 'Direct Office Payment Not Received';
        row.shortfallSettlementNotes = input.notes?.trim() || null;
        if (input.directOfficeMode) row.paymentMode = input.directOfficeMode;
        if (input.directOfficeRef) row.paymentReference = input.directOfficeRef;

        nextApproval = 'approved';
        row.approvalStatus = 'approved';
        row.approvedAt = now;
        row.approvedBy = actorName ?? 'Office Staff';
        row.approvedById = actorUserId ?? null;
        nextPayment = 'with_technician';
        auditNote =
          input.notes ||
          `Direct office payment of ₹${unreceivedAmount} marked NOT RECEIVED — moved to Staff Submissions Pending`;
      } else {
        const officeVerifiedCash = Math.max(0, Number(input.officeVerifiedCash ?? 0));
        const directOfficeAdd = Math.max(0, Number(input.directOfficeAmount ?? 0));
        const customerDueCollected = Math.max(0, Number(input.customerDueCollected ?? 0));

        if (officeVerifiedCash > prevTechCollected && prevTechCollected > 0) {
          throw new ApiError(
            scope,
            `Office verified handover (₹${officeVerifiedCash}) cannot exceed technician collected amount (₹${prevTechCollected})`,
          );
        }

        const techShortfall = Math.max(0, prevTechCollected - officeVerifiedCash);
        if (techShortfall > 0 && !input.shortfallReason?.trim()) {
          throw new ApiError(
            scope,
            `Shortfall reason is required when technician hands over ₹${officeVerifiedCash} against ₹${prevTechCollected} collected`,
          );
        }

        const newDirectTotal =
          input.collectionChannel === 'direct_office' && prevTechCollected === 0
            ? (directOfficeAdd > 0 ? directOfficeAdd : prevDirect)
            : prevDirect + directOfficeAdd;

        const newPaidTotal = Math.min(
          totalBill > 0 ? totalBill : prevTechCollected + newDirectTotal + customerDueCollected,
          prevTechCollected + newDirectTotal + customerDueCollected,
        );
        const newBalanceDue = Math.max(0, totalBill - newPaidTotal);

        row.directOfficeAmount = newDirectTotal;
        row.customerPaidAmount = newPaidTotal;
        row.customerBalanceDue = newBalanceDue;
        row.cashHandedOver = officeVerifiedCash;
        row.officeVerifiedCash = officeVerifiedCash;
        row.cashShortfall = techShortfall;
        row.shortfallReason = techShortfall > 0 ? (input.shortfallReason ?? 'Technician Retention') : null;
        row.shortfallSettlementNotes = techShortfall > 0 ? (input.notes ?? null) : null;

        if (directOfficeAdd > 0 || input.collectionChannel === 'direct_office') {
          if (input.directOfficeMode) row.paymentMode = input.directOfficeMode;
          if (input.directOfficeRef) row.paymentReference = input.directOfficeRef;
        }

        nextApproval = 'approved';
        row.approvalStatus = 'approved';
        row.approvedAt = now;
        row.approvedBy = actorName ?? 'Office Staff';
        row.approvedById = actorUserId ?? null;

        if (newBalanceDue > 0) {
          nextPayment = 'customer_unpaid';
          row.paymentStatus = 'customer_unpaid';
        } else {
          nextPayment = 'settled';
          row.paymentStatus = 'settled';
          row.settledAt = now;
          row.receivedBy = actorName ?? 'Office Staff';
          row.receivedById = actorUserId ?? null;
        }

        if (row.invoiceId) {
          const invRepo = manager.getRepository(Invoice);
          const inv = await invRepo.findOne({ where: { organizationId, invoiceId: row.invoiceId } });
          if (inv) {
            inv.amountPaid = newPaidTotal;
            inv.balanceDue = newBalanceDue;
            inv.status = newBalanceDue === 0 ? 'Paid' : newPaidTotal > 0 ? 'Partially Paid' : inv.status;
            inv.updatedDate = now;
            inv.updatedBy = actorUserId ?? null;
            await invRepo.save(inv);

            const deltaPaid = Math.max(0, newPaidTotal - prevPaidTotal);
            if (deltaPaid > 0) {
              const payRepo = manager.getRepository(InvoicePayment);
              await payRepo.save(
                payRepo.create({
                  organizationId,
                  invoiceId: inv.invoiceId,
                  customerId: row.customerId,
                  paymentMode: input.directOfficeMode || row.paymentMode || 'Cash',
                  amount: deltaPaid,
                  paymentDate: now,
                  referenceNo: input.directOfficeRef || null,
                  paymentSource: 'service_closure',
                  isReversed: false,
                  notes: `Office settlement for ${row.requestNumber}`,
                  createdBy: actorUserId ?? null,
                  createdDate: now,
                }),
              );
            }

            const dueRepo = manager.getRepository(DuePayment);
            const dueRow = await dueRepo.findOne({
              where: { organizationId, invoiceId: inv.invoiceId },
            });
            if (dueRow) {
              dueRow.paidAmount = newPaidTotal;
              dueRow.outstandingAmount = newBalanceDue;
              dueRow.status = newBalanceDue === 0 ? 'Settled' : newPaidTotal > 0 ? 'Partially Paid' : 'Pending';
              dueRow.updatedDate = now;
              await dueRepo.save(dueRow);
            } else if (newBalanceDue > 0 && row.customerId) {
              const dueDateEpoch =
                typeof inv.dueDate === 'number' && Number.isFinite(inv.dueDate)
                  ? inv.dueDate
                  : now + 7 * 86400;
              await dueRepo.save(
                dueRepo.create({
                  organizationId,
                  invoiceId: inv.invoiceId,
                  customerId: row.customerId,
                  customerName: inv.customerName || 'Customer',
                  customerPhone: inv.customerPhone || null,
                  invoiceCategory: 'Service Booking',
                  revenueStream: 'service',
                  productCategoryId: row.productCategoryId ?? null,
                  originalAmount: Number(inv.grandTotal ?? totalBill),
                  paidAmount: newPaidTotal,
                  outstandingAmount: newBalanceDue,
                  dueDate: dueDateEpoch,
                  status: newPaidTotal > 0 ? 'Partially Paid' : 'Pending',
                  notes: input.notes || inv.notes || null,
                  isDeleted: false,
                  createdDate: now,
                  updatedDate: now,
                  createdBy: actorUserId ?? null,
                  updatedBy: actorUserId ?? null,
                }),
              );
            }
          }
        }

        auditNote =
          input.notes ||
          `Office verified: Tech handover ₹${officeVerifiedCash}, Direct office ₹${newDirectTotal}, Shortfall ₹${techShortfall}, Customer due ₹${newBalanceDue}`;
      }

      row.updatedBy = actorUserId ?? null;
      if (nextApproval === 'approved') {
        row.nextServiceDate = input.nextServiceDate;
      }
      if (row.completionNotes && /Cash Handover:/i.test(row.completionNotes)) {
        const latestCollected = Number(row.customerPaidAmount || 0);
        const latestHandedOver = Number(row.cashHandedOver || 0);
        const latestVerified = Number(row.officeVerifiedCash || 0);
        const latestShortfall = Number(row.cashShortfall || 0);
        const latestReason = row.shortfallReason || 'Unspecified';
        const syncedHandoverLine =
          latestShortfall > 0
            ? `Cash Handover: Collected ₹${latestCollected.toLocaleString('en-IN')}, Handed over ₹${latestHandedOver.toLocaleString('en-IN')}, Office Verified: ₹${latestVerified.toLocaleString('en-IN')} (Total Shortfall: ₹${latestShortfall.toLocaleString('en-IN')}, Reason: ${latestReason}).`
            : `Cash Handover: 100% matched (₹${latestVerified.toLocaleString('en-IN')} verified & received in office cash drawer).`;
        row.completionNotes = row.completionNotes.replace(
          /Cash Handover:[^\n|]*/i,
          syncedHandoverLine,
        );
      }
      row.verificationNotes = input.notes?.trim() || row.verificationNotes || null;
      row.updatedBy = actorUserId ?? null;
      row.updatedDate = now;
      await repo.save(row);

      const isInstallation = row.serviceCategory?.trim().toLowerCase() === 'installation';
      if (nextApproval === 'approved' && row.customerProductId) {
        const cpRepo = manager.getRepository(CustomerProduct);
        const cp = await cpRepo.findOne({
          where: { organizationId, customerProductId: row.customerProductId, isDeleted: false },
        });
        if (cp) {
          if (isInstallation) {
            cp.installationStatus = 'Completed';
            const regDone = (cp.registrationStatus || (cp.serialNumber ? 'Completed' : 'Pending')) === 'Completed';
            cp.status = regDone ? 'Completed' : 'Pending Registration';
            if (input.saveInstalledImage) {
              if (input.overrideInstalledImageUrl) {
                cp.installedImageUrl = input.overrideInstalledImageUrl;
              } else {
                const completeMedia = await Container.get(MediaService).list(
                  organizationId,
                  'service_request_complete',
                  row.serviceRequestId,
                );
                let chosenMedia: (typeof completeMedia)[number] | undefined = completeMedia[0];
                if (input.selectedInstalledImageMediaId) {
                  chosenMedia = completeMedia.find(
                    (m) => m.mediaId === input.selectedInstalledImageMediaId,
                  );
                  if (!chosenMedia) {
                    throw new ApiError(
                      scope,
                      'Selected installed product image was not found for this service request',
                      400,
                    );
                  }
                }
                if (chosenMedia?.url) {
                  cp.installedImageUrl = chosenMedia.url;
                }
              }
            }
          } else {
            const completedIso = (row.completedDate || row.scheduledDate || '').slice(0, 10);
            if (/^\d{4}-\d{2}-\d{2}$/.test(completedIso)) {
              cp.lastCompletedServiceDate = completedIso;
            }
          }

          const prevNextDate = cp.nextServiceDate ?? null;
          cp.nextServiceDate = input.nextServiceDate;
          cp.nextServiceDateUpdatedAt = now;
          cp.nextServiceDateUpdatedBy = actorName ?? 'Office Staff';
          cp.updatedBy = actorUserId ?? null;
          cp.updatedDate = now;
          await cpRepo.save(cp);

          const catLower = (row.serviceCategory || '').trim().toLowerCase();
          const isAmcService =
            !isInstallation &&
            (catLower.includes('amc') || (row.serviceType || '').trim().toUpperCase() === 'AMC');
          const isWarrantyService =
            !isInstallation &&
            (catLower.includes('warranty') || (row.serviceType || '').trim().toUpperCase() === 'WARRANTY');
          if (isAmcService) {
            await ServiceWorkQueueService.completeNextAmcVisitAndSyncContract(manager, {
              organizationId,
              row,
              nextServiceDate: input.nextServiceDate ?? null,
              completedByFallback: actorName ?? 'Office Staff',
              actorUserId: actorUserId ?? null,
              now,
            });
          } else if (isWarrantyService) {
            await ServiceWorkQueueService.completeNextWarrantyVisit(manager, {
              organizationId,
              row,
              completedByFallback: actorName ?? 'Office Staff',
              actorUserId: actorUserId ?? null,
              now,
            });
          }
          await ServiceWorkQueueService.autoResolveLinkedComplaint(
            manager,
            organizationId,
            row,
            actorUserId ?? null,
            now,
            'Office Approval',
          );

          await manager.getRepository(NextServiceDateHistory).save(
            manager.getRepository(NextServiceDateHistory).create({
              organizationId,
              customerId: row.customerId,
              customerProductId: cp.customerProductId,
              serviceRequestId: row.serviceRequestId,
              amcContractId: null,
              serviceCategory: isInstallation
                ? 'Warranty'
                : catLower.includes('amc')
                  ? 'AMC'
                  : catLower.includes('warranty')
                    ? 'Warranty'
                    : 'Paid',
              previousDate: prevNextDate,
              newDate: input.nextServiceDate,
              changeSource: (isInstallation
                ? 'INSTALLATION_APPROVAL'
                : 'SERVICE_APPROVAL') as NextServiceDateChangeSource,
              reason: `Set during service approval (${row.requestNumber})`,
              changedBy: actorName ?? 'Office Staff',
              changedById: actorUserId ?? null,
              changedAt: now,
            }),
          );
        }
      }

      await auditRepo.save(
        auditRepo.create({
          organizationId,
          serviceRequestId: row.serviceRequestId,
          action: nextApproval === 'approved' ? 'WORK_APPROVED_AND_SETTLED' : 'PARTIAL_HANDOVER_VERIFIED',
          fromStatus: prevState,
          toStatus: `${nextApproval}:${nextPayment}`,
          notes: auditNote,
          actorUserId: actorUserId ?? null,
          actorName: actorName ?? null,
          createdDate: now,
        }),
      );

      return {
        id: row.serviceRequestId,
        approvalStatus: nextApproval,
        paymentStatus: nextPayment,
      };
    });
  }

  static async rejectToAssigned(
    organizationId: string,
    input: RejectApprovalInput,
    actorUserId?: string,
    actorName?: string,
  ): Promise<{ id: string; status: string }> {
    const scope = 'WorkQueue.rejectToAssigned';
    const now = unixSeconds();

    return dbConfig.transaction(async (manager) => {
      const repo = manager.getRepository(CustomerServiceRequest);
      const auditRepo = manager.getRepository(ServiceRequestAuditLog);
      const row = await repo.findOne({
        where: {
          organizationId,
          serviceRequestId: input.serviceRequestId,
          isDeleted: false,
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) {
        throw new ApiError(scope, 'Service request not found');
      }
      if (row.status !== 'Completed') {
        throw new ApiError(scope, 'Only completed requests in Pending Approval can be sent back');
      }
      if (row.approvalStatus === 'approved') {
        throw new ApiError(scope, 'Approved service requests cannot be rejected back to Assigned', 409);
      }

      row.status = 'Assigned';
      row.approvalStatus = 'rejected';
      row.paymentStatus = 'not_applicable';
      row.completedDate = null;
      row.closureTimestamp = null;
      row.updatedBy = actorUserId ?? null;
      row.updatedDate = now;
      await repo.save(row);

      await auditRepo.save(
        auditRepo.create({
          organizationId,
          serviceRequestId: row.serviceRequestId,
          action: 'WORK_REJECTED_TO_ASSIGNED',
          fromStatus: 'Completed (Pending Approval)',
          toStatus: 'Assigned',
          notes: input.reason,
          actorUserId: actorUserId ?? null,
          actorName: actorName ?? null,
          createdDate: now,
        }),
      );

      return { id: row.serviceRequestId, status: row.status };
    });
  }

  static async reopen(
    organizationId: string,
    serviceRequestId: string,
    input: ReopenServiceRequestInput,
    actorUserId?: string,
    actorName?: string,
  ): Promise<{ id: string; status: string }> {
    const now = unixSeconds();
    const repo = dbConfig.getRepository(CustomerServiceRequest);
    const auditRepo = dbConfig.getRepository(ServiceRequestAuditLog);
    const row = await repo.findOne({
      where: { organizationId, serviceRequestId, isDeleted: false },
    });
    if (!row) {
      throw new ApiError('WorkQueue.reopen', 'Service request not found');
    }
    if (row.status !== 'Completed' && row.status !== 'Cancelled') {
      throw new ApiError('WorkQueue.reopen', 'Only completed or cancelled calls can be reopened');
    }
    if (row.approvalStatus === 'approved' && row.status === 'Completed') {
      throw new ApiError(
        'WorkQueue.reopen',
        'Approved service calls are permanently locked and cannot be reopened',
        409
      );
    }

    const prevStatus = row.status;
    row.status = row.technicianId ? 'Assigned' : 'Scheduled';
    row.paymentStatus = 'not_applicable';
    row.completedDate = null;
    row.updatedBy = actorUserId ?? null;
    row.updatedDate = now;
    await repo.save(row);

    await auditRepo.save(
      auditRepo.create({
        organizationId,
        serviceRequestId: row.serviceRequestId,
        action: 'REOPEN_SERVICE_CALL',
        fromStatus: prevStatus,
        toStatus: row.status,
        notes: input.reason ?? 'Reopened from Work Queue',
        actorUserId: actorUserId ?? null,
        actorName: actorName ?? null,
        createdDate: now,
      }),
    );

    return { id: row.serviceRequestId, status: row.status };
  }

  static async transitionStatus(
    organizationId: string,
    serviceRequestId: string,
    input: WorkQueueTransitionInput,
    actorUserId?: string,
    actorName?: string,
  ): Promise<{ id: string; status: string }> {
    const now = unixSeconds();
    const repo = dbConfig.getRepository(CustomerServiceRequest);
    const auditRepo = dbConfig.getRepository(ServiceRequestAuditLog);
    const row = await repo.findOne({
      where: { organizationId, serviceRequestId, isDeleted: false },
    });
    if (!row) {
      throw new ApiError('WorkQueue.transition', 'Service request not found');
    }
    if (row.approvalStatus === 'approved' && row.status === 'Completed') {
      throw new ApiError(
        'WorkQueue.transition',
        'Approved service calls are permanently locked and cannot be transitioned',
        409
      );
    }

    const prevStatus = row.status;
    if (input.targetWorkStatus === 'unassigned') {
      row.status = 'Scheduled';
      row.technicianId = null;
      row.technicianName = null;
      row.paymentStatus = 'not_applicable';
    } else if (input.targetWorkStatus === 'assigned') {
      if (input.technicianId) {
        const staff = await dbConfig.getRepository(StaffMember).findOne({
          where: { organizationId, staffMemberId: input.technicianId, isDeleted: false },
        });
        if (staff) {
          row.technicianId = staff.staffMemberId;
          row.technicianName = staff.name;
        }
      }
      if (!row.technicianId) {
        throw new ApiError('WorkQueue.transition', 'Select a technician to move to Assigned');
      }
      row.status = 'Assigned';
      row.paymentStatus = 'not_applicable';
    } else if (input.targetWorkStatus === 'work_completed') {
      row.status = 'Completed';
      row.completedDate = toIstIsoDate(now);
      row.completedBy = actorName ?? 'Office';
      row.closureTimestamp = now;
      if (Number(row.customerBalanceDue || 0) > 0) {
        row.paymentStatus = 'customer_unpaid';
      } else if (
        Number(row.customerPaidAmount || 0) > 0 &&
        Math.max(Number(row.officeVerifiedCash || 0), Number(row.cashHandedOver || 0)) <
          Number(row.customerPaidAmount || 0)
      ) {
        row.paymentStatus = 'with_technician';
      } else {
        row.paymentStatus = Number(row.customerPaidAmount || 0) > 0 ? 'settled' : 'not_applicable';
      }
    }

    row.updatedBy = actorUserId ?? null;
    row.updatedDate = now;
    await repo.save(row);

    await auditRepo.save(
      auditRepo.create({
        organizationId,
        serviceRequestId: row.serviceRequestId,
        action: 'STATUS_TRANSITION',
        fromStatus: prevStatus,
        toStatus: row.status,
        notes: input.notes ?? null,
        actorUserId: actorUserId ?? null,
        actorName: actorName ?? null,
        createdDate: now,
      }),
    );

    return { id: row.serviceRequestId, status: row.status };
  }

  static async completeNextAmcVisitAndSyncContract(
    manager: EntityManager,
    params: {
      organizationId: string;
      row: CustomerServiceRequest;
      nextServiceDate: string | null;
      completedByFallback: string;
      actorUserId: string | null;
      now: number;
    },
  ): Promise<void> {
    const { organizationId, row, nextServiceDate, completedByFallback, actorUserId, now } = params;
    if (!row.customerProductId) return;

    const visitRepo = manager.getRepository(AmcServiceVisit);
    const contractRepo = manager.getRepository(CustomerAmcContract);

    const effectiveServiceDate = (
      row.completedDate ||
      row.scheduledDate ||
      toIstIsoDate(now)
    ).slice(0, 10);

    // 1. Check if this service request is already linked to an AMC visit (idempotent)
    let targetVisit = await visitRepo.findOne({
      where: {
        organizationId,
        serviceRequestId: row.serviceRequestId,
        isDeleted: false,
      },
      lock: { mode: 'pessimistic_write' },
    });

    // 2. Otherwise locate the active/expiring/scheduled contract covering the product/date
    let targetContract: CustomerAmcContract | null = null;
    if (targetVisit) {
      targetContract = await contractRepo.findOne({
        where: {
          organizationId,
          amcContractId: targetVisit.amcContractId,
          isDeleted: false,
        },
        lock: { mode: 'pessimistic_write' },
      });
    } else {
      targetContract = await contractRepo
        .createQueryBuilder('c')
        .where('c.organization_id = :organizationId', { organizationId })
        .andWhere('c.customer_product_id = :customerProductId', {
          customerProductId: row.customerProductId,
        })
        .andWhere('c.is_deleted = FALSE')
        .andWhere("COALESCE(c.status, '') IN ('Active', 'Expiring', 'Scheduled')")
        .andWhere('(c.start_date IS NULL OR LEFT(c.start_date, 10) <= :effectiveServiceDate)', {
          effectiveServiceDate,
        })
        .andWhere('(c.end_date IS NULL OR LEFT(c.end_date, 10) >= :effectiveServiceDate)', {
          effectiveServiceDate,
        })
        .orderBy("CASE WHEN c.status = 'Active' THEN 0 ELSE 1 END", 'ASC')
        .addOrderBy('c.end_date', 'DESC', 'NULLS LAST')
        .addOrderBy('c.created_date', 'DESC')
        .getOne();

      if (targetContract) {
        targetVisit = await visitRepo.findOne({
          where: {
            organizationId,
            customerProductId: row.customerProductId,
            amcContractId: targetContract.amcContractId,
            serviceRequestId: IsNull(),
            status: In(['Upcoming', 'Assigned', 'In Progress']),
            isDeleted: false,
          },
          order: { sequenceNumber: 'ASC', scheduledDate: 'ASC' },
          lock: { mode: 'pessimistic_write' },
        });
      }
    }

    // 3. Complete existing visit row, or create a completed visit row when contract has no pre-generated visits
    if (targetVisit && targetVisit.status !== 'Completed') {
      targetVisit.status = 'Completed';
      targetVisit.completedDate = effectiveServiceDate;
      targetVisit.completedBy = row.completedBy || completedByFallback;
      targetVisit.completionNotes =
        row.completionNotes || `Completed via Service ${row.requestNumber}`;
      targetVisit.serviceRequestId = row.serviceRequestId;
      targetVisit.invoiceId = row.invoiceId ?? targetVisit.invoiceId ?? null;
      targetVisit.invoiceNumber = row.manualBillNumber ?? targetVisit.invoiceNumber ?? null;
      targetVisit.updatedBy = actorUserId;
      targetVisit.updatedDate = now;
      await visitRepo.save(targetVisit);
    } else if (!targetVisit && targetContract) {
      const existingContractVisits = await visitRepo.find({
        where: {
          organizationId,
          amcContractId: targetContract.amcContractId,
        },
        select: ['sequenceNumber'],
      });
      const maxSeq = existingContractVisits.reduce(
        (max, v) => Math.max(max, Number(v.sequenceNumber || 0)),
        0,
      );
      const nextSeq = maxSeq + 1;
      const baseNum = (targetContract.contractNumber || 'AMC').slice(0, 22);
      const visitNumber = `${baseNum}-V${nextSeq}`.slice(0, 30);
      const serviceLabel = (row.serviceCategory || 'AMC Routine Service').slice(0, 50);

      const newVisit = visitRepo.create({
        organizationId,
        amcContractId: targetContract.amcContractId,
        customerId: row.customerId,
        customerProductId: row.customerProductId,
        visitNumber,
        sequenceNumber: nextSeq,
        serviceType: serviceLabel,
        coverage: 'Under AMC',
        scheduledDate: (row.scheduledDate || effectiveServiceDate).slice(0, 30),
        technicianId: row.technicianId ?? null,
        technicianName: row.technicianName ?? null,
        status: 'Completed',
        startedDate: row.startedDate ? row.startedDate.slice(0, 30) : null,
        completedDate: effectiveServiceDate,
        completedBy: row.completedBy || completedByFallback,
        completionNotes: row.completionNotes || `Completed via Service ${row.requestNumber}`,
        cancellationReason: null,
        serviceRequestId: row.serviceRequestId,
        invoiceId: row.invoiceId ?? null,
        invoiceNumber: row.manualBillNumber ?? null,
        isDeleted: false,
        createdBy: actorUserId,
        updatedBy: actorUserId,
        createdDate: now,
        updatedDate: now,
      });
      await visitRepo.save(newVisit);
    }

    // 4. Recompute exact completed_visits from amc_service_visits and update next_service_date
    if (targetContract) {
      const completedCount = await visitRepo.count({
        where: {
          organizationId,
          amcContractId: targetContract.amcContractId,
          status: 'Completed',
          isDeleted: false,
        },
      });
      targetContract.completedVisits = completedCount;
      if (nextServiceDate) {
        targetContract.nextServiceDate = nextServiceDate;
      }
      targetContract.updatedDate = now;
      await contractRepo.save(targetContract);
    } else if (nextServiceDate) {
      await contractRepo
        .createQueryBuilder()
        .update(CustomerAmcContract)
        .set({ nextServiceDate, updatedDate: now })
        .where('organization_id = :organizationId', { organizationId })
        .andWhere('customer_product_id = :cpId', { cpId: row.customerProductId })
        .andWhere('is_deleted = FALSE')
        .andWhere("status IN ('Active', 'Expiring', 'Scheduled')")
        .execute();
    }
  }

  static async completeNextWarrantyVisit(
    manager: EntityManager,
    params: {
      organizationId: string;
      row: CustomerServiceRequest;
      completedByFallback: string;
      actorUserId: string | null;
      now: number;
    },
  ): Promise<void> {
    const { organizationId, row, completedByFallback, actorUserId, now } = params;
    if (!row.customerProductId) return;

    const cwsRepo = manager.getRepository(CustomerWarrantyService);
    const effectiveServiceDate = (
      row.completedDate ||
      row.scheduledDate ||
      toIstIsoDate(now)
    ).slice(0, 10);

    // 1. Check if this service request is already linked to a warranty visit (idempotent)
    let targetVisit = await cwsRepo.findOne({
      where: {
        organizationId,
        serviceRequestId: row.serviceRequestId,
        isDeleted: false,
      },
      lock: { mode: 'pessimistic_write' },
    });

    // 2. Otherwise locate the next open unlinked pre-generated warranty visit
    if (!targetVisit) {
      targetVisit = await cwsRepo.findOne({
        where: {
          organizationId,
          customerProductId: row.customerProductId,
          serviceRequestId: IsNull(),
          status: In(['Upcoming', 'Unassigned', 'Assigned', 'In Progress']),
          isDeleted: false,
        },
        order: { sequenceNumber: 'ASC', scheduledDate: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
    }

    // 3. Complete existing row OR insert a new Completed visit row when none are pre-generated
    if (targetVisit && targetVisit.status !== 'Completed') {
      targetVisit.status = 'Completed';
      targetVisit.completedDate = effectiveServiceDate;
      targetVisit.completedBy = row.completedBy || completedByFallback;
      targetVisit.completionNotes =
        row.completionNotes || `Completed via Service ${row.requestNumber}`;
      targetVisit.serviceRequestId = row.serviceRequestId;
      targetVisit.invoiceId = row.invoiceId ?? targetVisit.invoiceId ?? null;
      targetVisit.invoiceNumber = row.manualBillNumber ?? targetVisit.invoiceNumber ?? null;
      targetVisit.updatedBy = actorUserId;
      targetVisit.updatedDate = now;
      await cwsRepo.save(targetVisit);
    } else if (!targetVisit) {
      const existingVisits = await cwsRepo.find({
        where: {
          organizationId,
          customerProductId: row.customerProductId,
        },
        select: ['sequenceNumber'],
      });
      const maxSeq = existingVisits.reduce(
        (max, v) => Math.max(max, Number(v.sequenceNumber || 0)),
        0,
      );
      const nextSeq = maxSeq + 1;
      const serviceNumber = `WS-${String(nextSeq).padStart(2, '0')}`;
      const serviceLabel = (row.serviceCategory || 'General Service').slice(0, 100);

      const newVisit = cwsRepo.create({
        organizationId,
        customerId: row.customerId,
        customerProductId: row.customerProductId,
        serviceNumber,
        sequenceNumber: nextSeq,
        serviceType: serviceLabel,
        coverage: 'Under Warranty',
        scheduledDate: (row.scheduledDate || effectiveServiceDate).slice(0, 30),
        technicianId: row.technicianId ?? null,
        technicianName: row.technicianName ?? null,
        status: 'Completed',
        startedDate: row.startedDate ? row.startedDate.slice(0, 30) : null,
        completedDate: effectiveServiceDate,
        completedBy: row.completedBy || completedByFallback,
        completionNotes: row.completionNotes || `Completed via Service ${row.requestNumber}`,
        cancellationReason: null,
        serviceRequestId: row.serviceRequestId,
        invoiceId: row.invoiceId ?? null,
        invoiceNumber: row.manualBillNumber ?? null,
        isDeleted: false,
        createdBy: actorUserId,
        updatedBy: actorUserId,
        createdDate: now,
        updatedDate: now,
      });
      await cwsRepo.save(newVisit);
    }
  }

  static async autoResolveLinkedComplaint(
    manager: EntityManager,
    organizationId: string,
    row: CustomerServiceRequest,
    actorUserId: string | null,
    now: number,
    sourceLabel: string,
  ): Promise<void> {
    const complaintRepo = manager.getRepository(Complaint);
    const linkedComplaint = await complaintRepo.findOne({
      where: {
        organizationId,
        serviceRequestId: row.serviceRequestId,
        isDeleted: false,
      },
    });
    if (
      linkedComplaint &&
      linkedComplaint.status !== 'Resolved' &&
      linkedComplaint.status !== 'Cancelled'
    ) {
      linkedComplaint.status = 'Resolved';
      linkedComplaint.updatedBy = actorUserId;
      linkedComplaint.updatedDate = now;
      const history = Array.isArray(linkedComplaint.history) ? linkedComplaint.history : [];
      linkedComplaint.history = [
        ...history,
        {
          status: 'Resolved',
          note: `Auto-resolved via ${sourceLabel} (${row.requestNumber})`,
          date: new Date().toISOString(),
        },
      ];
      await complaintRepo.save(linkedComplaint);
    }
  }

  static async getAuditLogs(
    organizationId: string,
    serviceRequestId: string,
  ): Promise<ServiceRequestAuditLog[]> {
    return dbConfig.getRepository(ServiceRequestAuditLog).find({
      where: { organizationId, serviceRequestId },
      order: { createdDate: 'DESC' },
      take: 50,
    });
  }
}
