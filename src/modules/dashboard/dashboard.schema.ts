import { z } from 'zod';
import type { PaceStatus } from '../staff/staff-performance.schema';
import type { StaffType } from '../staff/staff.schema';

export type DashboardPeriod =
  | 'today'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'this_fy'
  | 'all';

export type RevenueWindow = '3m' | '6m' | '12m';

export interface DashboardQuery {
  period: DashboardPeriod;
  revenueWindow: RevenueWindow;
}

export interface DashboardKpiMetric {
  value: number;
  deltaPct: number | null;
  hint?: string;
}

export interface DashboardRevenuePoint {
  month: string;
  label: string;
  revenue: number;
  collections: number;
  expenses: number;
}

export interface DashboardPipelineStage {
  stage: string;
  count: number;
  value: number;
}

export interface DashboardServiceTrendPoint {
  date: string;
  dayLabel: string;
  installs: number;
  repairs: number;
  amc: number;
}

export interface DashboardCategoryMixItem {
  name: string;
  value: number;
  sharePct: number;
}

export interface DashboardTopStaffItem {
  staffMemberId: string;
  name: string;
  staffType: StaffType;
  roleName: string;
  jobsOrQuotes: number;
  attainmentPct: number;
  paceStatus: PaceStatus;
  slaPct: number;
  revenue: number;
}

export interface DashboardTodayCallItem {
  id: string;
  requestNumber: string;
  customerName: string;
  serviceCategory: string;
  timeSlot: string;
  technicianName: string;
  status: string;
}

export interface DashboardTopReferralItem {
  referralId: string;
  code: string;
  name: string;
  referralCategory: string;
  leadsCount: number;
  quotesCount: number;
  businessGenerated: number;
}

export interface DashboardPulseMetrics {
  openComplaintsCount: number;
  pendingRemarksCount: number;
  openQuotationsCount: number;
  openQuotationsValue: number;
  overdueFollowUpsCount: number;
  staffCashInHandAmount: number;
  topReferrals: DashboardTopReferralItem[];
}

export interface ExecutiveDashboardDto {
  period: DashboardPeriod;
  periodLabel: string;
  revenueWindow: RevenueWindow;
  fromDate: number;
  toDate: number;
  kpis: {
    revenue: DashboardKpiMetric;
    salesOrders: DashboardKpiMetric;
    servicesDone: DashboardKpiMetric;
    pendingCalls: DashboardKpiMetric;
    amcRenewalsDue: DashboardKpiMetric;
    warrantyExpiring: DashboardKpiMetric;
    completedCalls: DashboardKpiMetric;
    inventoryValue: DashboardKpiMetric;
    lowStockItems: DashboardKpiMetric;
    collections: DashboardKpiMetric;
    expenses: DashboardKpiMetric;
    netProfit: DashboardKpiMetric;
  };
  revenueSeries: DashboardRevenuePoint[];
  salesPipeline: {
    stages: DashboardPipelineStage[];
    totalWeightedValue: number;
  };
  serviceTrends: DashboardServiceTrendPoint[];
  categoryMix: DashboardCategoryMixItem[];
  topStaff: DashboardTopStaffItem[];
  todaysServiceCalls: DashboardTodayCallItem[];
  actionAlerts: {
    overdueDuesCount: number;
    overdueDuesAmount: number;
    amcExpiring30d: number;
    lowStockCount: number;
    pendingFollowUpsToday: number;
  };
  pulse?: DashboardPulseMetrics;
}

export const dashboardSchemas = {
  query: z.object({
    period: z
      .enum(['today', 'this_week', 'this_month', 'last_month', 'this_quarter', 'this_fy', 'all'])
      .default('this_month'),
    revenueWindow: z.enum(['3m', '6m', '12m']).default('12m'),
  }) as z.ZodType<DashboardQuery>,
};
