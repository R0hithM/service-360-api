import { Service } from 'typedi';
import { dbConfig } from '../../../config/db';
import { ApiError } from '../../../models/api-error';
import { Organization } from '../../../models/entities/organization';
import { SuperAdminAuditLog } from '../../../models/entities/super-admin-audit-log';
import { UserSession } from '../../../models/entities/user-session';
import { unixSeconds } from '../../../utils/unix-time';

@Service()
export class SuperAdminOrganizationsService {
  async list(filter: {
    search?: string;
    status?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, filter.page ?? 1);
    const limit = Math.min(100, Math.max(1, filter.limit ?? 25));

    const params: unknown[] = [];
    const where: string[] = ['1 = 1'];

    if (filter.status && filter.status !== 'all') {
      params.push(filter.status);
      where.push(
        `COALESCE(o.status, CASE WHEN o.is_active THEN 'active' ELSE 'inactive' END) = $${params.length}`,
      );
    }

    if (filter.search?.trim()) {
      params.push(`%${filter.search.trim()}%`);
      const p = `$${params.length}`;
      where.push(
        `(o.name ILIKE ${p} OR o.slug ILIKE ${p} OR COALESCE(o.contact_email, '') ILIKE ${p} OR COALESCE(o.contact_mobile, '') ILIKE ${p})`,
      );
    }

    const whereSql = where.join(' AND ');
    const countRows = await dbConfig.query(
      `SELECT COUNT(*)::int AS total FROM organizations o WHERE ${whereSql}`,
      params,
    );
    const total = Number(countRows[0]?.total ?? 0);

    const listParams = [...params, limit, (page - 1) * limit];
    const rows = await dbConfig.query(
      `SELECT
        o.organization_id AS "organizationId",
        o.name AS "organizationName",
        o.slug AS "organizationCode",
        COALESCE(owner_u.full_name, first_admin.full_name, '—') AS "ownerName",
        COALESCE(o.contact_email, owner_u.email, first_admin.email) AS email,
        COALESCE(o.contact_mobile, owner_u.mobile_number, first_admin.mobile_number) AS "mobileNumber",
        o.created_date AS "registrationDate",
        COALESCE(o.plan_name, 'Standard') AS "planName",
        COALESCE(o.status, CASE WHEN o.is_active THEN 'active' ELSE 'inactive' END) AS status,
        o.is_active AS "isActive",
        o.suspended_at AS "suspendedAt",
        o.suspended_reason AS "suspendedReason",
        COUNT(DISTINCT u.user_id)::int AS "totalUsers",
        COUNT(DISTINCT CASE WHEN u.is_active = TRUE THEN u.user_id END)::int AS "activeUsers",
        MAX(u.last_login_date) AS "lastLoginAt"
      FROM organizations o
      LEFT JOIN users owner_u ON owner_u.user_id = o.owner_user_id
      LEFT JOIN LATERAL (
        SELECT full_name, email, mobile_number
        FROM users
        WHERE organization_id = o.organization_id
        ORDER BY created_date ASC
        LIMIT 1
      ) first_admin ON TRUE
      LEFT JOIN users u ON u.organization_id = o.organization_id
      WHERE ${whereSql}
      GROUP BY
        o.organization_id, o.name, o.slug, owner_u.full_name, owner_u.email, owner_u.mobile_number,
        first_admin.full_name, first_admin.email, first_admin.mobile_number,
        o.contact_email, o.contact_mobile, o.created_date, o.plan_name, o.status, o.is_active,
        o.suspended_at, o.suspended_reason
      ORDER BY o.created_date DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      listParams,
    );

    return {
      items: rows.map((r: any) => ({
        ...r,
        registrationDate: Number(r.registrationDate),
        totalUsers: Number(r.totalUsers),
        activeUsers: Number(r.activeUsers),
        lastLoginAt: r.lastLoginAt ? Number(r.lastLoginAt) : null,
        suspendedAt: r.suspendedAt ? Number(r.suspendedAt) : null,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  async getDetail(organizationId: string) {
    const org = await dbConfig.getRepository(Organization).findOne({ where: { organizationId } });
    if (!org) {
      throw new ApiError('SuperAdmin.organizations', 'Organization not found', 404);
    }

    const [users, loginHistory, sessions, auditLogs, usageRows] = await Promise.all([
      dbConfig.query(
        `SELECT
          u.user_id AS "userId",
          u.full_name AS "fullName",
          u.email AS email,
          u.mobile_number AS "mobileNumber",
          u.is_active AS "isActive",
          u.created_date AS "createdDate",
          u.last_login_date AS "lastLoginDate",
          sr.name AS "roleName"
        FROM users u
        LEFT JOIN security_roles sr ON sr.security_role_id = u.security_role_id
        WHERE u.organization_id = $1
        ORDER BY u.created_date DESC`,
        [organizationId],
      ),
      dbConfig.query(
        `SELECT
          log_id AS "logId",
          user_id AS "userId",
          username_or_email AS "usernameOrEmail",
          role_name AS "roleName",
          event_type AS "eventType",
          authentication_result AS "authenticationResult",
          failure_reason_code AS "failureReasonCode",
          device_type AS "deviceType",
          browser_info AS "browserInfo",
          ip_address AS "ipAddress",
          event_timestamp AS "eventTimestamp"
        FROM login_activity_logs
        WHERE organization_id = $1
        ORDER BY event_timestamp DESC
        LIMIT 100`,
        [organizationId],
      ),
      dbConfig.query(
        `SELECT
          s.session_id AS "sessionId",
          s.user_id AS "userId",
          u.full_name AS "fullName",
          u.email AS email,
          s.login_at AS "loginAt",
          s.logout_at AS "logoutAt",
          s.last_seen_at AS "lastSeenAt",
          s.session_status AS "sessionStatus",
          s.logout_type AS "logoutType",
          s.duration_seconds AS "durationSeconds",
          s.device_type AS "deviceType",
          s.browser_info AS "browserInfo"
        FROM user_sessions s
        LEFT JOIN users u ON u.user_id = s.user_id
        WHERE s.organization_id = $1
        ORDER BY s.login_at DESC
        LIMIT 100`,
        [organizationId],
      ),
      dbConfig.query(
        `SELECT
          a.audit_id AS "auditId",
          sa.username AS "superAdminUsername",
          a.action AS action,
          a.target_type AS "targetType",
          a.target_id AS "targetId",
          a.result AS result,
          a.metadata AS metadata,
          a.created_at AS "createdAt"
        FROM super_admin_audit_logs a
        LEFT JOIN super_admins sa ON sa.super_admin_id = a.super_admin_id
        WHERE a.target_type = 'organization' AND a.target_id = $1
        ORDER BY a.created_at DESC
        LIMIT 50`,
        [organizationId],
      ),
      dbConfig.query(
        `SELECT
          (SELECT COUNT(*)::int FROM customers WHERE organization_id = $1 AND is_deleted = FALSE) AS customers,
          (SELECT COUNT(*)::int FROM purchase_orders WHERE organization_id = $1 AND is_deleted = FALSE) AS purchases,
          (SELECT COUNT(*)::int FROM sales_orders WHERE organization_id = $1 AND is_deleted = FALSE) AS sales,
          (SELECT COUNT(*)::int FROM customer_service_requests WHERE organization_id = $1 AND is_deleted = FALSE) AS services,
          (SELECT COUNT(*)::int FROM invoices WHERE organization_id = $1 AND is_deleted = FALSE) AS invoices`,
        [organizationId],
      ),
    ]);

    const activeUsers = users.filter((u: any) => u.isActive).length;
    const owner = users.find((u: any) => u.userId === org.ownerUserId) ?? users[users.length - 1] ?? null;

    return {
      organization: {
        organizationId: org.organizationId,
        name: org.name,
        legalName: org.legalName,
        slug: org.slug,
        gstin: org.gstin,
        pan: org.pan,
        contactEmail: org.contactEmail,
        contactMobile: org.contactMobile,
        website: org.website,
        addressLine1: org.addressLine1,
        addressLine2: org.addressLine2,
        city: org.city,
        state: org.state,
        zipCode: org.zipCode,
        isActive: org.isActive,
        status: org.status ?? (org.isActive ? 'active' : 'inactive'),
        planName: org.planName ?? 'Standard',
        suspendedAt: org.suspendedAt,
        suspendedReason: org.suspendedReason,
        createdDate: org.createdDate,
        updatedDate: org.updatedDate,
      },
      owner,
      userSummary: {
        totalUsers: users.length,
        activeUsers,
        inactiveUsers: Math.max(0, users.length - activeUsers),
        lastLoginAt: users.reduce(
          (max: number | null, u: any) =>
            u.lastLoginDate && (!max || Number(u.lastLoginDate) > max) ? Number(u.lastLoginDate) : max,
          null,
        ),
      },
      users: users.map((u: any) => ({
        ...u,
        createdDate: Number(u.createdDate),
        lastLoginDate: u.lastLoginDate ? Number(u.lastLoginDate) : null,
      })),
      loginHistory: loginHistory.map((l: any) => ({
        ...l,
        eventTimestamp: Number(l.eventTimestamp),
      })),
      sessions: sessions.map((s: any) => ({
        ...s,
        loginAt: Number(s.loginAt),
        logoutAt: s.logoutAt ? Number(s.logoutAt) : null,
        lastSeenAt: Number(s.lastSeenAt),
        durationSeconds: s.durationSeconds !== null ? Number(s.durationSeconds) : null,
      })),
      activityLogs: auditLogs.map((a: any) => ({
        ...a,
        createdAt: Number(a.createdAt),
      })),
      usageSummary: usageRows[0] || {
        customers: 0,
        purchases: 0,
        sales: 0,
        services: 0,
        invoices: 0,
      },
    };
  }

  async updateStatus(
    organizationId: string,
    superAdminId: string,
    input: { status: 'active' | 'inactive' | 'suspended'; reason?: string },
    ipAddress?: string | null,
  ) {
    const repo = dbConfig.getRepository(Organization);
    const org = await repo.findOne({ where: { organizationId } });
    if (!org) {
      throw new ApiError('SuperAdmin.organizations', 'Organization not found', 404);
    }

    const now = unixSeconds();
    const prevStatus = org.status ?? (org.isActive ? 'active' : 'inactive');
    org.status = input.status;
    org.isActive = input.status === 'active';
    org.suspendedAt = input.status === 'suspended' ? now : null;
    org.suspendedReason = input.status === 'suspended' ? input.reason?.trim() || 'Suspended by Super Admin' : null;
    org.updatedDate = now;
    await repo.save(org);

    if (input.status !== 'active') {
      await dbConfig.getRepository(UserSession).update(
        { organizationId, sessionStatus: 'active' },
        { sessionStatus: 'revoked', logoutType: 'revoked', logoutAt: now },
      );
    }

    await dbConfig.getRepository(SuperAdminAuditLog).save(
      dbConfig.getRepository(SuperAdminAuditLog).create({
        superAdminId,
        action: `organization.${input.status}`,
        targetType: 'organization',
        targetId: organizationId,
        result: 'success',
        metadata: { previousStatus: prevStatus, nextStatus: input.status, reason: input.reason ?? null },
        ipAddress: ipAddress ?? null,
        createdAt: now,
      }),
    );

    return {
      organizationId: org.organizationId,
      status: org.status,
      isActive: org.isActive,
      suspendedAt: org.suspendedAt,
      suspendedReason: org.suspendedReason,
    };
  }
}
