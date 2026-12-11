import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { unixSeconds } from '../../utils/unix-time';
import type { StaffType } from './staff.schema';
import type {
  BulkAssignTargetsInput,
  CopyStaffTargetsInput,
  PaceStatus,
  PerformancePeriod,
  StaffPerformanceQuery,
  TargetUnit,
  UpsertStaffTargetsInput,
} from './staff-performance.schema';

export interface TargetMetricDefinition {
  metricKey: string;
  metricLabel: string;
  unit: TargetUnit;
  defaultTarget: number;
  description: string;
}

export interface StaffTargetMetricDto {
  metricKey: string;
  metricLabel: string;
  unit: TargetUnit;
  description: string;
  targetValue: number;
  achievedValue: number;
  attainmentPct: number;
  weightage: number;
  incentiveNote: string | null;
  isActive: boolean;
  paceStatus: PaceStatus;
}

export interface StaffPerformanceTrendPoint {
  month: string;
  label: string;
  targetPct: number;
  achievedPct: number;
  primaryTarget: number;
  primaryAchieved: number;
  slaPct: number;
}

export interface StaffActivityBreakdownRow {
  month: string;
  label: string;
  paidServices: number;
  warrantyServices: number;
  amcVisits: number;
  installations: number;
  salesOrders: number;
  quotations: number;
  totalActivities: number;
  revenue: number;
}

export interface StaffProfilePerformanceDto {
  staffMemberId: string;
  staffCode: string;
  staffName: string;
  staffType: StaffType;
  roleName: string;
  month: string;
  period: PerformancePeriod;
  periodLabel: string;
  elapsedPct: number;
  overallAttainmentPct: number;
  overallPaceStatus: PaceStatus;
  activeTargetsCount: number;
  slaPct: number;
  totalRevenue: number;
  catalog: TargetMetricDefinition[];
  metrics: StaffTargetMetricDto[];
  trend: StaffPerformanceTrendPoint[];
  monthlyBreakdown: StaffActivityBreakdownRow[];
}

export interface TeamPerformanceMemberDto {
  staffMemberId: string;
  code: string;
  name: string;
  phone: string;
  staffType: StaffType;
  roleName: string;
  overallAttainmentPct: number;
  paceStatus: PaceStatus;
  activeTargetsCount: number;
  primaryMetricLabel: string;
  primaryUnit: TargetUnit;
  primaryTarget: number;
  primaryAchieved: number;
  secondaryMetricLabel: string;
  secondaryValue: number;
  slaPct: number;
  revenue: number;
  metrics: StaffTargetMetricDto[];
}

export interface TeamPerformanceResponseDto {
  month: string;
  period: PerformancePeriod;
  periodLabel: string;
  elapsedPct: number;
  kpis: {
    overallAttainmentPct: number;
    fieldAgentCount: number;
    officeSalesCount: number;
    fieldCallsCompleted: number;
    fieldInstallations: number;
    avgSlaPct: number;
    salesRevenue: number;
    quotationsSent: number;
    topPerformerName: string | null;
    topPerformerPct: number;
  };
  members: TeamPerformanceMemberDto[];
  trend: StaffPerformanceTrendPoint[];
  catalogs: {
    fieldAgent: TargetMetricDefinition[];
    officeSales: TargetMetricDefinition[];
  };
}

const FIELD_AGENT_CATALOG: TargetMetricDefinition[] = [
  {
    metricKey: 'installations',
    metricLabel: 'Installations Completed',
    unit: 'count',
    defaultTarget: 20,
    description: 'Product installations completed by this field agent',
  },
  {
    metricKey: 'service_calls',
    metricLabel: 'Service Calls Completed',
    unit: 'count',
    defaultTarget: 40,
    description: 'Completed customer service requests assigned to this technician',
  },
  {
    metricKey: 'amc_visits',
    metricLabel: 'AMC Visits Completed',
    unit: 'count',
    defaultTarget: 20,
    description: 'Scheduled AMC maintenance visits completed',
  },
  {
    metricKey: 'warranty_services',
    metricLabel: 'Warranty Services',
    unit: 'count',
    defaultTarget: 15,
    description: 'Completed warranty service visits',
  },
  {
    metricKey: 'service_collections',
    metricLabel: 'Service Collections',
    unit: 'currency',
    defaultTarget: 75000,
    description: 'Cash/UPI collected on completed service visits',
  },
  {
    metricKey: 'leads_referred',
    metricLabel: 'New Leads Referred',
    unit: 'count',
    defaultTarget: 10,
    description: 'Leads assigned to or referred by this field agent',
  },
  {
    metricKey: 'complaints_resolved',
    metricLabel: 'Complaints Resolved',
    unit: 'count',
    defaultTarget: 15,
    description: 'Customer complaints resolved or closed',
  },
];

const OFFICE_SALES_CATALOG: TargetMetricDefinition[] = [
  {
    metricKey: 'sales_revenue',
    metricLabel: 'Sales Revenue',
    unit: 'currency',
    defaultTarget: 500000,
    description: 'Completed & billed sales order value',
  },
  {
    metricKey: 'quotations_sent',
    metricLabel: 'Quotations Sent',
    unit: 'count',
    defaultTarget: 25,
    description: 'Non-draft quotations created & shared with prospects',
  },
  {
    metricKey: 'leads_converted',
    metricLabel: 'Leads Converted / Won',
    unit: 'count',
    defaultTarget: 12,
    description: 'Assigned leads converted to customers or won',
  },
  {
    metricKey: 'follow_ups_completed',
    metricLabel: 'Follow-ups Completed',
    unit: 'count',
    defaultTarget: 60,
    description: 'Customer & lead follow-ups completed',
  },
  {
    metricKey: 'amc_contracts',
    metricLabel: 'AMC Contracts Closed',
    unit: 'count',
    defaultTarget: 10,
    description: 'New or renewed AMC contracts closed',
  },
  {
    metricKey: 'complaints_resolved',
    metricLabel: 'Desk Tickets Resolved',
    unit: 'count',
    defaultTarget: 40,
    description: 'Support complaints resolved or closed',
  },
  {
    metricKey: 'payment_collections',
    metricLabel: 'Payment Collections',
    unit: 'currency',
    defaultTarget: 300000,
    description: 'Invoice & due payments recorded',
  },
];

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function currentIstMonth(): string {
  const ist = new Date(Date.now() + 19800 * 1000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function formatMonthLabel(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const mIdx = Number(mStr) - 1;
  return `${MONTH_SHORT[mIdx] ?? mStr} ${yStr}`;
}

function addMonths(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

interface PeriodWindow {
  month: string;
  period: PerformancePeriod;
  periodLabel: string;
  months: string[];
  startIso: string;
  endIso: string;
  startSec: number;
  endSec: number;
  elapsedPct: number;
}

function resolvePeriodWindow(monthInput: string | undefined, period: PerformancePeriod): PeriodWindow {
  const baseMonth = monthInput ?? currentIstMonth();
  const [yStr, mStr] = baseMonth.split('-');
  const year = Number(yStr);
  const monthNum = Number(mStr);

  let months: string[] = [baseMonth];
  let periodLabel = formatMonthLabel(baseMonth);

  if (period === 'quarter') {
    const qStartMonth = Math.floor((monthNum - 1) / 3) * 3 + 1;
    months = [0, 1, 2].map(
      (i) => `${year}-${String(qStartMonth + i).padStart(2, '0')}`,
    );
    const fyQuarter =
      qStartMonth === 4 ? 'Q1' : qStartMonth === 7 ? 'Q2' : qStartMonth === 10 ? 'Q3' : 'Q4';
    periodLabel = `${fyQuarter} (${formatMonthLabel(months[0])} – ${formatMonthLabel(months[2])})`;
  } else if (period === 'fy') {
    const fyStartYear = monthNum >= 4 ? year : year - 1;
    months = [];
    for (let i = 0; i < 12; i += 1) {
      months.push(addMonths(`${fyStartYear}-04`, i));
    }
    periodLabel = `FY ${fyStartYear}-${String(fyStartYear + 1).slice(-2)}`;
  }

  const firstYm = months[0];
  const lastYm = months[months.length - 1];
  const [ly, lm] = lastYm.split('-').map(Number);
  const lastDay = new Date(Date.UTC(ly, lm, 0)).getUTCDate();
  const startIso = `${firstYm}-01`;
  const endIso = `${lastYm}-${String(lastDay).padStart(2, '0')}`;

  const startSec = Math.floor(new Date(`${startIso}T00:00:00+05:30`).getTime() / 1000);
  const endSec = Math.floor(new Date(`${endIso}T23:59:59+05:30`).getTime() / 1000);

  const nowSec = unixSeconds();
  let elapsedPct = 100;
  if (nowSec < startSec) {
    elapsedPct = 0;
  } else if (nowSec <= endSec) {
    elapsedPct = Math.max(1, Math.min(100, Math.round(((nowSec - startSec) / (endSec - startSec)) * 100)));
  }

  return {
    month: baseMonth,
    period,
    periodLabel,
    months,
    startIso,
    endIso,
    startSec,
    endSec,
    elapsedPct,
  };
}

export function computePaceStatus(
  targetValue: number,
  attainmentPct: number,
  elapsedPct: number,
): PaceStatus {
  if (targetValue <= 0) return 'No Target';
  if (attainmentPct >= 100) return 'Ahead';
  if (elapsedPct <= 0) return attainmentPct > 0 ? 'Ahead' : 'On Track';
  if (attainmentPct >= elapsedPct + 10) return 'Ahead';
  if (attainmentPct >= Math.max(0, elapsedPct - 10)) return 'On Track';
  if (attainmentPct >= Math.max(0, elapsedPct - 25)) return 'At Risk';
  return 'Behind';
}

export function computeWeightedAttainment(metrics: StaffTargetMetricDto[]): number {
  const active = metrics.filter((m) => m.isActive && m.targetValue > 0);
  if (active.length === 0) return 0;

  const totalWeight = active.reduce((sum, m) => sum + (m.weightage > 0 ? m.weightage : 0), 0);
  if (totalWeight > 0) {
    const weightedSum = active.reduce(
      (sum, m) => sum + Math.min(m.attainmentPct, 200) * (m.weightage > 0 ? m.weightage : 0),
      0,
    );
    return Math.round(weightedSum / totalWeight);
  }

  const avg = active.reduce((sum, m) => sum + m.attainmentPct, 0) / active.length;
  return Math.round(avg);
}

export function getCatalogForStaffType(staffType: StaffType): TargetMetricDefinition[] {
  return staffType === 'Office / Sales Staff' ? OFFICE_SALES_CATALOG : FIELD_AGENT_CATALOG;
}

interface StaffBaseRow {
  staffMemberId: string;
  code: string;
  name: string;
  phone: string;
  email: string | null;
  staffType: StaffType;
  roleName: string;
  resolvedUserId: string | null;
}

interface TargetDbRow {
  staffMemberId: string;
  targetMonth: string;
  metricKey: string;
  targetValue: number;
  weightage: number;
  incentiveNote: string | null;
  isActive: boolean;
}

interface AchievementAggregates {
  installations: number;
  serviceCalls: number;
  totalServiceCalls: number;
  onTimeServiceCalls: number;
  amcVisits: number;
  warrantyServices: number;
  serviceCollections: number;
  leadsReferred: number;
  leadsConverted: number;
  complaintsResolved: number;
  salesRevenue: number;
  salesCount: number;
  quotationsSent: number;
  followUpsCompleted: number;
  amcContracts: number;
  paymentCollections: number;
}

function emptyAggregates(): AchievementAggregates {
  return {
    installations: 0,
    serviceCalls: 0,
    totalServiceCalls: 0,
    onTimeServiceCalls: 0,
    amcVisits: 0,
    warrantyServices: 0,
    serviceCollections: 0,
    leadsReferred: 0,
    leadsConverted: 0,
    complaintsResolved: 0,
    salesRevenue: 0,
    salesCount: 0,
    quotationsSent: 0,
    followUpsCompleted: 0,
    amcContracts: 0,
    paymentCollections: 0,
  };
}

async function fetchAchievementsByStaff(
  organizationId: string,
  staffRows: StaffBaseRow[],
  startSec: number,
  endSec: number,
  startIso: string,
  endIso: string,
): Promise<Map<string, AchievementAggregates>> {
  const result = new Map<string, AchievementAggregates>();
  const userToStaff = new Map<string, string>();
  const phoneToStaff = new Map<string, string>();

  for (const s of staffRows) {
    result.set(s.staffMemberId, emptyAggregates());
    if (s.resolvedUserId) {
      userToStaff.set(s.resolvedUserId, s.staffMemberId);
    }
    const cleanPhone = s.phone.replace(/\D/g, '').slice(-10);
    if (cleanPhone.length >= 10) {
      phoneToStaff.set(cleanPhone, s.staffMemberId);
    }
  }

  const [
    installRows,
    serviceRows,
    amcVisitRows,
    warrantyRows,
    complaintRows,
    leadRows,
    salesRows,
    quoteRows,
    followUpRows,
    amcContractRows,
    paymentRows,
  ] = await Promise.all([
    dbConfig.query(
      `SELECT installation_technician_id AS "staffId", COUNT(*)::int AS cnt
       FROM customer_products
       WHERE organization_id = $1
         AND installation_technician_id IS NOT NULL
         AND created_date >= $2 AND created_date <= $3
       GROUP BY installation_technician_id`,
      [organizationId, startSec, endSec],
    ) as Promise<Array<{ staffId: string; cnt: number }>>,

    dbConfig.query(
      `SELECT
         technician_id AS "staffId",
         COUNT(*)::int AS total_cnt,
         COUNT(*) FILTER (WHERE status = 'Completed')::int AS completed_cnt,
         COUNT(*) FILTER (
           WHERE status = 'Completed'
             AND COALESCE(NULLIF(TRIM(service_type), ''), '') ILIKE '%install%'
         )::int AS install_cnt,
         COUNT(*) FILTER (
           WHERE status = 'Completed'
             AND (completed_date IS NULL OR completed_date <= scheduled_date)
         )::int AS on_time_cnt,
         COALESCE(SUM(CASE WHEN status = 'Completed' THEN COALESCE(customer_paid_amount, 0) ELSE 0 END), 0)::numeric AS collections
       FROM customer_service_requests
       WHERE organization_id = $1
         AND is_deleted = FALSE
         AND technician_id IS NOT NULL
         AND scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         AND scheduled_date >= $2::text AND scheduled_date <= $3::text
       GROUP BY technician_id`,
      [organizationId, startIso, endIso],
    ) as Promise<
      Array<{
        staffId: string;
        total_cnt: number;
        completed_cnt: number;
        install_cnt: number;
        on_time_cnt: number;
        collections: number;
      }>
    >,

    dbConfig.query(
      `SELECT technician_id AS "staffId", COUNT(*)::int AS cnt
       FROM amc_service_visits
       WHERE organization_id = $1
         AND is_deleted = FALSE
         AND technician_id IS NOT NULL
         AND status = 'Completed'
         AND scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         AND scheduled_date >= $2::text AND scheduled_date <= $3::text
       GROUP BY technician_id`,
      [organizationId, startIso, endIso],
    ) as Promise<Array<{ staffId: string; cnt: number }>>,

    dbConfig.query(
      `SELECT technician_id AS "staffId", COUNT(*)::int AS cnt
       FROM customer_warranty_services
       WHERE organization_id = $1
         AND is_deleted = FALSE
         AND technician_id IS NOT NULL
         AND status = 'Completed'
         AND scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         AND scheduled_date >= $2::text AND scheduled_date <= $3::text
       GROUP BY technician_id`,
      [organizationId, startIso, endIso],
    ) as Promise<Array<{ staffId: string; cnt: number }>>,

    dbConfig.query(
      `SELECT assigned_agent_id AS "staffId", COUNT(*)::int AS cnt
       FROM complaints
       WHERE organization_id = $1
         AND is_deleted = FALSE
         AND assigned_agent_id IS NOT NULL
         AND status IN ('Resolved', 'Closed')
         AND updated_date >= $2 AND updated_date <= $3
       GROUP BY assigned_agent_id`,
      [organizationId, startSec, endSec],
    ) as Promise<Array<{ staffId: string; cnt: number }>>,

    dbConfig.query(
      `SELECT
         l.assigned_to AS "assignedTo",
         l.referrer_phone AS "referrerPhone",
         COUNT(*)::int AS total_cnt,
         COUNT(*) FILTER (
           WHERE LOWER(COALESCE(ls.name, '')) IN ('converted', 'won', 'closed won')
         )::int AS won_cnt
       FROM leads l
       LEFT JOIN lead_statuses ls ON ls.lead_status_id = l.lead_status_id
       WHERE l.organization_id = $1
         AND l.is_deleted = FALSE
         AND l.created_date >= $2 AND l.created_date <= $3
         AND (l.assigned_to IS NOT NULL OR COALESCE(TRIM(l.referrer_phone), '') <> '')
       GROUP BY l.assigned_to, l.referrer_phone`,
      [organizationId, startSec, endSec],
    ) as Promise<
      Array<{
        assignedTo: string | null;
        referrerPhone: string | null;
        total_cnt: number;
        won_cnt: number;
      }>
    >,

    dbConfig.query(
      `SELECT created_by AS "userId",
              COUNT(*)::int AS cnt,
              COALESCE(SUM(grand_total), 0)::numeric AS revenue
       FROM sales_orders
       WHERE organization_id = $1
         AND is_deleted = FALSE
         AND status NOT IN ('Draft', 'Cancelled')
         AND created_by IS NOT NULL
         AND order_date >= $2 AND order_date <= $3
       GROUP BY created_by`,
      [organizationId, startSec, endSec],
    ) as Promise<Array<{ userId: string; cnt: number; revenue: number }>>,

    dbConfig.query(
      `SELECT q.created_by AS "userId", COUNT(*)::int AS cnt
       FROM quotations q
       LEFT JOIN quotation_statuses qs ON qs.quotation_status_id = q.quotation_status_id
       WHERE q.organization_id = $1
         AND q.is_deleted = FALSE
         AND LOWER(COALESCE(qs.name, '')) <> 'draft'
         AND q.created_by IS NOT NULL
         AND q.quote_date >= $2 AND q.quote_date <= $3
       GROUP BY q.created_by`,
      [organizationId, startSec, endSec],
    ) as Promise<Array<{ userId: string; cnt: number }>>,

    dbConfig.query(
      `SELECT created_by AS "userId", COUNT(*)::int AS cnt
       FROM follow_ups
       WHERE organization_id = $1
         AND is_deleted = FALSE
         AND created_by IS NOT NULL
         AND created_date >= $2 AND created_date <= $3
       GROUP BY created_by`,
      [organizationId, startSec, endSec],
    ) as Promise<Array<{ userId: string; cnt: number }>>,

    dbConfig.query(
      `SELECT created_by AS "userId", COUNT(*)::int AS cnt
       FROM customer_amc_contracts
       WHERE organization_id = $1
         AND is_deleted = FALSE
         AND created_by IS NOT NULL
         AND created_date >= $2 AND created_date <= $3
       GROUP BY created_by`,
      [organizationId, startSec, endSec],
    ) as Promise<Array<{ userId: string; cnt: number }>>,

    dbConfig.query(
      `SELECT created_by AS "userId", COALESCE(SUM(amount), 0)::numeric AS total
       FROM sales_order_payments
       WHERE organization_id = $1
         AND created_by IS NOT NULL
         AND payment_date >= $2 AND payment_date <= $3
       GROUP BY created_by`,
      [organizationId, startSec, endSec],
    ) as Promise<Array<{ userId: string; total: number }>>,
  ]);

  for (const r of installRows) {
    const agg = result.get(r.staffId);
    if (agg) agg.installations += Number(r.cnt || 0);
  }
  for (const r of serviceRows) {
    const agg = result.get(r.staffId);
    if (agg) {
      agg.totalServiceCalls += Number(r.total_cnt || 0);
      agg.serviceCalls += Number(r.completed_cnt || 0);
      agg.installations += Number(r.install_cnt || 0);
      agg.onTimeServiceCalls += Number(r.on_time_cnt || 0);
      agg.serviceCollections += Number(r.collections || 0);
    }
  }
  for (const r of amcVisitRows) {
    const agg = result.get(r.staffId);
    if (agg) agg.amcVisits += Number(r.cnt || 0);
  }
  for (const r of warrantyRows) {
    const agg = result.get(r.staffId);
    if (agg) agg.warrantyServices += Number(r.cnt || 0);
  }
  for (const r of complaintRows) {
    const agg = result.get(r.staffId);
    if (agg) agg.complaintsResolved += Number(r.cnt || 0);
  }
  for (const r of leadRows) {
    const staffIdFromAssigned =
      r.assignedTo && result.has(r.assignedTo)
        ? r.assignedTo
        : r.assignedTo
          ? userToStaff.get(r.assignedTo)
          : undefined;
    const cleanRef = (r.referrerPhone ?? '').replace(/\D/g, '').slice(-10);
    const staffIdFromPhone = cleanRef.length >= 10 ? phoneToStaff.get(cleanRef) : undefined;
    const targetStaffId = staffIdFromAssigned ?? staffIdFromPhone;
    if (targetStaffId) {
      const agg = result.get(targetStaffId);
      if (agg) {
        agg.leadsReferred += Number(r.total_cnt || 0);
        agg.leadsConverted += Number(r.won_cnt || 0);
      }
    }
  }
  for (const r of salesRows) {
    const staffId = userToStaff.get(r.userId);
    if (staffId) {
      const agg = result.get(staffId);
      if (agg) {
        agg.salesCount += Number(r.cnt || 0);
        agg.salesRevenue += Number(r.revenue || 0);
      }
    }
  }
  for (const r of quoteRows) {
    const staffId = userToStaff.get(r.userId);
    if (staffId) {
      const agg = result.get(staffId);
      if (agg) agg.quotationsSent += Number(r.cnt || 0);
    }
  }
  for (const r of followUpRows) {
    const staffId = userToStaff.get(r.userId);
    if (staffId) {
      const agg = result.get(staffId);
      if (agg) agg.followUpsCompleted += Number(r.cnt || 0);
    }
  }
  for (const r of amcContractRows) {
    const staffId = userToStaff.get(r.userId);
    if (staffId) {
      const agg = result.get(staffId);
      if (agg) agg.amcContracts += Number(r.cnt || 0);
    }
  }
  for (const r of paymentRows) {
    const staffId = userToStaff.get(r.userId);
    if (staffId) {
      const agg = result.get(staffId);
      if (agg) agg.paymentCollections += Number(r.total || 0);
    }
  }

  return result;
}

function getAchievedForMetric(agg: AchievementAggregates, metricKey: string): number {
  switch (metricKey) {
    case 'installations':
      return agg.installations;
    case 'service_calls':
      return agg.serviceCalls;
    case 'amc_visits':
      return agg.amcVisits;
    case 'warranty_services':
      return agg.warrantyServices;
    case 'service_collections':
      return Math.round(agg.serviceCollections);
    case 'leads_referred':
      return agg.leadsReferred;
    case 'complaints_resolved':
      return agg.complaintsResolved;
    case 'sales_revenue':
      return Math.round(agg.salesRevenue);
    case 'quotations_sent':
      return agg.quotationsSent;
    case 'leads_converted':
      return agg.leadsConverted;
    case 'follow_ups_completed':
      return agg.followUpsCompleted;
    case 'amc_contracts':
      return agg.amcContracts;
    case 'payment_collections':
      return Math.round(agg.paymentCollections);
    default:
      return 0;
  }
}

function buildMetricsForStaff(
  staffType: StaffType,
  targetRows: TargetDbRow[],
  agg: AchievementAggregates,
  elapsedPct: number,
): StaffTargetMetricDto[] {
  const catalog = getCatalogForStaffType(staffType);
  const byKey = new Map<string, { targetValue: number; weightage: number; incentiveNote: string | null; isActive: boolean }>();

  for (const row of targetRows) {
    const existing = byKey.get(row.metricKey);
    if (existing) {
      existing.targetValue += Number(row.targetValue || 0);
      existing.isActive = existing.isActive || row.isActive;
      if (row.weightage > 0) existing.weightage = row.weightage;
      if (row.incentiveNote) existing.incentiveNote = row.incentiveNote;
    } else {
      byKey.set(row.metricKey, {
        targetValue: Number(row.targetValue || 0),
        weightage: Number(row.weightage || 0),
        incentiveNote: row.incentiveNote ?? null,
        isActive: row.isActive,
      });
    }
  }

  return catalog.map((def) => {
    const cfg = byKey.get(def.metricKey);
    const targetValue = cfg ? cfg.targetValue : 0;
    const isActive = cfg ? cfg.isActive : false;
    const achievedValue = getAchievedForMetric(agg, def.metricKey);
    const attainmentPct = targetValue > 0 ? Math.round((achievedValue / targetValue) * 100) : 0;

    return {
      metricKey: def.metricKey,
      metricLabel: def.metricLabel,
      unit: def.unit,
      description: def.description,
      targetValue,
      achievedValue,
      attainmentPct,
      weightage: cfg?.weightage ?? 0,
      incentiveNote: cfg?.incentiveNote ?? null,
      isActive,
      paceStatus: computePaceStatus(targetValue, attainmentPct, elapsedPct),
    };
  });
}

export class StaffPerformanceService {
  private static async loadStaffRoster(
    organizationId: string,
    staffMemberId?: string,
    staffType?: StaffType,
    search?: string,
  ): Promise<StaffBaseRow[]> {
    const rows = (await dbConfig.query(
      `SELECT
         sm.staff_member_id AS "staffMemberId",
         sm.code,
         sm.name,
         sm.phone,
         sm.email,
         CASE WHEN sm.staff_type = 'Office / Sales Staff' THEN 'Office / Sales Staff' ELSE 'Field Agent' END AS "staffType",
         COALESCE(r.name, sm.staff_type) AS "roleName",
         COALESCE(sm.user_id, u_email.user_id, u_phone.user_id) AS "resolvedUserId"
       FROM staff_members sm
       LEFT JOIN roles r ON r.role_id = sm.role_id
       LEFT JOIN users u_email
         ON u_email.organization_id = sm.organization_id
        AND sm.email IS NOT NULL AND TRIM(sm.email) <> ''
        AND LOWER(u_email.email) = LOWER(sm.email)
       LEFT JOIN users u_phone
         ON u_phone.organization_id = sm.organization_id
        AND u_phone.mobile_number IS NOT NULL
        AND RIGHT(REGEXP_REPLACE(u_phone.mobile_number, '[^0-9]', '', 'g'), 10)
          = RIGHT(REGEXP_REPLACE(sm.phone, '[^0-9]', '', 'g'), 10)
       WHERE sm.organization_id = $1
         AND sm.is_deleted = FALSE
         AND sm.is_active = TRUE
         AND ($2::uuid IS NULL OR sm.staff_member_id = $2::uuid)
         AND ($3::text IS NULL OR sm.staff_type = $3::text)
         AND (
           $4::text IS NULL
           OR sm.name ILIKE $4
           OR sm.code ILIKE $4
           OR sm.phone ILIKE $4
           OR COALESCE(r.name, '') ILIKE $4
         )
       ORDER BY sm.name ASC`,
      [
        organizationId,
        staffMemberId ?? null,
        staffType ?? null,
        search ? `%${search}%` : null,
      ],
    )) as StaffBaseRow[];

    return rows;
  }

  private static async loadTargets(
    organizationId: string,
    months: string[],
    staffIds?: string[],
  ): Promise<TargetDbRow[]> {
    if (months.length === 0) return [];
    const rows = (await dbConfig.query(
      `SELECT
         staff_member_id AS "staffMemberId",
         target_month AS "targetMonth",
         metric_key AS "metricKey",
         target_value::numeric AS "targetValue",
         COALESCE(weightage, 0)::numeric AS weightage,
         incentive_note AS "incentiveNote",
         is_active AS "isActive"
       FROM staff_targets
       WHERE organization_id = $1
         AND is_deleted = FALSE
         AND target_month = ANY($2::text[])
         AND ($3::uuid[] IS NULL OR staff_member_id = ANY($3::uuid[]))`,
      [organizationId, months, staffIds && staffIds.length > 0 ? staffIds : null],
    )) as TargetDbRow[];
    return rows;
  }

  static async getStaffPerformance(
    organizationId: string,
    staffMemberId: string,
    query: StaffPerformanceQuery,
  ): Promise<StaffProfilePerformanceDto> {
    const roster = await this.loadStaffRoster(organizationId, staffMemberId);
    const staff = roster[0];
    if (!staff) {
      throw new ApiError('StaffPerformance.notFound', 'Staff member not found');
    }

    const win = resolvePeriodWindow(query.month, query.period);
    const trendMonths = Array.from({ length: 6 }, (_, i) => addMonths(win.month, i - 5));
    const allNeededMonths = Array.from(new Set([...win.months, ...trendMonths]));

    const [allTargets, currentAggMap] = await Promise.all([
      this.loadTargets(organizationId, allNeededMonths, [staff.staffMemberId]),
      fetchAchievementsByStaff(organizationId, [staff], win.startSec, win.endSec, win.startIso, win.endIso),
    ]);

    const periodTargets = allTargets.filter((t) => win.months.includes(t.targetMonth));
    const currentAgg = currentAggMap.get(staff.staffMemberId) ?? emptyAggregates();
    const metrics = buildMetricsForStaff(staff.staffType, periodTargets, currentAgg, win.elapsedPct);
    const overallAttainmentPct = computeWeightedAttainment(metrics);
    const activeTargetsCount = metrics.filter((m) => m.isActive && m.targetValue > 0).length;
    const slaPct =
      currentAgg.totalServiceCalls > 0
        ? Math.round((currentAgg.onTimeServiceCalls / currentAgg.totalServiceCalls) * 100)
        : 100;

    // Build 6-month trend + monthly activity breakdown in parallel
    const trendData = await Promise.all(
      trendMonths.map(async (ym) => {
        const mWin = resolvePeriodWindow(ym, 'month');
        const mAggMap = await fetchAchievementsByStaff(
          organizationId,
          [staff],
          mWin.startSec,
          mWin.endSec,
          mWin.startIso,
          mWin.endIso,
        );
        const mAgg = mAggMap.get(staff.staffMemberId) ?? emptyAggregates();
        const mTargets = allTargets.filter((t) => t.targetMonth === ym);
        const mMetrics = buildMetricsForStaff(staff.staffType, mTargets, mAgg, mWin.elapsedPct);
        const achievedPct = computeWeightedAttainment(mMetrics);
        const primaryKey = staff.staffType === 'Office / Sales Staff' ? 'sales_revenue' : 'service_calls';
        const primaryMetric = mMetrics.find((m) => m.metricKey === primaryKey) ?? mMetrics[0];
        const mSlaPct =
          mAgg.totalServiceCalls > 0
            ? Math.round((mAgg.onTimeServiceCalls / mAgg.totalServiceCalls) * 100)
            : 100;

        return {
          trend: {
            month: ym,
            label: formatMonthLabel(ym),
            targetPct: mMetrics.some((m) => m.isActive && m.targetValue > 0) ? 100 : 0,
            achievedPct,
            primaryTarget: primaryMetric?.targetValue ?? 0,
            primaryAchieved: primaryMetric?.achievedValue ?? 0,
            slaPct: mSlaPct,
          },
          breakdown: {
            month: ym,
            label: formatMonthLabel(ym),
            paidServices: Math.max(0, mAgg.serviceCalls - mAgg.installations),
            warrantyServices: mAgg.warrantyServices,
            amcVisits: mAgg.amcVisits,
            installations: mAgg.installations,
            salesOrders: mAgg.salesCount,
            quotations: mAgg.quotationsSent,
            totalActivities:
              mAgg.serviceCalls +
              mAgg.amcVisits +
              mAgg.warrantyServices +
              mAgg.salesCount +
              mAgg.quotationsSent,
            revenue: Math.round(
              staff.staffType === 'Office / Sales Staff' ? mAgg.salesRevenue : mAgg.serviceCollections,
            ),
          },
        };
      }),
    );

    return {
      staffMemberId: staff.staffMemberId,
      staffCode: staff.code,
      staffName: staff.name,
      staffType: staff.staffType,
      roleName: staff.roleName,
      month: win.month,
      period: win.period,
      periodLabel: win.periodLabel,
      elapsedPct: win.elapsedPct,
      overallAttainmentPct,
      overallPaceStatus: computePaceStatus(activeTargetsCount, overallAttainmentPct, win.elapsedPct),
      activeTargetsCount,
      slaPct,
      totalRevenue: Math.round(
        staff.staffType === 'Office / Sales Staff'
          ? currentAgg.salesRevenue
          : currentAgg.serviceCollections,
      ),
      catalog: getCatalogForStaffType(staff.staffType),
      metrics,
      trend: trendData.map((d) => d.trend),
      monthlyBreakdown: [...trendData].reverse().map((d) => d.breakdown),
    };
  }

  static async getTeamPerformance(
    organizationId: string,
    query: StaffPerformanceQuery,
  ): Promise<TeamPerformanceResponseDto> {
    const win = resolvePeriodWindow(query.month, query.period);
    const roster = await this.loadStaffRoster(organizationId, undefined, query.staffType, query.search);
    const staffIds = roster.map((s) => s.staffMemberId);
    const trendMonths = Array.from({ length: 6 }, (_, i) => addMonths(win.month, i - 5));
    const allNeededMonths = Array.from(new Set([...win.months, ...trendMonths]));

    const [allTargets, aggMap] = await Promise.all([
      this.loadTargets(organizationId, allNeededMonths, staffIds),
      fetchAchievementsByStaff(organizationId, roster, win.startSec, win.endSec, win.startIso, win.endIso),
    ]);

    const periodTargets = allTargets.filter((t) => win.months.includes(t.targetMonth));
    const targetsByStaff = new Map<string, TargetDbRow[]>();
    for (const row of periodTargets) {
      const list = targetsByStaff.get(row.staffMemberId) ?? [];
      list.push(row);
      targetsByStaff.set(row.staffMemberId, list);
    }

    let fieldAgentCount = 0;
    let officeSalesCount = 0;
    let fieldCallsCompleted = 0;
    let fieldInstallations = 0;
    let salesRevenue = 0;
    let quotationsSent = 0;
    let slaSum = 0;
    let slaCount = 0;

    const members: TeamPerformanceMemberDto[] = roster.map((s) => {
      const agg = aggMap.get(s.staffMemberId) ?? emptyAggregates();
      const sTargets = targetsByStaff.get(s.staffMemberId) ?? [];
      const metrics = buildMetricsForStaff(s.staffType, sTargets, agg, win.elapsedPct);
      const overallAttainmentPct = computeWeightedAttainment(metrics);
      const activeTargetsCount = metrics.filter((m) => m.isActive && m.targetValue > 0).length;
      const slaPct =
        agg.totalServiceCalls > 0
          ? Math.round((agg.onTimeServiceCalls / agg.totalServiceCalls) * 100)
          : 100;

      if (s.staffType === 'Field Agent') {
        fieldAgentCount += 1;
        fieldCallsCompleted += agg.serviceCalls;
        fieldInstallations += agg.installations;
        if (agg.totalServiceCalls > 0) {
          slaSum += slaPct;
          slaCount += 1;
        }
      } else {
        officeSalesCount += 1;
        salesRevenue += agg.salesRevenue;
        quotationsSent += agg.quotationsSent;
      }

      const primaryKey = s.staffType === 'Office / Sales Staff' ? 'sales_revenue' : 'service_calls';
      const primaryMetric =
        metrics.find((m) => m.isActive && m.targetValue > 0) ??
        metrics.find((m) => m.metricKey === primaryKey) ??
        metrics[0];

      return {
        staffMemberId: s.staffMemberId,
        code: s.code,
        name: s.name,
        phone: s.phone,
        staffType: s.staffType,
        roleName: s.roleName,
        overallAttainmentPct,
        paceStatus: computePaceStatus(activeTargetsCount, overallAttainmentPct, win.elapsedPct),
        activeTargetsCount,
        primaryMetricLabel: primaryMetric?.metricLabel ?? 'Target',
        primaryUnit: primaryMetric?.unit ?? 'count',
        primaryTarget: primaryMetric?.targetValue ?? 0,
        primaryAchieved: primaryMetric?.achievedValue ?? 0,
        secondaryMetricLabel: s.staffType === 'Office / Sales Staff' ? 'Quotes Sent' : 'Installations',
        secondaryValue: s.staffType === 'Office / Sales Staff' ? agg.quotationsSent : agg.installations,
        slaPct,
        revenue: Math.round(
          s.staffType === 'Office / Sales Staff' ? agg.salesRevenue : agg.serviceCollections,
        ),
        metrics,
      };
    });

    members.sort(
      (a, b) =>
        b.overallAttainmentPct - a.overallAttainmentPct ||
        b.revenue - a.revenue ||
        b.primaryAchieved - a.primaryAchieved,
    );

    const membersWithTargets = members.filter((m) => m.activeTargetsCount > 0);
    const overallAttainmentPct =
      membersWithTargets.length > 0
        ? Math.round(
            membersWithTargets.reduce((sum, m) => sum + m.overallAttainmentPct, 0) /
              membersWithTargets.length,
          )
        : 0;

    const topMember = membersWithTargets[0] ?? members[0] ?? null;

    // 6-month team trend
    const trend = await Promise.all(
      trendMonths.map(async (ym) => {
        const mWin = resolvePeriodWindow(ym, 'month');
        const mAggMap = await fetchAchievementsByStaff(
          organizationId,
          roster,
          mWin.startSec,
          mWin.endSec,
          mWin.startIso,
          mWin.endIso,
        );
        const mTargets = allTargets.filter((t) => t.targetMonth === ym);
        let pctSum = 0;
        let pctCount = 0;
        let primaryTargetSum = 0;
        let primaryAchievedSum = 0;
        let mSlaSum = 0;
        let mSlaCount = 0;

        for (const s of roster) {
          const mAgg = mAggMap.get(s.staffMemberId) ?? emptyAggregates();
          const sTargets = mTargets.filter((t) => t.staffMemberId === s.staffMemberId);
          const mMetrics = buildMetricsForStaff(s.staffType, sTargets, mAgg, mWin.elapsedPct);
          if (mMetrics.some((m) => m.isActive && m.targetValue > 0)) {
            pctSum += computeWeightedAttainment(mMetrics);
            pctCount += 1;
          }
          primaryTargetSum += mMetrics[0]?.targetValue ?? 0;
          primaryAchievedSum += mMetrics[0]?.achievedValue ?? 0;
          if (mAgg.totalServiceCalls > 0) {
            mSlaSum += Math.round((mAgg.onTimeServiceCalls / mAgg.totalServiceCalls) * 100);
            mSlaCount += 1;
          }
        }

        return {
          month: ym,
          label: formatMonthLabel(ym),
          targetPct: pctCount > 0 ? 100 : 0,
          achievedPct: pctCount > 0 ? Math.round(pctSum / pctCount) : 0,
          primaryTarget: Math.round(primaryTargetSum),
          primaryAchieved: Math.round(primaryAchievedSum),
          slaPct: mSlaCount > 0 ? Math.round(mSlaSum / mSlaCount) : 100,
        };
      }),
    );

    return {
      month: win.month,
      period: win.period,
      periodLabel: win.periodLabel,
      elapsedPct: win.elapsedPct,
      kpis: {
        overallAttainmentPct,
        fieldAgentCount,
        officeSalesCount,
        fieldCallsCompleted,
        fieldInstallations,
        avgSlaPct: slaCount > 0 ? Math.round(slaSum / slaCount) : 100,
        salesRevenue: Math.round(salesRevenue),
        quotationsSent,
        topPerformerName: topMember?.name ?? null,
        topPerformerPct: topMember?.overallAttainmentPct ?? 0,
      },
      members,
      trend,
      catalogs: {
        fieldAgent: FIELD_AGENT_CATALOG,
        officeSales: OFFICE_SALES_CATALOG,
      },
    };
  }

  static async upsertStaffTargets(
    organizationId: string,
    staffMemberId: string,
    input: UpsertStaffTargetsInput,
    actorUserId?: string,
  ): Promise<{ updatedCount: number; staffIds: string[] }> {
    const primaryRows = await this.loadStaffRoster(organizationId, staffMemberId);
    const primary = primaryRows[0];
    if (!primary) {
      throw new ApiError('StaffTargets.notFound', 'Staff member not found');
    }

    const targetStaffIds = Array.from(
      new Set([staffMemberId, ...(input.applyToStaffIds ?? [])]),
    );

    // Validate all target staff belong to this organization and same staffType
    const peers = await dbConfig.query(
      `SELECT staff_member_id AS "staffMemberId", staff_type AS "staffType"
       FROM staff_members
       WHERE organization_id = $1 AND is_deleted = FALSE AND staff_member_id = ANY($2::uuid[])`,
      [organizationId, targetStaffIds],
    ) as Array<{ staffMemberId: string; staffType: StaffType }>;

    const validPeerIds = peers
      .filter((p) => p.staffType === primary.staffType)
      .map((p) => p.staffMemberId);

    if (validPeerIds.length === 0) {
      throw new ApiError('StaffTargets.invalidStaff', 'No matching staff found');
    }

    return this.persistTargetsForStaffList(
      organizationId,
      validPeerIds,
      primary.staffType,
      input.month,
      input.targets,
      actorUserId,
    );
  }

  static async bulkAssignTargets(
    organizationId: string,
    input: BulkAssignTargetsInput,
    actorUserId?: string,
  ): Promise<{ updatedCount: number; staffIds: string[] }> {
    const peers = (await dbConfig.query(
      `SELECT staff_member_id AS "staffMemberId"
       FROM staff_members
       WHERE organization_id = $1
         AND is_deleted = FALSE
         AND staff_type = $2::text
         AND staff_member_id = ANY($3::uuid[])`,
      [organizationId, input.staffType, input.staffIds],
    )) as Array<{ staffMemberId: string }>;

    const validIds = peers.map((p) => p.staffMemberId);
    if (validIds.length === 0) {
      throw new ApiError(
        'StaffTargets.noMatchingStaff',
        `No active ${input.staffType} members found in selection`,
      );
    }

    return this.persistTargetsForStaffList(
      organizationId,
      validIds,
      input.staffType,
      input.month,
      input.targets,
      actorUserId,
    );
  }

  private static async persistTargetsForStaffList(
    organizationId: string,
    staffIds: string[],
    staffType: StaffType,
    month: string,
    targets: UpsertStaffTargetsInput['targets'],
    actorUserId?: string,
  ): Promise<{ updatedCount: number; staffIds: string[] }> {
    const catalog = getCatalogForStaffType(staffType);
    const catalogMap = new Map(catalog.map((c) => [c.metricKey, c]));
    const now = unixSeconds();
    let updatedCount = 0;

    await dbConfig.transaction(async (manager) => {
      for (const sid of staffIds) {
        for (const item of targets) {
          const def = catalogMap.get(item.metricKey);
          if (!def) continue;

          await manager.query(
            `INSERT INTO staff_targets (
               organization_id, staff_member_id, target_month, metric_key, metric_label,
               unit, target_value, weightage, incentive_note, is_active,
               is_deleted, created_by, updated_by, created_date, updated_date
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, FALSE, $11, $11, $12, $12)
             ON CONFLICT (organization_id, staff_member_id, target_month, metric_key)
             WHERE is_deleted = FALSE
             DO UPDATE SET
               metric_label = EXCLUDED.metric_label,
               unit = EXCLUDED.unit,
               target_value = EXCLUDED.target_value,
               weightage = EXCLUDED.weightage,
               incentive_note = EXCLUDED.incentive_note,
               is_active = EXCLUDED.is_active,
               updated_by = EXCLUDED.updated_by,
               updated_date = EXCLUDED.updated_date`,
            [
              organizationId,
              sid,
              month,
              def.metricKey,
              def.metricLabel,
              def.unit,
              item.targetValue,
              item.weightage ?? 0,
              item.incentiveNote ?? null,
              item.isActive ?? true,
              actorUserId ?? null,
              now,
            ],
          );
          updatedCount += 1;
        }
      }
    });

    return { updatedCount, staffIds };
  }

  static async copyPreviousMonthTargets(
    organizationId: string,
    input: CopyStaffTargetsInput,
    actorUserId?: string,
  ): Promise<{ copiedCount: number }> {
    if (input.fromMonth === input.toMonth) {
      throw new ApiError('StaffTargets.sameMonth', 'Source and target months must differ');
    }

    const now = unixSeconds();
    const rows = (await dbConfig.query(
      `SELECT staff_member_id AS "staffMemberId",
              metric_key AS "metricKey",
              metric_label AS "metricLabel",
              unit,
              target_value::numeric AS "targetValue",
              COALESCE(weightage, 0)::numeric AS weightage,
              incentive_note AS "incentiveNote",
              is_active AS "isActive"
       FROM staff_targets
       WHERE organization_id = $1
         AND is_deleted = FALSE
         AND target_month = $2
         AND ($3::uuid[] IS NULL OR staff_member_id = ANY($3::uuid[]))`,
      [
        organizationId,
        input.fromMonth,
        input.staffIds && input.staffIds.length > 0 ? input.staffIds : null,
      ],
    )) as Array<{
      staffMemberId: string;
      metricKey: string;
      metricLabel: string;
      unit: string;
      targetValue: number;
      weightage: number;
      incentiveNote: string | null;
      isActive: boolean;
    }>;

    if (rows.length === 0) {
      return { copiedCount: 0 };
    }

    await dbConfig.transaction(async (manager) => {
      for (const r of rows) {
        await manager.query(
          `INSERT INTO staff_targets (
             organization_id, staff_member_id, target_month, metric_key, metric_label,
             unit, target_value, weightage, incentive_note, is_active,
             is_deleted, created_by, updated_by, created_date, updated_date
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, FALSE, $11, $11, $12, $12)
           ON CONFLICT (organization_id, staff_member_id, target_month, metric_key)
           WHERE is_deleted = FALSE
           DO UPDATE SET
             target_value = EXCLUDED.target_value,
             weightage = EXCLUDED.weightage,
             incentive_note = EXCLUDED.incentive_note,
             is_active = EXCLUDED.is_active,
             updated_by = EXCLUDED.updated_by,
             updated_date = EXCLUDED.updated_date`,
          [
            organizationId,
            r.staffMemberId,
            input.toMonth,
            r.metricKey,
            r.metricLabel,
            r.unit,
            r.targetValue,
            r.weightage,
            r.incentiveNote,
            r.isActive,
            actorUserId ?? null,
            now,
          ],
        );
      }
    });

    return { copiedCount: rows.length };
  }
}
