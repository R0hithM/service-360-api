import { Service } from 'typedi';
import { dbConfig } from '../../../config/db';
import { ApiError } from '../../../models/api-error';

@Service()
export class SuperAdminUsersService {
  async list(filter: {
    organizationId?: string;
    role?: string;
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, filter.page ?? 1);
    const limit = Math.min(100, Math.max(1, filter.limit ?? 25));

    const params: unknown[] = [];
    const where: string[] = ['1 = 1'];

    if (filter.organizationId && filter.organizationId !== 'all') {
      params.push(filter.organizationId);
      where.push(`u.organization_id = $${params.length}`);
    }
    if (filter.role && filter.role !== 'all') {
      params.push(filter.role);
      where.push(`LOWER(COALESCE(sr.name, r.name, '')) = LOWER($${params.length})`);
    }
    if (filter.status && filter.status !== 'all') {
      params.push(filter.status === 'active');
      where.push(`u.is_active = $${params.length}`);
    }
    if (filter.search?.trim()) {
      params.push(`%${filter.search.trim()}%`);
      const p = `$${params.length}`;
      where.push(
        `(u.full_name ILIKE ${p} OR u.email ILIKE ${p} OR COALESCE(u.mobile_number, '') ILIKE ${p} OR o.name ILIKE ${p})`,
      );
    }

    const whereSql = where.join(' AND ');
    const countRows = await dbConfig.query(
      `SELECT COUNT(*)::int AS total
       FROM users u
       LEFT JOIN organizations o ON o.organization_id = u.organization_id
       LEFT JOIN security_roles sr ON sr.security_role_id = u.security_role_id
       LEFT JOIN roles r ON r.role_id = u.role_id
       WHERE ${whereSql}`,
      params,
    );
    const total = Number(countRows[0]?.total ?? 0);

    const listParams = [...params, limit, (page - 1) * limit];
    const rows = await dbConfig.query(
      `SELECT
        u.user_id AS "userId",
        u.full_name AS "fullName",
        u.email AS email,
        u.mobile_number AS "mobileNumber",
        u.organization_id AS "organizationId",
        o.name AS "organizationName",
        COALESCE(sr.name, r.name, 'User') AS "roleName",
        u.is_active AS "isActive",
        u.created_date AS "registrationDate",
        u.last_login_date AS "lastLoginAt",
        last_ses.logout_at AS "lastLogoutAt",
        last_ses.last_seen_at AS "lastActivityAt",
        last_ses.session_status AS "currentSessionStatus"
      FROM users u
      LEFT JOIN organizations o ON o.organization_id = u.organization_id
      LEFT JOIN security_roles sr ON sr.security_role_id = u.security_role_id
      LEFT JOIN roles r ON r.role_id = u.role_id
      LEFT JOIN LATERAL (
        SELECT logout_at, last_seen_at, session_status
        FROM user_sessions
        WHERE user_id = u.user_id
        ORDER BY login_at DESC
        LIMIT 1
      ) last_ses ON TRUE
      WHERE ${whereSql}
      ORDER BY u.created_date DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      listParams,
    );

    return {
      items: rows.map((r: any) => ({
        ...r,
        registrationDate: Number(r.registrationDate),
        lastLoginAt: r.lastLoginAt ? Number(r.lastLoginAt) : null,
        lastLogoutAt: r.lastLogoutAt ? Number(r.lastLogoutAt) : null,
        lastActivityAt: r.lastActivityAt ? Number(r.lastActivityAt) : null,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  async listByOrganization(filter: {
    organizationId?: string;
    status?: string;
    search?: string;
  }) {
    const orgParams: unknown[] = [];
    const orgWhere: string[] = ['1 = 1'];
    if (filter.organizationId && filter.organizationId !== 'all') {
      orgParams.push(filter.organizationId);
      orgWhere.push(`o.organization_id = $${orgParams.length}`);
    }
    if (filter.search?.trim()) {
      orgParams.push(`%${filter.search.trim()}%`);
      const p = `$${orgParams.length}`;
      orgWhere.push(
        `(o.name ILIKE ${p} OR o.slug ILIKE ${p} OR EXISTS (
          SELECT 1 FROM users ux WHERE ux.organization_id = o.organization_id AND (ux.full_name ILIKE ${p} OR ux.email ILIKE ${p})
        ) OR EXISTS (
          SELECT 1 FROM staff_members sx WHERE sx.organization_id = o.organization_id AND sx.is_deleted = FALSE AND (sx.name ILIKE ${p} OR sx.code ILIKE ${p} OR sx.phone ILIKE ${p})
        ))`,
      );
    }

    const orgs = await dbConfig.query(
      `SELECT
        o.organization_id AS "organizationId",
        o.name AS "organizationName",
        o.slug AS "organizationCode",
        COALESCE(o.status, CASE WHEN o.is_active THEN 'active' ELSE 'inactive' END) AS status,
        o.created_date AS "registrationDate"
      FROM organizations o
      WHERE ${orgWhere.join(' AND ')}
      ORDER BY o.created_date DESC`,
      orgParams,
    );

    if (orgs.length === 0) return { organizations: [] };
    const orgIds = orgs.map((o: any) => o.organizationId);

    const userParams: unknown[] = [orgIds];
    const userStatusCond =
      filter.status && filter.status !== 'all'
        ? ` AND u.is_active = $${userParams.push(filter.status === 'active')}`
        : '';

    const staffParams: unknown[] = [orgIds];
    const staffStatusCond =
      filter.status && filter.status !== 'all'
        ? ` AND s.is_active = $${staffParams.push(filter.status === 'active')}`
        : '';

    const nowIst = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const staffNowParam = `$${staffParams.push(nowIst)}`;

    const [users, staff] = await Promise.all([
      dbConfig.query(
        `SELECT
          u.user_id AS "userId",
          u.organization_id AS "organizationId",
          u.full_name AS "fullName",
          u.email AS email,
          u.mobile_number AS "mobileNumber",
          COALESCE(sr.name, r.name, 'User') AS "roleName",
          u.is_active AS "isActive",
          u.created_date AS "registrationDate",
          u.last_login_date AS "lastLoginAt",
          last_ses.logout_at AS "lastLogoutAt"
        FROM users u
        LEFT JOIN security_roles sr ON sr.security_role_id = u.security_role_id
        LEFT JOIN roles r ON r.role_id = u.role_id
        LEFT JOIN LATERAL (
          SELECT logout_at FROM user_sessions WHERE user_id = u.user_id ORDER BY login_at DESC LIMIT 1
        ) last_ses ON TRUE
        WHERE u.organization_id = ANY($1::uuid[]) ${userStatusCond}
        ORDER BY u.created_date DESC`,
        userParams,
      ),
      dbConfig.query(
        `SELECT
          s.staff_member_id AS "staffMemberId",
          s.organization_id AS "organizationId",
          s.code AS code,
          s.name AS name,
          s.phone AS phone,
          s.email AS email,
          s.staff_type AS "staffType",
          COALESCE(r.name, 'Staff') AS "roleName",
          s.is_active AS "isActive",
          CASE
            WHEN EXISTS (
              SELECT 1 FROM staff_attendance_logs sal
              WHERE sal.organization_id = s.organization_id
                AND sal.staff_member_id = s.staff_member_id
                AND sal.work_date = ${staffNowParam}
                AND sal.login_at IS NOT NULL
                AND sal.logout_at IS NULL
                AND EXISTS (
                  SELECT 1 FROM staff_attendance_breaks sab
                  WHERE sab.organization_id = s.organization_id
                    AND sab.attendance_log_id = sal.attendance_log_id
                    AND sab.started_at IS NOT NULL
                    AND sab.ended_at IS NULL
                    AND sab.is_deleted = FALSE
                )
            ) THEN 'On Break'
            WHEN EXISTS (
              SELECT 1 FROM staff_attendance_logs sal
              WHERE sal.organization_id = s.organization_id
                AND sal.staff_member_id = s.staff_member_id
                AND sal.work_date = ${staffNowParam}
                AND sal.login_at IS NOT NULL
                AND sal.logout_at IS NULL
            ) THEN 'On Duty'
            ELSE 'Off Duty'
          END AS "todayDutyStatus"
        FROM staff_members s
        LEFT JOIN roles r ON r.role_id = s.role_id
        WHERE s.organization_id = ANY($1::uuid[]) AND s.is_deleted = FALSE ${staffStatusCond}
        ORDER BY s.created_date DESC`,
        staffParams,
      ),
    ]);

    const usersByOrg = new Map<string, any[]>();
    for (const u of users) {
      const arr = usersByOrg.get(u.organizationId) ?? [];
      arr.push({
        ...u,
        registrationDate: Number(u.registrationDate),
        lastLoginAt: u.lastLoginAt ? Number(u.lastLoginAt) : null,
        lastLogoutAt: u.lastLogoutAt ? Number(u.lastLogoutAt) : null,
      });
      usersByOrg.set(u.organizationId, arr);
    }

    const staffByOrg = new Map<string, any[]>();
    for (const st of staff) {
      const arr = staffByOrg.get(st.organizationId) ?? [];
      arr.push(st);
      staffByOrg.set(st.organizationId, arr);
    }

    return {
      organizations: orgs.map((o: any) => {
        const orgUsers = usersByOrg.get(o.organizationId) ?? [];
        const orgStaff = staffByOrg.get(o.organizationId) ?? [];
        const lastLoginAt = orgUsers.reduce(
          (max: number | null, u: any) => (u.lastLoginAt && (!max || u.lastLoginAt > max) ? u.lastLoginAt : max),
          null,
        );
        return {
          ...o,
          registrationDate: Number(o.registrationDate),
          userCount: orgUsers.length,
          activeUserCount: orgUsers.filter((u) => u.isActive).length,
          staffCount: orgStaff.length,
          lastLoginAt,
          users: orgUsers,
          staff: orgStaff,
        };
      }),
    };
  }

  async getDetail(userId: string) {
    const userRows = await dbConfig.query(
      `SELECT
        u.user_id AS "userId",
        u.full_name AS "fullName",
        u.email AS email,
        u.mobile_number AS "mobileNumber",
        u.organization_id AS "organizationId",
        o.name AS "organizationName",
        o.slug AS "organizationCode",
        COALESCE(sr.name, r.name, 'User') AS "roleName",
        u.is_active AS "isActive",
        u.created_date AS "registrationDate",
        u.last_login_date AS "lastLoginAt"
      FROM users u
      LEFT JOIN organizations o ON o.organization_id = u.organization_id
      LEFT JOIN security_roles sr ON sr.security_role_id = u.security_role_id
      LEFT JOIN roles r ON r.role_id = u.role_id
      WHERE u.user_id = $1`,
      [userId],
    );
    if (!userRows[0]) {
      throw new ApiError('SuperAdmin.users', 'User not found', 404);
    }

    const [sessions, activity] = await Promise.all([
      dbConfig.query(
        `SELECT
          session_id AS "sessionId",
          login_at AS "loginAt",
          logout_at AS "logoutAt",
          last_seen_at AS "lastSeenAt",
          session_status AS "sessionStatus",
          logout_type AS "logoutType",
          duration_seconds AS "durationSeconds",
          device_type AS "deviceType",
          browser_info AS "browserInfo",
          ip_address AS "ipAddress"
        FROM user_sessions
        WHERE user_id = $1
        ORDER BY login_at DESC
        LIMIT 50`,
        [userId],
      ),
      dbConfig.query(
        `SELECT
          log_id AS "logId",
          event_type AS "eventType",
          authentication_result AS "authenticationResult",
          failure_reason_code AS "failureReasonCode",
          device_type AS "deviceType",
          browser_info AS "browserInfo",
          ip_address AS "ipAddress",
          event_timestamp AS "eventTimestamp"
        FROM login_activity_logs
        WHERE user_id = $1
        ORDER BY event_timestamp DESC
        LIMIT 50`,
        [userId],
      ),
    ]);

    const u = userRows[0];
    return {
      user: {
        ...u,
        registrationDate: Number(u.registrationDate),
        lastLoginAt: u.lastLoginAt ? Number(u.lastLoginAt) : null,
      },
      sessions: sessions.map((s: any) => ({
        ...s,
        loginAt: Number(s.loginAt),
        logoutAt: s.logoutAt ? Number(s.logoutAt) : null,
        lastSeenAt: Number(s.lastSeenAt),
        durationSeconds: s.durationSeconds !== null ? Number(s.durationSeconds) : null,
      })),
      activity: activity.map((a: any) => ({
        ...a,
        eventTimestamp: Number(a.eventTimestamp),
      })),
    };
  }
}
