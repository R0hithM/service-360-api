import type { DashboardKpiMetric, ExecutiveDashboardDto } from './dashboard.schema';

const ZERO_KPI: DashboardKpiMetric = { value: 0, deltaPct: null };

/**
 * Redacts dashboard payload fields for non-ADMINISTRATOR users based on their
 * granted `security_role_permissions` codes so restricted metrics never cross
 * the network boundary.
 */
export function scopeDashboardByPermissions(
  data: ExecutiveDashboardDto,
  roleCode: string | null | undefined,
  granted: ReadonlySet<string>,
): ExecutiveDashboardDto {
  if (roleCode === 'ADMINISTRATOR') {
    return data;
  }

  const can = (perm: string): boolean => granted.has(perm);
  const canAny = (...perms: string[]): boolean => perms.some((p) => granted.has(p));

  const hasRevenueAccess = canAny('sales:view', 'billing:view', 'summary:view');
  const hasCollectionsAccess = canAny('payments:view', 'summary:view');
  const hasExpensesAccess = canAny('expenses:view', 'summary:view');
  const hasProfitAccess =
    hasRevenueAccess && hasCollectionsAccess && hasExpensesAccess;
  const hasLeads = can('leads:view');
  const hasQuotes = can('quotations:view');
  const hasServices = can('services:view');
  const hasInventory = can('inventory:view');
  const hasAmc = can('amc:view');
  const hasWarranty = can('warranty:view');
  const hasComplaints = can('complaints:view');
  const hasRemarks = canAny('remarks:view', 'complaints:view');
  const hasPayments = can('payments:view');
  const hasStaff = can('staff:view');
  const hasReferrals = can('referrals:view');

  const canSeeTrend = hasRevenueAccess || hasCollectionsAccess || hasExpensesAccess;

  return {
    ...data,
    kpis: {
      revenue: hasRevenueAccess ? data.kpis.revenue : { ...ZERO_KPI },
      salesOrders: hasRevenueAccess ? data.kpis.salesOrders : { ...ZERO_KPI },
      collections: hasCollectionsAccess ? data.kpis.collections : { ...ZERO_KPI },
      expenses: hasExpensesAccess ? data.kpis.expenses : { ...ZERO_KPI },
      netProfit: hasProfitAccess ? data.kpis.netProfit : { ...ZERO_KPI },
      servicesDone: hasServices ? data.kpis.servicesDone : { ...ZERO_KPI },
      pendingCalls: hasServices ? data.kpis.pendingCalls : { ...ZERO_KPI },
      completedCalls: hasServices ? data.kpis.completedCalls : { ...ZERO_KPI },
      amcRenewalsDue: hasAmc ? data.kpis.amcRenewalsDue : { ...ZERO_KPI },
      warrantyExpiring: hasWarranty ? data.kpis.warrantyExpiring : { ...ZERO_KPI },
      inventoryValue:
        hasInventory && can('inventory:view_cost')
          ? data.kpis.inventoryValue
          : { ...ZERO_KPI },
      lowStockItems: hasInventory ? data.kpis.lowStockItems : { ...ZERO_KPI },
    },
    revenueSeries: canSeeTrend
      ? data.revenueSeries.map((pt) => ({
          ...pt,
          revenue: hasRevenueAccess ? pt.revenue : 0,
          collections: hasCollectionsAccess ? pt.collections : 0,
          expenses: hasExpensesAccess ? pt.expenses : 0,
        }))
      : [],
    salesPipeline: hasLeads
      ? data.salesPipeline
      : { stages: [], totalWeightedValue: 0 },
    serviceTrends: hasServices ? data.serviceTrends : [],
    categoryMix: hasRevenueAccess ? data.categoryMix : [],
    topStaff: hasStaff ? data.topStaff : [],
    todaysServiceCalls: hasServices ? data.todaysServiceCalls : [],
    actionAlerts: {
      overdueDuesCount: hasPayments ? data.actionAlerts.overdueDuesCount : 0,
      overdueDuesAmount: hasPayments ? data.actionAlerts.overdueDuesAmount : 0,
      amcExpiring30d: hasAmc ? data.actionAlerts.amcExpiring30d : 0,
      lowStockCount: hasInventory ? data.actionAlerts.lowStockCount : 0,
      pendingFollowUpsToday: hasLeads
        ? data.actionAlerts.pendingFollowUpsToday
        : 0,
    },
    pulse: data.pulse
      ? {
          openComplaintsCount: hasComplaints
            ? data.pulse.openComplaintsCount
            : 0,
          pendingRemarksCount: hasRemarks ? data.pulse.pendingRemarksCount : 0,
          openQuotationsCount: hasQuotes ? data.pulse.openQuotationsCount : 0,
          openQuotationsValue: hasQuotes ? data.pulse.openQuotationsValue : 0,
          overdueFollowUpsCount: hasLeads
            ? data.pulse.overdueFollowUpsCount
            : 0,
          staffCashInHandAmount: hasPayments
            ? data.pulse.staffCashInHandAmount
            : 0,
          topReferrals: hasReferrals ? data.pulse.topReferrals : [],
        }
      : undefined,
  };
}
