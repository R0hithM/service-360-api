import { Service } from 'typedi';
import { dbConfig } from '../../../config/db';
import { unixSeconds } from '../../../utils/unix-time';
import { SessionTrackingService } from '../sessions/sessions.service';
import { OrganizationUsageAggregatorService } from '../usage/usage-aggregator.service';

export type DashboardRangePreset = 'today' | 'yesterday' | '7d' | '30d' | 'custom';

function getRangeBounds(preset: DashboardRangePreset, fromDate?: string, toDate?: string) {
  const now = new Date();
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const startOfIstDay = (d: Date) => {
    const s = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0));
    return Math.floor((s.getTime() - istOffsetMs) / 1000);
  };
  const todayStart = startOfIstDay(istNow);
  const nowSec = unixSeconds();

  if (preset === 'today') return { fromTs: todayStart, toTs: nowSec };
  if (preset === 'yesterday') return { fromTs: todayStart - 86400, toTs: todayStart - 1 };
  if (preset === '30d') return { fromTs: todayStart - 29 * 86400, toTs: nowSec };
  if (preset === 'custom' && fromDate && toDate) {
    const f = Math.floor((new Date(`${fromDate}T00:00:00Z`).getTime() - istOffsetMs) / 1000);
    const t = Math.floor((new Date(`${toDate}T23:59:59Z`).getTime() - istOffsetMs) / 1000);
    if (Number.isFinite(f) && Number.isFinite(t)) return { fromTs: f, toTs: t };
  }
  return { fromTs: todayStart - 6 * 86400, toTs: nowSec };
}

@Service()
export class SuperAdminDashboardService {
  constructor(
    private readonly sessionsService: SessionTrackingService,
    private readonly usageAggregator: OrganizationUsageAggregatorService,
  ) {}

  async getOverview(preset: DashboardRangePreset = '7d', fromDate?: string, toDate?: string) {
    await Promise.all([
      this.sessionsService.expireStaleSessions(),
      this.usageAggregator.ensureFreshSnapshots(),
    ]);
    const { fromTs, toTs } = getRangeBounds(preset, fromDate, toDate);
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    const istNow = new Date(Date.now() + istOffsetMs);
    const todayStart = Math.floor(
      (Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - istOffsetMs) / 1000,
    );
    const onlineCutoff = unixSeconds() - 300;

    const [
      orgCountsRows,
      userCountsRows,
      todayEventsRows,
      rangeSessionRows,
      failedRangeRows,
      orgRegTrendRows,
      orgDistributionRows,
      recentUsersRows,
      onlineUsersRows,
      resourceSnapshotRows,
      physicalDbBytes,
      highStorageOrgsRows,
      recentOrgsRows,
      latestOrgActivitiesRows,
      orgsLoggedInTodayRows,
    ] = await Promise.all([
      dbConfig.query(
        `SELECT
          COUNT(*)::int AS total_orgs,
          COUNT(*) FILTER (WHERE COALESCE(status, CASE WHEN is_active THEN 'active' ELSE 'inactive' END) = 'active')::int AS active_orgs,
          COUNT(*) FILTER (WHERE COALESCE(status, CASE WHEN is_active THEN 'active' ELSE 'inactive' END) = 'inactive')::int AS inactive_orgs,
          COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended_orgs,
          COUNT(*) FILTER (WHERE created_date >= $1)::int AS new_orgs_today
        FROM organizations`,
        [todayStart],
      ),
      dbConfig.query(
        `SELECT
          COUNT(*)::int AS total_users,
          COUNT(*) FILTER (WHERE is_active = TRUE)::int AS active_users,
          COUNT(*) FILTER (WHERE is_active = FALSE)::int AS inactive_users
        FROM users`,
      ),
      dbConfig.query(
        `SELECT
          COUNT(*) FILTER (WHERE event_type = 'login_success' AND event_timestamp >= $1)::int AS logins_today,
          COUNT(DISTINCT user_id) FILTER (WHERE event_type IN ('login_success', 'session_active') AND event_timestamp >= $1)::int AS users_logged_in_today,
          COUNT(DISTINCT organization_id) FILTER (WHERE event_type IN ('login_success', 'session_active') AND event_timestamp >= $1 AND organization_id IS NOT NULL)::int AS orgs_logged_in_today,
          COUNT(*) FILTER (WHERE event_type = 'logout' AND event_timestamp >= $1)::int AS logouts_today,
          COUNT(*) FILTER (WHERE event_type = 'login_failed' AND event_timestamp >= $1)::int AS failed_today
        FROM login_activity_logs`,
        [todayStart],
      ),
      dbConfig.query(
        `SELECT
          COUNT(*)::int AS total_sessions,
          COUNT(*) FILTER (WHERE session_status = 'active')::int AS active_sessions,
          MIN(login_at) AS first_login_at,
          MAX(login_at) AS last_login_at,
          MAX(logout_at) AS last_logout_at,
          COALESCE(AVG(duration_seconds) FILTER (WHERE duration_seconds IS NOT NULL), 0)::int AS avg_duration_seconds
        FROM user_sessions
        WHERE login_at >= $1 AND login_at <= $2`,
        [fromTs, toTs],
      ),
      dbConfig.query(
        `SELECT COUNT(*)::int AS failed_attempts
         FROM login_activity_logs
         WHERE event_type = 'login_failed' AND event_timestamp >= $1 AND event_timestamp <= $2`,
        [fromTs, toTs],
      ),
      dbConfig.query(
        `SELECT
          TO_CHAR(TO_TIMESTAMP(created_date + 19800), 'YYYY-MM-DD') AS day,
          COUNT(*)::int AS registrations
        FROM organizations
        WHERE created_date >= $1 AND created_date <= $2
        GROUP BY 1
        ORDER BY 1 ASC`,
        [fromTs, toTs],
      ),
      dbConfig.query(
        `SELECT
          o.organization_id AS "organizationId",
          o.name AS "organizationName",
          o.slug AS "organizationCode",
          COALESCE(o.status, CASE WHEN o.is_active THEN 'active' ELSE 'inactive' END) AS status,
          COUNT(DISTINCT u.user_id)::int AS "userCount",
          COUNT(DISTINCT CASE WHEN us.login_at >= $1 THEN us.session_id END)::int AS "sessionCount",
          MAX(us.login_at) AS "lastLoginAt"
        FROM organizations o
        LEFT JOIN users u ON u.organization_id = o.organization_id
        LEFT JOIN user_sessions us ON us.organization_id = o.organization_id
        GROUP BY o.organization_id, o.name, o.slug, o.status, o.is_active
        ORDER BY "sessionCount" DESC, "userCount" DESC
        LIMIT 20`,
        [fromTs],
      ),
      dbConfig.query(
        `SELECT
          u.user_id AS "userId",
          u.full_name AS "fullName",
          u.email AS email,
          o.name AS "organizationName",
          u.created_date AS "createdDate",
          u.last_login_date AS "lastLoginDate"
        FROM users u
        LEFT JOIN organizations o ON o.organization_id = u.organization_id
        ORDER BY u.created_date DESC
        LIMIT 8`,
      ),
      dbConfig.query(
        `SELECT
           COUNT(DISTINCT user_id)::int AS online_users,
           COUNT(DISTINCT organization_id)::int AS online_orgs
         FROM user_sessions
         WHERE session_status = 'active' AND last_seen_at >= $1`,
        [onlineCutoff],
      ),
      dbConfig.query(
        `SELECT
           COALESCE(SUM(database_size_bytes), 0)::bigint AS logical_db_bytes,
           COALESCE(SUM(file_storage_bytes), 0)::bigint AS file_storage_bytes,
           COALESCE(SUM(file_count), 0)::int AS total_files,
           COALESCE(SUM(total_customers), 0)::int AS total_customers,
           COALESCE(SUM(total_invoices), 0)::int AS total_invoices,
           COALESCE(SUM(total_products), 0)::int AS total_products
         FROM organization_usage_snapshots`,
      ),
      this.usageAggregator.getPhysicalDatabaseBytes(),
      dbConfig.query(
        `SELECT
           o.organization_id AS "organizationId",
           o.name AS "organizationName",
           o.slug AS "organizationCode",
           COALESCE(s.database_size_bytes, 0)::bigint AS "databaseSizeBytes",
           COALESCE(s.file_storage_bytes, 0)::bigint AS "fileStorageBytes"
         FROM organizations o
         LEFT JOIN organization_usage_snapshots s ON s.organization_id = o.organization_id
         ORDER BY COALESCE(s.database_size_bytes, 0) + COALESCE(s.file_storage_bytes, 0) DESC
         LIMIT 5`,
      ),
      dbConfig.query(
        `SELECT
           organization_id AS "organizationId",
           name AS "organizationName",
           slug AS "organizationCode",
           created_date AS "createdDate",
           COALESCE(status, CASE WHEN is_active THEN 'active' ELSE 'inactive' END) AS status
         FROM organizations
         ORDER BY created_date DESC
         LIMIT 5`,
      ),
      dbConfig.query(
        `SELECT
           a.activity_id AS "activityId",
           a.organization_id AS "organizationId",
           o.name AS "organizationName",
           COALESCE(a.actor_name, 'System') AS "actorName",
           a.activity_type AS "activityType",
           a.description,
           a.created_at AS "createdAt"
         FROM organization_activity_logs a
         LEFT JOIN organizations o ON o.organization_id = a.organization_id
         ORDER BY a.created_at DESC
         LIMIT 10`,
      ).catch(() => []),
      dbConfig.query(
        `SELECT
           o.organization_id AS "organizationId",
           o.name AS "organizationName",
           o.slug AS "organizationCode",
           COUNT(*) FILTER (WHERE l.event_type = 'login_success')::int AS "loginCount",
           COUNT(DISTINCT l.user_id)::int AS "uniqueUsers",
           MAX(l.event_timestamp) AS "lastLoginAt"
         FROM login_activity_logs l
         JOIN organizations o ON o.organization_id = l.organization_id
         WHERE l.event_type IN ('login_success', 'session_active')
           AND l.event_timestamp >= $1
         GROUP BY o.organization_id, o.name, o.slug
         ORDER BY "lastLoginAt" DESC`,
        [todayStart],
      ),
    ]);

    const orgC = orgCountsRows[0] || {};
    const usrC = userCountsRows[0] || {};
    const todC = todayEventsRows[0] || {};
    const sesC = rangeSessionRows[0] || {};
    const failC = failedRangeRows[0] || {};
    const onlineC = onlineUsersRows[0] || {};
    const resC = resourceSnapshotRows[0] || {};
    const logicalDbBytes = Number(resC.logical_db_bytes ?? 0);
    const fileStorageBytes = Number(resC.file_storage_bytes ?? 0);

    return {
      range: { preset, fromTs, toTs },
      kpis: {
        totalOrganizations: Number(orgC.total_orgs ?? 0),
        activeOrganizations: Number(orgC.active_orgs ?? 0),
        inactiveOrganizations: Number(orgC.inactive_orgs ?? 0),
        suspendedOrganizations: Number(orgC.suspended_orgs ?? 0),
        currentlyActiveOrganizations: Number(onlineC.online_orgs ?? 0),
        totalRegisteredUsers: Number(usrC.total_users ?? 0),
        currentlyActiveUsers: Number(sesC.active_sessions ?? 0),
        currentlyOnlineUsers: Number(onlineC.online_users ?? 0),
        disabledUsers: Number(usrC.inactive_users ?? 0),
        usersLoggedInToday: Number(todC.users_logged_in_today ?? 0),
        organizationsLoggedInToday: Number(todC.orgs_logged_in_today ?? 0),
        totalLoginsToday: Number(todC.logins_today ?? 0),
        totalLogoutsToday: Number(todC.logouts_today ?? 0),
        newOrganizationsToday: Number(orgC.new_orgs_today ?? 0),
        failedLoginAttempts: Number(failC.failed_attempts ?? 0),
      },
      resourceConsumption: {
        logicalDatabaseBytes: logicalDbBytes,
        physicalDatabaseBytes: Number(physicalDbBytes || 0),
        fileStorageBytes,
        totalStorageBytes: logicalDbBytes + fileStorageBytes,
        totalFiles: Number(resC.total_files ?? 0),
        totalCustomers: Number(resC.total_customers ?? 0),
        totalInvoices: Number(resC.total_invoices ?? 0),
        totalProducts: Number(resC.total_products ?? 0),
      },
      activityOverview: {
        highStorageOrganizations: highStorageOrgsRows.map((r: any) => ({
          ...r,
          databaseSizeBytes: Number(r.databaseSizeBytes || 0),
          fileStorageBytes: Number(r.fileStorageBytes || 0),
          totalStorageBytes: Number(r.databaseSizeBytes || 0) + Number(r.fileStorageBytes || 0),
        })),
        recentOrganizations: recentOrgsRows.map((r: any) => ({
          ...r,
          createdDate: Number(r.createdDate || 0),
        })),
        latestActivities: latestOrgActivitiesRows.map((r: any) => ({
          ...r,
          createdAt: Number(r.createdAt || 0),
        })),
        organizationsLoggedInToday: orgsLoggedInTodayRows.map((r: any) => ({
          ...r,
          loginCount: Number(r.loginCount || 0),
          uniqueUsers: Number(r.uniqueUsers || 0),
          lastLoginAt: r.lastLoginAt ? Number(r.lastLoginAt) : null,
        })),
      },
      userAnalytics: {
        totalUsers: Number(usrC.total_users ?? 0),
        activeUsers: Number(usrC.active_users ?? 0),
        inactiveUsers: Number(usrC.inactive_users ?? 0),
        currentlyOnline: Number(sesC.active_sessions ?? 0),
        recentUsers: recentUsersRows.map((r: any) => ({
          ...r,
          createdDate: Number(r.createdDate),
          lastLoginDate: r.lastLoginDate ? Number(r.lastLoginDate) : null,
        })),
      },
      loginLogoutAnalytics: {
        totalLoginsToday: Number(todC.logins_today ?? 0),
        totalLogoutsToday: Number(todC.logouts_today ?? 0),
        firstLoginAt: sesC.first_login_at ? Number(sesC.first_login_at) : null,
        lastLoginAt: sesC.last_login_at ? Number(sesC.last_login_at) : null,
        lastLogoutAt: sesC.last_logout_at ? Number(sesC.last_logout_at) : null,
        totalSessions: Number(sesC.total_sessions ?? 0),
        avgSessionDurationSeconds: Number(sesC.avg_duration_seconds ?? 0),
        failedLoginAttempts: Number(failC.failed_attempts ?? 0),
        currentlyActiveSessions: Number(sesC.active_sessions ?? 0),
      },
      organizationAnalytics: {
        registrationTrend: orgRegTrendRows.map((r: any) => ({
          day: r.day,
          registrations: Number(r.registrations),
        })),
        topOrganizations: orgDistributionRows.map((r: any) => ({
          ...r,
          userCount: Number(r.userCount),
          sessionCount: Number(r.sessionCount),
          lastLoginAt: r.lastLoginAt ? Number(r.lastLoginAt) : null,
        })),
      },
    };
  }

  async getKpiDetails(
    metric: string,
    preset: DashboardRangePreset = '7d',
    fromDate?: string,
    toDate?: string,
  ) {
    await this.sessionsService.expireStaleSessions();
    const { fromTs, toTs } = getRangeBounds(preset, fromDate, toDate);
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    const istNow = new Date(Date.now() + istOffsetMs);
    const todayStart = Math.floor(
      (Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - istOffsetMs) / 1000,
    );

    if (
      metric === 'total_organizations' ||
      metric === 'active_organizations' ||
      metric === 'inactive_organizations' ||
      metric === 'suspended_organizations' ||
      metric === 'new_organizations_today'
    ) {
      let where = '1 = 1';
      const params: unknown[] = [];
      if (metric === 'active_organizations') {
        where = `COALESCE(o.status, CASE WHEN o.is_active THEN 'active' ELSE 'inactive' END) = 'active'`;
      } else if (metric === 'inactive_organizations') {
        where = `COALESCE(o.status, CASE WHEN o.is_active THEN 'active' ELSE 'inactive' END) = 'inactive'`;
      } else if (metric === 'suspended_organizations') {
        where = `o.status = 'suspended'`;
      } else if (metric === 'new_organizations_today') {
        params.push(todayStart);
        where = `o.created_date >= $1`;
      }
      const rows = await dbConfig.query(
        `SELECT
           o.organization_id AS id,
           o.organization_id AS "organizationId",
           o.name AS title,
           o.slug AS subtitle,
           COALESCE(o.status, CASE WHEN o.is_active THEN 'active' ELSE 'inactive' END) AS badge,
           o.created_date AS timestamp
         FROM organizations o
         WHERE ${where}
         ORDER BY o.created_date DESC
         LIMIT 100`,
        params,
      );
      return {
        kind: 'organizations',
        items: rows.map((r: any) => ({ ...r, timestamp: Number(r.timestamp || 0) })),
      };
    }

    if (metric === 'total_users') {
      const rows = await dbConfig.query(
        `SELECT
           u.user_id AS id,
           u.organization_id AS "organizationId",
           u.full_name AS title,
           COALESCE(o.name, '—') || ' · ' || u.email AS subtitle,
           CASE WHEN u.is_active THEN 'Active' ELSE 'Disabled' END AS badge,
           COALESCE(u.last_login_date, u.created_date) AS timestamp
         FROM users u
         LEFT JOIN organizations o ON o.organization_id = u.organization_id
         ORDER BY u.created_date DESC
         LIMIT 100`,
      );
      return {
        kind: 'users',
        items: rows.map((r: any) => ({ ...r, timestamp: Number(r.timestamp || 0) })),
      };
    }

    if (metric === 'currently_active_users') {
      const rows = await dbConfig.query(
        `SELECT
           s.session_id AS id,
           s.organization_id AS "organizationId",
           COALESCE(u.full_name, u.email, 'User') AS title,
           COALESCE(o.name, '—') || ' · ' || COALESCE(s.device_type, 'Web') AS subtitle,
           'Online' AS badge,
           s.last_seen_at AS timestamp
         FROM user_sessions s
         LEFT JOIN users u ON u.user_id = s.user_id
         LEFT JOIN organizations o ON o.organization_id = s.organization_id
         WHERE s.session_status = 'active' AND s.login_at >= $1 AND s.login_at <= $2
         ORDER BY s.last_seen_at DESC
         LIMIT 100`,
        [fromTs, toTs],
      );
      return {
        kind: 'sessions',
        items: rows.map((r: any) => ({ ...r, timestamp: Number(r.timestamp || 0) })),
      };
    }

    if (metric === 'orgs_logged_in_today') {
      const rows = await dbConfig.query(
        `SELECT
           o.organization_id AS id,
           o.organization_id AS "organizationId",
           o.name AS title,
           o.slug || ' · ' || COUNT(DISTINCT l.user_id)::int || ' user(s) · ' || COUNT(*) FILTER (WHERE l.event_type = 'login_success')::int || ' login(s)' AS subtitle,
           'Logged In' AS badge,
           MAX(l.event_timestamp) AS timestamp
         FROM login_activity_logs l
         JOIN organizations o ON o.organization_id = l.organization_id
         WHERE l.event_type IN ('login_success', 'session_active') AND l.event_timestamp >= $1
         GROUP BY o.organization_id, o.name, o.slug
         ORDER BY timestamp DESC`,
        [todayStart],
      );
      return {
        kind: 'organizations',
        items: rows.map((r: any) => ({ ...r, timestamp: Number(r.timestamp || 0) })),
      };
    }

    if (
      metric === 'total_logins_today' ||
      metric === 'total_logouts_today' ||
      metric === 'failed_login_attempts'
    ) {
      let where = '';
      let params: unknown[] = [];
      if (metric === 'total_logins_today') {
        where = `l.event_type = 'login_success' AND l.event_timestamp >= $1`;
        params = [todayStart];
      } else if (metric === 'total_logouts_today') {
        where = `l.event_type = 'logout' AND l.event_timestamp >= $1`;
        params = [todayStart];
      } else {
        where = `l.event_type = 'login_failed' AND l.event_timestamp >= $1 AND l.event_timestamp <= $2`;
        params = [fromTs, toTs];
      }
      const rows = await dbConfig.query(
        `SELECT
           l.log_id AS id,
           l.organization_id AS "organizationId",
           l.username_or_email AS title,
           COALESCE(o.name, 'Unmatched') || COALESCE(' · ' || l.failure_reason_code, '') AS subtitle,
           l.event_type AS badge,
           l.event_timestamp AS timestamp
         FROM login_activity_logs l
         LEFT JOIN organizations o ON o.organization_id = l.organization_id
         WHERE ${where}
         ORDER BY l.event_timestamp DESC
         LIMIT 100`,
        params,
      );
      return {
        kind: 'events',
        items: rows.map((r: any) => ({ ...r, timestamp: Number(r.timestamp || 0) })),
      };
    }

    return { kind: 'unknown', items: [] };
  }
}
