import { Service } from 'typedi';
import { dbConfig } from '../../../config/db';
import { unixSeconds } from '../../../utils/unix-time';

@Service()
export class SuperAdminAnalyticsService {
  async getUsageAnalytics(days = 30) {
    const now = unixSeconds();
    const safeDays = Math.min(365, Math.max(1, days));
    const windowStart = now - safeDays * 86400;
    const dayStart = now - 86400;
    const monthStart = now - 30 * 86400;

    const [orgMetrics, dailyLoginSeries, moduleTotals] = await Promise.all([
      dbConfig.query(
        `SELECT
          o.organization_id AS "organizationId",
          o.name AS "organizationName",
          o.slug AS "organizationCode",
          COALESCE(o.status, CASE WHEN o.is_active THEN 'active' ELSE 'inactive' END) AS status,
          COUNT(DISTINCT u.user_id)::int AS "totalUsers",
          COUNT(DISTINCT CASE WHEN us.last_seen_at >= $1 THEN us.user_id END)::int AS dau,
          COUNT(DISTINCT CASE WHEN us.last_seen_at >= $2 THEN us.user_id END)::int AS mau,
          COUNT(DISTINCT CASE WHEN us.login_at >= $3 THEN us.session_id END)::int AS "loginFrequency",
          COALESCE(AVG(us.duration_seconds) FILTER (WHERE us.login_at >= $3 AND us.duration_seconds IS NOT NULL), 0)::int AS "avgSessionDurationSeconds",
          MAX(us.last_seen_at) AS "lastActiveAt",
          COALESCE(po.cnt, 0)::int AS "purchaseCount",
          COALESCE(so.cnt, 0)::int AS "salesCount",
          COALESCE(sr.cnt, 0)::int AS "serviceCount"
        FROM organizations o
        LEFT JOIN users u ON u.organization_id = o.organization_id
        LEFT JOIN user_sessions us ON us.organization_id = o.organization_id
        LEFT JOIN (SELECT organization_id, COUNT(*) AS cnt FROM purchase_orders WHERE is_deleted = FALSE GROUP BY organization_id) po ON po.organization_id = o.organization_id
        LEFT JOIN (SELECT organization_id, COUNT(*) AS cnt FROM sales_orders WHERE is_deleted = FALSE GROUP BY organization_id) so ON so.organization_id = o.organization_id
        LEFT JOIN (SELECT organization_id, COUNT(*) AS cnt FROM customer_service_requests WHERE is_deleted = FALSE GROUP BY organization_id) sr ON sr.organization_id = o.organization_id
        GROUP BY o.organization_id, o.name, o.slug, o.status, o.is_active, po.cnt, so.cnt, sr.cnt
        ORDER BY "loginFrequency" DESC, "totalUsers" DESC`,
        [dayStart, monthStart, windowStart],
      ),
      dbConfig.query(
        `SELECT
          TO_CHAR(TO_TIMESTAMP(event_timestamp + 19800), 'YYYY-MM-DD') AS day,
          COUNT(*) FILTER (WHERE event_type = 'login_success')::int AS logins,
          COUNT(*) FILTER (WHERE event_type = 'logout')::int AS logouts,
          COUNT(*) FILTER (WHERE event_type = 'login_failed')::int AS failed
        FROM login_activity_logs
        WHERE event_timestamp >= $1
        GROUP BY 1
        ORDER BY 1 ASC`,
        [windowStart],
      ),
      dbConfig.query(
        `SELECT
          (SELECT COUNT(*)::int FROM purchase_orders WHERE is_deleted = FALSE) AS purchases,
          (SELECT COUNT(*)::int FROM sales_orders WHERE is_deleted = FALSE) AS sales,
          (SELECT COUNT(*)::int FROM customer_service_requests WHERE is_deleted = FALSE) AS services,
          (SELECT COUNT(*)::int FROM invoices WHERE is_deleted = FALSE) AS invoices`,
      ),
    ]);

    return {
      windowDays: safeDays,
      organizations: orgMetrics.map((r: any) => ({
        ...r,
        totalUsers: Number(r.totalUsers),
        dau: Number(r.dau),
        mau: Number(r.mau),
        loginFrequency: Number(r.loginFrequency),
        avgSessionDurationSeconds: Number(r.avgSessionDurationSeconds),
        lastActiveAt: r.lastActiveAt ? Number(r.lastActiveAt) : null,
        purchaseCount: Number(r.purchaseCount),
        salesCount: Number(r.salesCount),
        serviceCount: Number(r.serviceCount),
      })),
      dailyActivity: dailyLoginSeries.map((r: any) => ({
        day: r.day,
        logins: Number(r.logins),
        logouts: Number(r.logouts),
        failed: Number(r.failed),
      })),
      moduleTotals: moduleTotals[0] || { purchases: 0, sales: 0, services: 0, invoices: 0 },
    };
  }
}
