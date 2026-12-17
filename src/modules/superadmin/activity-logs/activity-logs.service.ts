import { Service } from 'typedi';
import { dbConfig } from '../../../config/db';

@Service()
export class SuperAdminActivityLogsService {
  async listLoginActivity(filter: {
    eventType?: string;
    organizationId?: string;
    result?: string;
    search?: string;
    fromTs?: number;
    toTs?: number;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, filter.page ?? 1);
    const limit = Math.min(100, Math.max(1, filter.limit ?? 25));

    const params: unknown[] = [];
    const where: string[] = ['1 = 1'];

    if (filter.eventType && filter.eventType !== 'all') {
      params.push(filter.eventType);
      where.push(`l.event_type = $${params.length}`);
    }
    if (filter.organizationId && filter.organizationId !== 'all') {
      params.push(filter.organizationId);
      where.push(`l.organization_id = $${params.length}`);
    }
    if (filter.result && filter.result !== 'all') {
      params.push(filter.result);
      where.push(`l.authentication_result = $${params.length}`);
    }
    if (filter.fromTs) {
      params.push(filter.fromTs);
      where.push(`l.event_timestamp >= $${params.length}`);
    }
    if (filter.toTs) {
      params.push(filter.toTs);
      where.push(`l.event_timestamp <= $${params.length}`);
    }
    if (filter.search?.trim()) {
      params.push(`%${filter.search.trim()}%`);
      const p = `$${params.length}`;
      where.push(`(l.username_or_email ILIKE ${p} OR COALESCE(o.name, '') ILIKE ${p} OR COALESCE(l.failure_reason_code, '') ILIKE ${p})`);
    }

    const whereSql = where.join(' AND ');
    const countRows = await dbConfig.query(
      `SELECT COUNT(*)::int AS total
       FROM login_activity_logs l
       LEFT JOIN organizations o ON o.organization_id = l.organization_id
       WHERE ${whereSql}`,
      params,
    );
    const total = Number(countRows[0]?.total ?? 0);

    const rows = await dbConfig.query(
      `SELECT
        l.log_id AS "logId",
        l.user_id AS "userId",
        u.full_name AS "fullName",
        l.organization_id AS "organizationId",
        o.name AS "organizationName",
        l.username_or_email AS "usernameOrEmail",
        l.role_name AS "roleName",
        l.session_id AS "sessionId",
        l.event_type AS "eventType",
        l.authentication_result AS "authenticationResult",
        l.failure_reason_code AS "failureReasonCode",
        l.device_type AS "deviceType",
        l.browser_info AS "browserInfo",
        l.ip_address AS "ipAddress",
        l.event_timestamp AS "eventTimestamp"
      FROM login_activity_logs l
      LEFT JOIN users u ON u.user_id = l.user_id
      LEFT JOIN organizations o ON o.organization_id = l.organization_id
      WHERE ${whereSql}
      ORDER BY l.event_timestamp DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit],
    );

    return {
      items: rows.map((r: any) => ({ ...r, eventTimestamp: Number(r.eventTimestamp) })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
    };
  }

  async listAuditLogs(filter: { action?: string; search?: string; page?: number; limit?: number }) {
    const page = Math.max(1, filter.page ?? 1);
    const limit = Math.min(100, Math.max(1, filter.limit ?? 25));

    const params: unknown[] = [];
    const where: string[] = ['1 = 1'];
    if (filter.action && filter.action !== 'all') {
      params.push(filter.action);
      where.push(`a.action = $${params.length}`);
    }
    if (filter.search?.trim()) {
      params.push(`%${filter.search.trim()}%`);
      const p = `$${params.length}`;
      where.push(`(a.action ILIKE ${p} OR a.target_type ILIKE ${p} OR COALESCE(a.target_id, '') ILIKE ${p} OR COALESCE(sa.username, '') ILIKE ${p})`);
    }

    const whereSql = where.join(' AND ');
    const countRows = await dbConfig.query(
      `SELECT COUNT(*)::int AS total
       FROM super_admin_audit_logs a
       LEFT JOIN super_admins sa ON sa.super_admin_id = a.super_admin_id
       WHERE ${whereSql}`,
      params,
    );
    const total = Number(countRows[0]?.total ?? 0);

    const rows = await dbConfig.query(
      `SELECT
        a.audit_id AS "auditId",
        a.super_admin_id AS "superAdminId",
        sa.username AS "superAdminUsername",
        sa.email AS "superAdminEmail",
        a.action AS action,
        a.target_type AS "targetType",
        a.target_id AS "targetId",
        a.result AS result,
        a.metadata AS metadata,
        a.ip_address AS "ipAddress",
        a.created_at AS "createdAt"
      FROM super_admin_audit_logs a
      LEFT JOIN super_admins sa ON sa.super_admin_id = a.super_admin_id
      WHERE ${whereSql}
      ORDER BY a.created_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit],
    );

    return {
      items: rows.map((r: any) => ({ ...r, createdAt: Number(r.createdAt) })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
    };
  }
}
