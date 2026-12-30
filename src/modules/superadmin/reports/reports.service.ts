import { Service } from 'typedi';
import { dbConfig } from '../../../config/db';
import { ApiError } from '../../../models/api-error';
import { SuperAdminAuditLog } from '../../../models/entities/super-admin-audit-log';
import { unixSeconds } from '../../../utils/unix-time';

function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return `"${s.replace(/"/g, '""')}"`;
  };
  return [
    headers.map(esc).join(','),
    ...rows.map((r) => headers.map((h) => esc(r[h])).join(',')),
  ].join('\r\n');
}

@Service()
export class SuperAdminReportsService {
  async generateCsvReport(
    reportType: string,
    superAdminId: string,
    fromTs?: number,
    toTs?: number,
    ipAddress?: string | null,
  ): Promise<{ filename: string; csv: string }> {
    let rows: Record<string, unknown>[] = [];
    const now = unixSeconds();

    switch (reportType) {
      case 'organizations':
      case 'active-inactive-organizations': {
        rows = await dbConfig.query(
          `SELECT o.organization_id, o.name, o.slug, o.contact_email, o.contact_mobile,
                  COALESCE(o.status, CASE WHEN o.is_active THEN 'active' ELSE 'inactive' END) AS status,
                  o.plan_name, o.created_date
           FROM organizations o
           ORDER BY o.created_date DESC`,
        );
        break;
      }
      case 'organization-users': {
        rows = await dbConfig.query(
          `SELECT u.user_id, u.full_name, u.email, u.mobile_number, o.name AS organization_name,
                  COALESCE(sr.name, r.name, 'User') AS role_name, u.is_active, u.created_date, u.last_login_date
           FROM users u
           LEFT JOIN organizations o ON o.organization_id = u.organization_id
           LEFT JOIN security_roles sr ON sr.security_role_id = u.security_role_id
           LEFT JOIN roles r ON r.role_id = u.role_id
           ORDER BY o.name ASC, u.created_date DESC`,
        );
        break;
      }
      case 'daily-logins':
      case 'logouts':
      case 'failed-logins': {
        const eventTypes =
          reportType === 'daily-logins'
            ? ['login_success', 'session_active']
            : reportType === 'logouts'
              ? ['logout']
              : ['login_failed'];
        const params: unknown[] = [eventTypes];
        let dateFilter = '';
        if (fromTs) {
          params.push(fromTs);
          dateFilter += ` AND l.event_timestamp >= $${params.length}`;
        }
        if (toTs) {
          params.push(toTs);
          dateFilter += ` AND l.event_timestamp <= $${params.length}`;
        }
        rows = await dbConfig.query(
          `SELECT l.log_id, o.name AS organization_name, l.username_or_email, l.role_name,
                  l.event_type, l.authentication_result, l.failure_reason_code,
                  l.device_type, l.browser_info, l.ip_address, l.event_timestamp
           FROM login_activity_logs l
           LEFT JOIN organizations o ON o.organization_id = l.organization_id
           WHERE l.event_type = ANY($1::text[]) ${dateFilter}
           ORDER BY l.event_timestamp DESC
           LIMIT 5000`,
          params,
        );
        break;
      }
      case 'user-sessions': {
        rows = await dbConfig.query(
          `SELECT s.session_id, o.name AS organization_name, u.full_name, u.email,
                  s.login_at, s.logout_at, s.last_seen_at, s.session_status, s.logout_type,
                  s.duration_seconds, s.device_type, s.browser_info, s.ip_address
           FROM user_sessions s
           LEFT JOIN users u ON u.user_id = s.user_id
           LEFT JOIN organizations o ON o.organization_id = s.organization_id
           ORDER BY s.login_at DESC
           LIMIT 5000`,
        );
        break;
      }
      case 'organization-activity':
      case 'monthly-usage': {
        rows = await dbConfig.query(
          `SELECT o.organization_id, o.name AS organization_name, o.slug,
                  COUNT(DISTINCT u.user_id)::int AS total_users,
                  COUNT(DISTINCT us.session_id)::int AS total_sessions,
                  MAX(us.last_seen_at) AS last_active_at
           FROM organizations o
           LEFT JOIN users u ON u.organization_id = o.organization_id
           LEFT JOIN user_sessions us ON us.organization_id = o.organization_id
           GROUP BY o.organization_id, o.name, o.slug
           ORDER BY total_sessions DESC`,
        );
        break;
      }
      case 'audit-logs': {
        rows = await dbConfig.query(
          `SELECT a.audit_id, sa.username AS super_admin, a.action, a.target_type, a.target_id,
                  a.result, a.ip_address, a.created_at
           FROM super_admin_audit_logs a
           LEFT JOIN super_admins sa ON sa.super_admin_id = a.super_admin_id
           ORDER BY a.created_at DESC
           LIMIT 5000`,
        );
        break;
      }
      default:
        throw new ApiError('SuperAdmin.reports', `Unsupported report type: ${reportType}`, 400);
    }

    await dbConfig.getRepository(SuperAdminAuditLog).save(
      dbConfig.getRepository(SuperAdminAuditLog).create({
        superAdminId,
        action: 'report.export',
        targetType: 'report',
        targetId: reportType,
        result: 'success',
        metadata: { rowCount: rows.length },
        ipAddress: ipAddress ?? null,
        createdAt: now,
      }),
    );

    return {
      filename: `superadmin-${reportType}-${new Date().toISOString().slice(0, 10)}.csv`,
      csv: toCsv(rows),
    };
  }
}
