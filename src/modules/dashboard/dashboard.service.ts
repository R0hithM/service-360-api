import { dbConfig } from '../../config/db';
import { unixSeconds } from '../../utils/unix-time';
import { StaffPerformanceService } from '../staff/staff-performance.service';
import type {
  DashboardCategoryMixItem,
  DashboardKpiMetric,
  DashboardPeriod,
  DashboardPipelineStage,
  DashboardQuery,
  DashboardRevenuePoint,
  DashboardServiceTrendPoint,
  DashboardTodayCallItem,
  ExecutiveDashboardDto,
  RevenueWindow,
} from './dashboard.schema';

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function toIstIsoDate(unixSec: number): string {
  const ist = new Date((unixSec + 19800) * 1000);
  return ist.toISOString().slice(0, 10);
}

function toIstMonthKey(unixSec: number): string {
  return toIstIsoDate(unixSec).slice(0, 7);
}

function startOfIstDaySec(isoDate: string): number {
  return Math.floor(new Date(`${isoDate}T00:00:00+05:30`).getTime() / 1000);
}

function endOfIstDaySec(isoDate: string): number {
  return Math.floor(new Date(`${isoDate}T23:59:59+05:30`).getTime() / 1000);
}

function addMonthsYm(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  return `${MONTH_SHORT[Number(mStr) - 1] ?? mStr} ${yStr.slice(-2)}`;
}

export interface ResolvedDashboardWindow {
  period: DashboardPeriod;
  periodLabel: string;
  fromSec: number;
  toSec: number;
  fromIso: string;
  toIso: string;
  prevFromSec: number | null;
  prevToSec: number | null;
  prevFromIso: string | null;
  prevToIso: string | null;
}

export function resolveDashboardWindow(
  period: DashboardPeriod,
  nowSec: number = unixSeconds(),
): ResolvedDashboardWindow {
  const todayIso = toIstIsoDate(nowSec);
  const [yStr, mStr] = todayIso.split('-');
  const year = Number(yStr);
  const month = Number(mStr);

  let fromIso = `${yStr}-${mStr}-01`;
  let toIso = todayIso;
  let periodLabel = 'This Month';

  if (period === 'today') {
    fromIso = todayIso;
    toIso = todayIso;
    periodLabel = 'Today';
  } else if (period === 'this_week') {
    const istDate = new Date(`${todayIso}T00:00:00Z`);
    const day = istDate.getUTCDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    istDate.setUTCDate(istDate.getUTCDate() + diffToMonday);
    fromIso = istDate.toISOString().slice(0, 10);
    toIso = todayIso;
    periodLabel = 'This Week';
  } else if (period === 'this_month') {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    fromIso = `${yStr}-${mStr}-01`;
    toIso = `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`;
    periodLabel = 'This Month';
  } else if (period === 'last_month') {
    const prevYm = addMonthsYm(`${yStr}-${mStr}`, -1);
    const [py, pm] = prevYm.split('-').map(Number);
    const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    fromIso = `${prevYm}-01`;
    toIso = `${prevYm}-${String(lastDay).padStart(2, '0')}`;
    periodLabel = 'Last Month';
  } else if (period === 'this_quarter') {
    const qStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
    const qEndMonth = qStartMonth + 2;
    const lastDay = new Date(Date.UTC(year, qEndMonth, 0)).getUTCDate();
    fromIso = `${year}-${String(qStartMonth).padStart(2, '0')}-01`;
    toIso = `${year}-${String(qEndMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    periodLabel = 'This Quarter';
  } else if (period === 'this_fy') {
    const fyStartYear = month >= 4 ? year : year - 1;
    fromIso = `${fyStartYear}-04-01`;
    toIso = `${fyStartYear + 1}-03-31`;
    periodLabel = `FY ${fyStartYear}-${String(fyStartYear + 1).slice(-2)}`;
  } else if (period === 'all') {
    fromIso = '2000-01-01';
    toIso = '2099-12-31';
    periodLabel = 'All Time';
  }

  const fromSec = period === 'all' ? 0 : startOfIstDaySec(fromIso);
  const toSec = period === 'all' ? 4102424999 : endOfIstDaySec(toIso);

  if (period === 'all') {
    return {
      period,
      periodLabel,
      fromSec,
      toSec,
      fromIso,
      toIso,
      prevFromSec: null,
      prevToSec: null,
      prevFromIso: null,
      prevToIso: null,
    };
  }

  const span = Math.max(86399, toSec - fromSec);
  const prevToSec = fromSec - 1;
  const prevFromSec = prevToSec - span;
  return {
    period,
    periodLabel,
    fromSec,
    toSec,
    fromIso,
    toIso,
    prevFromSec,
    prevToSec,
    prevFromIso: toIstIsoDate(prevFromSec),
    prevToIso: toIstIsoDate(prevToSec),
  };
}

export function computeDeltaPct(current: number, previous: number | null): number | null {
  if (previous === null) return null;
  if (previous === 0) {
    return current > 0 ? 100 : 0;
  }
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

function makeKpi(current: number, previous: number | null, hint?: string): DashboardKpiMetric {
  return {
    value: Math.round(current * 100) / 100,
    deltaPct: computeDeltaPct(current, previous),
    hint,
  };
}

export class DashboardService {
  static async getExecutiveDashboard(
    organizationId: string,
    query: DashboardQuery,
  ): Promise<ExecutiveDashboardDto> {
    const nowSec = unixSeconds();
    const todayIso = toIstIsoDate(nowSec);
    const in15Iso = toIstIsoDate(nowSec + 15 * 86400);
    const in30Iso = toIstIsoDate(nowSec + 30 * 86400);
    const currentYm = toIstMonthKey(nowSec);
    const win = resolveDashboardWindow(query.period, nowSec);
    const windowMonthsCount = query.revenueWindow === '3m' ? 3 : query.revenueWindow === '6m' ? 6 : 12;

    const revMonths = Array.from({ length: windowMonthsCount }, (_, i) =>
      addMonthsYm(currentYm, i - (windowMonthsCount - 1)),
    );
    const revStartSec = startOfIstDaySec(`${revMonths[0]}-01`);
    const revStartIso = `${revMonths[0]}-01`;
    const revEndSec = endOfIstDaySec(todayIso);

    const last7DaysIso = Array.from({ length: 7 }, (_, i) =>
      toIstIsoDate(nowSec - (6 - i) * 86400),
    );
    const trendStartIso = last7DaysIso[0];

    const todayStartSec = startOfIstDaySec(todayIso);
    const todayEndSec = endOfIstDaySec(todayIso);

    const [
      salesCurrRows,
      salesPrevRows,
      collCurrRows,
      collPrevRows,
      expCurrRows,
      expPrevRows,
      serviceCurrRows,
      servicePrevRows,
      amcDueRows,
      warrantyExpRows,
      inventoryRows,
      duesAlertRows,
      followUpAlertRows,
      revMonthlySalesRows,
      revMonthlyCollRows,
      revMonthlyExpRows,
      pipelineRows,
      serviceTrendRows,
      amcTrendRows,
      categoryMixRows,
      todayCallsRows,
      teamPerf,
    ] = await Promise.all([
      // 1. Sales current
      dbConfig.query(
        `SELECT COUNT(*)::int AS cnt,
                COALESCE(SUM(grand_total), 0)::numeric AS revenue
         FROM sales_orders
         WHERE organization_id = $1 AND is_deleted = FALSE
           AND status NOT IN ('Draft', 'Cancelled')
           AND order_date >= $2 AND order_date <= $3`,
        [organizationId, win.fromSec, win.toSec],
      ) as Promise<Array<{ cnt: number; revenue: number }>>,

      // 2. Sales previous
      win.prevFromSec !== null && win.prevToSec !== null
        ? (dbConfig.query(
            `SELECT COUNT(*)::int AS cnt,
                    COALESCE(SUM(grand_total), 0)::numeric AS revenue
             FROM sales_orders
             WHERE organization_id = $1 AND is_deleted = FALSE
               AND status NOT IN ('Draft', 'Cancelled')
               AND order_date >= $2 AND order_date <= $3`,
            [organizationId, win.prevFromSec, win.prevToSec],
          ) as Promise<Array<{ cnt: number; revenue: number }>>)
        : Promise.resolve([]),

      // 3. Collections current (Sales payments + Service collections)
      dbConfig.query(
        `SELECT (
           COALESCE((
             SELECT SUM(amount) FROM sales_order_payments
             WHERE organization_id = $1 AND payment_date >= $2 AND payment_date <= $3
           ), 0)
           +
           COALESCE((
             SELECT SUM(customer_paid_amount) FROM customer_service_requests
             WHERE organization_id = $1 AND is_deleted = FALSE AND status = 'Completed'
               AND scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
               AND scheduled_date >= $4::text AND scheduled_date <= $5::text
           ), 0)
         )::numeric AS total`,
        [organizationId, win.fromSec, win.toSec, win.fromIso, win.toIso],
      ) as Promise<Array<{ total: number }>>,

      // 4. Collections previous
      win.prevFromSec !== null && win.prevToSec !== null && win.prevFromIso && win.prevToIso
        ? (dbConfig.query(
            `SELECT (
               COALESCE((
                 SELECT SUM(amount) FROM sales_order_payments
                 WHERE organization_id = $1 AND payment_date >= $2 AND payment_date <= $3
               ), 0)
               +
               COALESCE((
                 SELECT SUM(customer_paid_amount) FROM customer_service_requests
                 WHERE organization_id = $1 AND is_deleted = FALSE AND status = 'Completed'
                   AND scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                   AND scheduled_date >= $4::text AND scheduled_date <= $5::text
               ), 0)
             )::numeric AS total`,
            [organizationId, win.prevFromSec, win.prevToSec, win.prevFromIso, win.prevToIso],
          ) as Promise<Array<{ total: number }>>)
        : Promise.resolve([]),

      // 5. Expenses current
      dbConfig.query(
        `SELECT COALESCE(SUM(amount), 0)::numeric AS total
         FROM expenses
         WHERE organization_id = $1
           AND expense_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           AND expense_date >= $2::text AND expense_date <= $3::text`,
        [organizationId, win.fromIso, win.toIso],
      ) as Promise<Array<{ total: number }>>,

      // 6. Expenses previous
      win.prevFromIso && win.prevToIso
        ? (dbConfig.query(
            `SELECT COALESCE(SUM(amount), 0)::numeric AS total
             FROM expenses
             WHERE organization_id = $1
               AND expense_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
               AND expense_date >= $2::text AND expense_date <= $3::text`,
            [organizationId, win.prevFromIso, win.prevToIso],
          ) as Promise<Array<{ total: number }>>)
        : Promise.resolve([]),

      // 7. Service requests current
      dbConfig.query(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'Completed')::int AS completed,
           COUNT(*) FILTER (WHERE status IN ('Scheduled', 'Assigned', 'In Progress'))::int AS pending,
           COALESCE(SUM(CASE WHEN status = 'Completed' THEN COALESCE(total_charges, 0) ELSE 0 END), 0)::numeric AS service_rev
         FROM customer_service_requests
         WHERE organization_id = $1 AND is_deleted = FALSE
           AND scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           AND scheduled_date >= $2::text AND scheduled_date <= $3::text`,
        [organizationId, win.fromIso, win.toIso],
      ) as Promise<Array<{ completed: number; pending: number; service_rev: number }>>,

      // 8. Service requests previous
      win.prevFromIso && win.prevToIso
        ? (dbConfig.query(
            `SELECT
               COUNT(*) FILTER (WHERE status = 'Completed')::int AS completed,
               COUNT(*) FILTER (WHERE status IN ('Scheduled', 'Assigned', 'In Progress'))::int AS pending,
               COALESCE(SUM(CASE WHEN status = 'Completed' THEN COALESCE(total_charges, 0) ELSE 0 END), 0)::numeric AS service_rev
             FROM customer_service_requests
             WHERE organization_id = $1 AND is_deleted = FALSE
               AND scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
               AND scheduled_date >= $2::text AND scheduled_date <= $3::text`,
            [organizationId, win.prevFromIso, win.prevToIso],
          ) as Promise<Array<{ completed: number; pending: number; service_rev: number }>>)
        : Promise.resolve([]),

      // 9. AMC renewals due in next 30 days
      dbConfig.query(
        `SELECT COUNT(*)::int AS cnt
         FROM customer_amc_contracts
         WHERE organization_id = $1 AND is_deleted = FALSE
           AND COALESCE(status, 'Active') <> 'Cancelled'
           AND end_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           AND end_date >= $2::text AND end_date <= $3::text`,
        [organizationId, todayIso, in30Iso],
      ) as Promise<Array<{ cnt: number }>>,

      // 10. Warranties expiring in next 15 days
      dbConfig.query(
        `SELECT COUNT(*)::int AS cnt
         FROM customer_products
         WHERE organization_id = $1 AND is_deleted = FALSE
           AND warranty_end_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           AND warranty_end_date >= $2::text AND warranty_end_date <= $3::text`,
        [organizationId, todayIso, in15Iso],
      ) as Promise<Array<{ cnt: number }>>,

      // 11. Inventory valuation & low stock
      dbConfig.query(
        `SELECT
           (
             COALESCE((SELECT SUM(GREATEST(stock, 0) * COALESCE(NULLIF(cost, 0), sell_price, 0)) FROM products WHERE organization_id = $1 AND is_active = TRUE), 0)
             +
             COALESCE((SELECT SUM(GREATEST(stock, 0) * COALESCE(NULLIF(cost, 0), sell_price, 0)) FROM spare_parts WHERE organization_id = $1 AND is_active = TRUE), 0)
           )::numeric AS value,
           (
             COALESCE((SELECT COUNT(*) FROM products WHERE organization_id = $1 AND is_active = TRUE AND stock <= GREATEST(reorder_level, 0)), 0)
             +
             COALESCE((SELECT COUNT(*) FROM spare_parts WHERE organization_id = $1 AND is_active = TRUE AND stock <= GREATEST(reorder_level, 0)), 0)
           )::int AS low_stock`,
        [organizationId],
      ) as Promise<Array<{ value: number; low_stock: number }>>,

      // 12. Overdue dues alert
      dbConfig.query(
        `SELECT COUNT(*)::int AS cnt,
                COALESCE(SUM(outstanding_amount), 0)::numeric AS amount
         FROM due_payments
         WHERE organization_id = $1 AND is_deleted = FALSE
           AND outstanding_amount > 0
           AND status <> 'Paid'`,
        [organizationId],
      ) as Promise<Array<{ cnt: number; amount: number }>>,

      // 13. Pending follow-ups today
      dbConfig.query(
        `SELECT COUNT(*)::int AS cnt
         FROM follow_ups
         WHERE organization_id = $1 AND is_deleted = FALSE
           AND LOWER(COALESCE(status, 'pending')) IN ('pending', 'scheduled', 'open')
           AND scheduled_at >= $2 AND scheduled_at <= $3`,
        [organizationId, todayStartSec, todayEndSec],
      ) as Promise<Array<{ cnt: number }>>,

      // 14. Monthly Revenue Series
      dbConfig.query(
        `SELECT TO_CHAR(TO_TIMESTAMP(order_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                COALESCE(SUM(grand_total), 0)::numeric AS total
         FROM sales_orders
         WHERE organization_id = $1 AND is_deleted = FALSE
           AND status NOT IN ('Draft', 'Cancelled')
           AND order_date >= $2 AND order_date <= $3
         GROUP BY month`,
        [organizationId, revStartSec, revEndSec],
      ) as Promise<Array<{ month: string; total: number }>>,

      // 15. Monthly Collections Series
      dbConfig.query(
        `SELECT TO_CHAR(TO_TIMESTAMP(payment_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month,
                COALESCE(SUM(amount), 0)::numeric AS total
         FROM sales_order_payments
         WHERE organization_id = $1
           AND payment_date >= $2 AND payment_date <= $3
         GROUP BY month`,
        [organizationId, revStartSec, revEndSec],
      ) as Promise<Array<{ month: string; total: number }>>,

      // 16. Monthly Expenses Series
      dbConfig.query(
        `SELECT SUBSTRING(expense_date, 1, 7) AS month,
                COALESCE(SUM(amount), 0)::numeric AS total
         FROM expenses
         WHERE organization_id = $1
           AND expense_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           AND expense_date >= $2::text AND expense_date <= $3::text
         GROUP BY month`,
        [organizationId, revStartIso, todayIso],
      ) as Promise<Array<{ month: string; total: number }>>,

      // 17. Sales Pipeline (Leads by status)
      dbConfig.query(
        `SELECT COALESCE(ls.name, 'New') AS stage,
                COUNT(*)::int AS count,
                COALESCE(SUM(l.estimated_value), 0)::numeric AS value
         FROM leads l
         LEFT JOIN lead_statuses ls ON ls.lead_status_id = l.lead_status_id
         WHERE l.organization_id = $1 AND l.is_deleted = FALSE
         GROUP BY stage
         ORDER BY count DESC
         LIMIT 6`,
        [organizationId],
      ) as Promise<DashboardPipelineStage[]>,

      // 18. Service Trends (Last 7 days - CSR)
      dbConfig.query(
        `SELECT scheduled_date AS dt,
                COUNT(*) FILTER (WHERE LOWER(COALESCE(service_category, '')) LIKE '%install%')::int AS installs,
                COUNT(*) FILTER (WHERE LOWER(COALESCE(service_category, '')) NOT LIKE '%install%')::int AS repairs
         FROM customer_service_requests
         WHERE organization_id = $1 AND is_deleted = FALSE
           AND scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           AND scheduled_date >= $2::text AND scheduled_date <= $3::text
         GROUP BY dt`,
        [organizationId, trendStartIso, todayIso],
      ) as Promise<Array<{ dt: string; installs: number; repairs: number }>>,

      // 19. Service Trends (Last 7 days - AMC Visits)
      dbConfig.query(
        `SELECT scheduled_date AS dt,
                COUNT(*)::int AS amc
         FROM amc_service_visits
         WHERE organization_id = $1 AND is_deleted = FALSE
           AND scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           AND scheduled_date >= $2::text AND scheduled_date <= $3::text
         GROUP BY dt`,
        [organizationId, trendStartIso, todayIso],
      ) as Promise<Array<{ dt: string; amc: number }>>,

      // 20. Category Mix (Top 5 product categories by sales revenue)
      dbConfig.query(
        `SELECT COALESCE(NULLIF(TRIM(pc.name), ''), 'Other Products') AS name,
                COALESCE(SUM(soi.line_total), 0)::numeric AS value
         FROM sales_order_items soi
         INNER JOIN sales_orders so ON so.sales_order_id = soi.sales_order_id
         LEFT JOIN products p ON p.product_id = soi.product_id
         LEFT JOIN product_categories pc ON pc.product_category_id = p.category_id
         WHERE soi.organization_id = $1
           AND so.is_deleted = FALSE
           AND so.status NOT IN ('Draft', 'Cancelled')
           AND so.order_date >= $2 AND so.order_date <= $3
         GROUP BY 1
         ORDER BY value DESC
         LIMIT 5`,
        [organizationId, win.fromSec, win.toSec],
      ) as Promise<Array<{ name: string; value: number }>>,

      // 21. Today's Service Calls
      dbConfig.query(
        `SELECT csr.service_request_id AS id,
                csr.request_number AS "requestNumber",
                COALESCE(c.name, 'Customer') AS "customerName",
                COALESCE(NULLIF(TRIM(csr.service_category), ''), csr.service_type, 'Service') AS "serviceCategory",
                COALESCE(NULLIF(TRIM(csr.time_slot), ''), 'Scheduled') AS "timeSlot",
                COALESCE(NULLIF(TRIM(csr.technician_name), ''), 'Unassigned') AS "technicianName",
                csr.status
         FROM customer_service_requests csr
         LEFT JOIN customers c ON c.customer_id = csr.customer_id
         WHERE csr.organization_id = $1 AND csr.is_deleted = FALSE
           AND csr.scheduled_date = $2::text
         ORDER BY csr.created_date DESC
         LIMIT 8`,
        [organizationId, todayIso],
      ) as Promise<DashboardTodayCallItem[]>,

      // 22. Top Staff Performance
      StaffPerformanceService.getTeamPerformance(organizationId, {
        month: currentYm,
        period: 'month',
      }).catch(() => null),
    ]);

    const sCurr = salesCurrRows[0] ?? { cnt: 0, revenue: 0 };
    const sPrev = win.prevFromSec !== null ? (salesPrevRows[0] ?? { cnt: 0, revenue: 0 }) : null;
    const srvCurr = serviceCurrRows[0] ?? { completed: 0, pending: 0, service_rev: 0 };
    const srvPrev = win.prevFromIso !== null ? (servicePrevRows[0] ?? { completed: 0, pending: 0, service_rev: 0 }) : null;

    const totalRevCurr = Number(sCurr.revenue || 0) + Number(srvCurr.service_rev || 0);
    const totalRevPrev =
      sPrev && srvPrev ? Number(sPrev.revenue || 0) + Number(srvPrev.service_rev || 0) : null;

    const collCurr = Number(collCurrRows[0]?.total || 0);
    const collPrev = win.prevFromSec !== null ? Number(collPrevRows[0]?.total || 0) : null;

    const expCurr = Number(expCurrRows[0]?.total || 0);
    const expPrev = win.prevFromIso !== null ? Number(expPrevRows[0]?.total || 0) : null;

    const profitCurr = totalRevCurr - expCurr;
    const profitPrev = totalRevPrev !== null && expPrev !== null ? totalRevPrev - expPrev : null;

    const inv = inventoryRows[0] ?? { value: 0, low_stock: 0 };
    const dues = duesAlertRows[0] ?? { cnt: 0, amount: 0 };
    const amcDueCnt = Number(amcDueRows[0]?.cnt || 0);
    const warrantyExpCnt = Number(warrantyExpRows[0]?.cnt || 0);
    const pendingFollowUpsToday = Number(followUpAlertRows[0]?.cnt || 0);

    // Revenue series map
    const revMap = new Map(revMonthlySalesRows.map((r) => [r.month, Number(r.total || 0)]));
    const collMap = new Map(revMonthlyCollRows.map((r) => [r.month, Number(r.total || 0)]));
    const expMap = new Map(revMonthlyExpRows.map((r) => [r.month, Number(r.total || 0)]));
    const revenueSeries: DashboardRevenuePoint[] = revMonths.map((ym) => ({
      month: ym,
      label: formatMonthLabel(ym),
      revenue: Math.round(revMap.get(ym) ?? 0),
      collections: Math.round(collMap.get(ym) ?? 0),
      expenses: Math.round(expMap.get(ym) ?? 0),
    }));

    // Service trend 7-day map
    const srvDayMap = new Map(serviceTrendRows.map((r) => [r.dt, r]));
    const amcDayMap = new Map(amcTrendRows.map((r) => [r.dt, Number(r.amc || 0)]));
    const serviceTrends: DashboardServiceTrendPoint[] = last7DaysIso.map((dt) => {
      const d = new Date(`${dt}T00:00:00Z`);
      const srv = srvDayMap.get(dt);
      return {
        date: dt,
        dayLabel: DAY_SHORT[d.getUTCDay()] ?? dt.slice(5),
        installs: Number(srv?.installs || 0),
        repairs: Number(srv?.repairs || 0),
        amc: amcDayMap.get(dt) ?? 0,
      };
    });

    // Category mix
    const catTotal = categoryMixRows.reduce((sum, c) => sum + Number(c.value || 0), 0);
    const categoryMix: DashboardCategoryMixItem[] = categoryMixRows.map((c) => {
      const val = Math.round(Number(c.value || 0));
      return {
        name: c.name,
        value: val,
        sharePct: catTotal > 0 ? Math.round((val / catTotal) * 100) : 0,
      };
    });

    const totalWeightedValue = pipelineRows.reduce((sum, s) => sum + Number(s.value || 0), 0);

    const topStaff = (teamPerf?.members ?? []).slice(0, 5).map((m) => ({
      staffMemberId: m.staffMemberId,
      name: m.name,
      staffType: m.staffType,
      roleName: m.roleName,
      jobsOrQuotes: m.staffType === 'Office / Sales Staff' ? m.secondaryValue : m.primaryAchieved,
      attainmentPct: m.overallAttainmentPct,
      paceStatus: m.paceStatus,
      slaPct: m.slaPct,
      revenue: m.revenue,
    }));

    const [
      complaintsPulseRows,
      remarksPulseRows,
      quotesPulseRows,
      overdueFuRows,
      staffCashRows,
      topRefRows,
    ] = await Promise.all([
      dbConfig
        .query(
          `SELECT COUNT(*)::int AS cnt
           FROM complaints
           WHERE organization_id = $1
             AND is_deleted = FALSE
             AND LOWER(COALESCE(status, '')) NOT IN ('resolved', 'closed', 'cancelled')`,
          [organizationId],
        )
        .catch(() => [{ cnt: 0 }]),
      dbConfig
        .query(
          `SELECT COUNT(*)::int AS cnt
           FROM complaints
           WHERE organization_id = $1
             AND is_deleted = FALSE
             AND COALESCE(is_remark, FALSE) = TRUE
             AND LOWER(COALESCE(status, '')) NOT IN ('resolved', 'closed', 'cancelled')`,
          [organizationId],
        )
        .catch(() => [{ cnt: 0 }]),
      dbConfig
        .query(
          `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(q.grand_total), 0)::numeric AS val
           FROM quotations q
           LEFT JOIN quotation_statuses qs ON qs.quotation_status_id = q.quotation_status_id
           WHERE q.organization_id = $1
             AND q.is_deleted = FALSE
             AND LOWER(COALESCE(qs.name, '')) NOT IN ('accepted', 'rejected', 'expired', 'cancelled')`,
          [organizationId],
        )
        .catch(() => [{ cnt: 0, val: 0 }]),
      dbConfig
        .query(
          `SELECT COUNT(*)::int AS cnt
           FROM follow_ups
           WHERE organization_id = $1
             AND is_deleted = FALSE
             AND status = 'Scheduled'
             AND scheduled_at < $2`,
          [organizationId, todayStartSec],
        )
        .catch(() => [{ cnt: 0 }]),
      dbConfig
        .query(
          `SELECT COALESCE(SUM(GREATEST(0, COALESCE(customer_paid_amount, 0) - COALESCE(cash_handed_over, 0))), 0)::numeric AS amt
           FROM customer_service_requests
           WHERE organization_id = $1
             AND is_deleted = FALSE
             AND LOWER(COALESCE(status, '')) IN ('completed', 'closed', 'pending verification')`,
          [organizationId],
        )
        .catch(() => [{ amt: 0 }]),
      dbConfig
        .query(
          `SELECT
             r.referral_id AS "referralId",
             r.code,
             r.name,
             r.referral_category AS "referralCategory",
             (SELECT COUNT(*)::int FROM leads l WHERE l.organization_id = r.organization_id AND l.referral_id = r.referral_id AND l.is_deleted = FALSE) AS "leadsCount",
             (SELECT COUNT(*)::int FROM quotations q WHERE q.organization_id = r.organization_id AND q.referral_id = r.referral_id AND q.is_deleted = FALSE) AS "quotesCount",
             COALESCE((
               SELECT SUM(i.grand_total)::numeric
               FROM invoices i
               WHERE i.organization_id = r.organization_id
                 AND i.sales_referral_id = r.referral_id
                 AND i.is_deleted = FALSE
                 AND i.status <> 'Cancelled'
             ), 0) AS "businessGenerated"
           FROM referrals r
           WHERE r.organization_id = $1 AND r.is_deleted = FALSE AND r.status = 'Active'
           ORDER BY "businessGenerated" DESC, "leadsCount" DESC, "quotesCount" DESC
           LIMIT 5`,
          [organizationId],
        )
        .catch(() => []),
    ]);

    return {
      period: win.period,
      periodLabel: win.periodLabel,
      revenueWindow: query.revenueWindow,
      fromDate: win.fromSec,
      toDate: win.toSec,
      kpis: {
        revenue: makeKpi(totalRevCurr, totalRevPrev, win.periodLabel),
        salesOrders: makeKpi(Number(sCurr.cnt || 0), sPrev ? Number(sPrev.cnt || 0) : null),
        servicesDone: makeKpi(Number(srvCurr.completed || 0), srvPrev ? Number(srvPrev.completed || 0) : null),
        pendingCalls: makeKpi(Number(srvCurr.pending || 0), srvPrev ? Number(srvPrev.pending || 0) : null),
        amcRenewalsDue: makeKpi(amcDueCnt, null, 'Due in 30 days'),
        warrantyExpiring: makeKpi(warrantyExpCnt, null, 'Next 15 days'),
        completedCalls: makeKpi(Number(srvCurr.completed || 0), srvPrev ? Number(srvPrev.completed || 0) : null),
        inventoryValue: makeKpi(Number(inv.value || 0), null, 'Current stock valuation'),
        lowStockItems: makeKpi(Number(inv.low_stock || 0), null, 'At or below reorder level'),
        collections: makeKpi(collCurr, collPrev),
        expenses: makeKpi(expCurr, expPrev),
        netProfit: makeKpi(profitCurr, profitPrev),
      },
      revenueSeries,
      salesPipeline: {
        stages: pipelineRows.map((s) => ({
          stage: s.stage,
          count: Number(s.count || 0),
          value: Math.round(Number(s.value || 0)),
        })),
        totalWeightedValue: Math.round(totalWeightedValue),
      },
      serviceTrends,
      categoryMix,
      topStaff,
      todaysServiceCalls: todayCallsRows,
      actionAlerts: {
        overdueDuesCount: Number(dues.cnt || 0),
        overdueDuesAmount: Math.round(Number(dues.amount || 0)),
        amcExpiring30d: amcDueCnt,
        lowStockCount: Number(inv.low_stock || 0),
        pendingFollowUpsToday,
      },
      pulse: {
        openComplaintsCount: Number(complaintsPulseRows?.[0]?.cnt || 0),
        pendingRemarksCount: Number(remarksPulseRows?.[0]?.cnt || 0),
        openQuotationsCount: Number(quotesPulseRows?.[0]?.cnt || 0),
        openQuotationsValue: Math.round(Number(quotesPulseRows?.[0]?.val || 0)),
        overdueFollowUpsCount: Number(overdueFuRows?.[0]?.cnt || 0),
        staffCashInHandAmount: Math.round(Number(staffCashRows?.[0]?.amt || 0)),
        topReferrals: (topRefRows as Array<Record<string, unknown>>).map((r) => ({
          referralId: String(r.referralId),
          code: String(r.code || ''),
          name: String(r.name || ''),
          referralCategory: String(r.referralCategory || ''),
          leadsCount: Number(r.leadsCount || 0),
          quotesCount: Number(r.quotesCount || 0),
          businessGenerated: Math.round(Number(r.businessGenerated || 0)),
        })),
      },
    };
  }
}
