import { randomUUID } from 'crypto';
import { Service } from 'typedi';
import { EntityManager, LessThan, Not } from 'typeorm';
import { SESSION } from '../../../config/constants';
import { dbConfig } from '../../../config/db';
import { LoginActivityLog, LoginEventType } from '../../../models/entities/login-activity-log';
import { SuperAdminAuditLog } from '../../../models/entities/super-admin-audit-log';
import { User } from '../../../models/entities/user';
import { UserSession } from '../../../models/entities/user-session';
import { ApiError } from '../../../models/api-error';
import { hashRefreshToken, newRefreshToken, nextRefreshToken } from '../../../utils/jwt';
import { logger } from '../../../utils/logger';
import { startOfIstDay, unixSeconds } from '../../../utils/unix-time';

const SESSION_IDLE_SECONDS = SESSION.SESSION_IDLE_DAYS * 24 * 60 * 60;

/** Tells the client that it must log in again (HTTP 401). */
function sessionEnded(): ApiError {
  return new ApiError('Auth.refresh', 'Session expired, please log in again', 401);
}

export interface ClientRequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

export function parseUserAgent(userAgent?: string | null): {
  deviceType: string;
  browserInfo: string;
} {
  const ua = (userAgent || '').trim();
  if (!ua) {
    return { deviceType: 'Unknown', browserInfo: 'Unknown' };
  }
  const lower = ua.toLowerCase();
  const deviceType = lower.includes('mobile') || lower.includes('android') || lower.includes('iphone')
    ? 'Mobile'
    : lower.includes('ipad') || lower.includes('tablet')
      ? 'Tablet'
      : lower.includes('mozilla')
        ? 'Desktop'
        : 'API Client';

  let browserInfo = 'Other';
  if (lower.includes('edg/')) browserInfo = 'Microsoft Edge';
  else if (lower.includes('chrome/') && !lower.includes('edg/')) browserInfo = 'Google Chrome';
  else if (lower.includes('firefox/')) browserInfo = 'Mozilla Firefox';
  else if (lower.includes('safari/') && !lower.includes('chrome/')) browserInfo = 'Apple Safari';
  else if (lower.includes('curl') || lower.includes('postman')) browserInfo = 'HTTP Client';

  return { deviceType, browserInfo };
}

@Service()
export class SessionTrackingService {
  async recordLoginFailure(params: {
    userId?: string | null;
    organizationId?: string | null;
    usernameOrEmail: string;
    roleName?: string | null;
    failureReasonCode: string;
    meta?: ClientRequestMeta;
  }): Promise<void> {
    if (!dbConfig.isInitialized) return;
    try {
      const now = unixSeconds();
      const { deviceType, browserInfo } = parseUserAgent(params.meta?.userAgent);
      await dbConfig.getRepository(LoginActivityLog).save(
        dbConfig.getRepository(LoginActivityLog).create({
          userId: params.userId ?? null,
          organizationId: params.organizationId ?? null,
          usernameOrEmail: params.usernameOrEmail,
          roleName: params.roleName ?? null,
          sessionId: null,
          eventType: 'login_failed',
          authenticationResult: 'failure',
          failureReasonCode: params.failureReasonCode,
          deviceType,
          browserInfo,
          ipAddress: params.meta?.ipAddress ?? null,
          eventTimestamp: now,
          createdAt: now,
        }),
      );
    } catch {
      // Never block auth on telemetry write issues
    }
  }

  /** Starts a session for a fresh login. The raw refresh token is only ever returned here. */
  async startUserSession(params: {
    userId: string;
    organizationId: string;
    usernameOrEmail: string;
    roleName?: string | null;
    meta?: ClientRequestMeta;
  }): Promise<{ sessionId: string; refreshToken: string }> {
    const now = unixSeconds();
    const refreshToken = newRefreshToken();
    const { deviceType, browserInfo } = parseUserAgent(params.meta?.userAgent);

    const session = await dbConfig.getRepository(UserSession).save(
      dbConfig.getRepository(UserSession).create({
        userId: params.userId,
        organizationId: params.organizationId,
        sessionIdentifier: randomUUID(),
        loginAt: now,
        logoutAt: null,
        lastSeenAt: now,
        expiresAt: now + SESSION_IDLE_SECONDS,
        sessionStatus: 'active',
        logoutType: null,
        durationSeconds: null,
        deviceType,
        browserInfo,
        ipAddress: params.meta?.ipAddress ?? null,
        refreshTokenHash: hashRefreshToken(refreshToken),
      }),
    );

    try {
      await dbConfig.getRepository(LoginActivityLog).save(
        dbConfig.getRepository(LoginActivityLog).create({
          userId: params.userId,
          organizationId: params.organizationId,
          usernameOrEmail: params.usernameOrEmail,
          roleName: params.roleName ?? null,
          sessionId: session.sessionId,
          eventType: 'login_success',
          authenticationResult: 'success',
          failureReasonCode: null,
          deviceType,
          browserInfo,
          ipAddress: params.meta?.ipAddress ?? null,
          eventTimestamp: now,
          createdAt: now,
        }),
      );

    } catch (error) {
      // The session is valid even if its activity row could not be written.
      logger.warn('Login activity was not recorded', error instanceof Error ? error.message : error);
    }

    return { sessionId: session.sessionId, refreshToken };
  }

  /**
   * Exchanges a refresh token for the next one and moves the session
   * `SESSION_IDLE_DAYS` ahead. The user's first refresh of an IST day is recorded
   * as `session_active`, unless they already logged in that day.
   *
   * @throws {ApiError} 401 when the user must log in again
   */
  async rotateSession(
    refreshToken: string,
    meta?: ClientRequestMeta,
  ): Promise<{ sessionId: string; userId: string; refreshToken: string }> {
    const tokenHash = hashRefreshToken(refreshToken);

    // Returns null instead of throwing, so that revoking a reused token is committed.
    const rotated = await dbConfig.transaction(async (manager) => {
      const now = unixSeconds();
      const [session] = (await manager.query(
        `SELECT s.session_id AS "sessionId",
                s.user_id AS "userId",
                s.organization_id AS "organizationId",
                s.login_at::int AS "loginAt",
                s.refresh_token_hash = $1 AS "isCurrent",
                COALESCE(s.refresh_rotated_at, 0) >= $2 AS "inGrace",
                s.session_status = 'active' AND s.expires_at > $3 AS "isLive",
                u.is_active AND o.is_active AND COALESCE(o.status, 'active') = 'active' AS "isAllowed",
                u.email AS email,
                sr.name AS "roleName"
         FROM user_sessions s
         JOIN users u ON u.user_id = s.user_id
         JOIN organizations o ON o.organization_id = s.organization_id
         LEFT JOIN security_roles sr ON sr.security_role_id = u.security_role_id
         WHERE s.refresh_token_hash = $1 OR s.prev_refresh_token_hash = $1
         LIMIT 1
         FOR UPDATE OF s`,
        [tokenHash, now - SESSION.REFRESH_GRACE_SECONDS, now],
      )) as Array<{
        sessionId: string;
        userId: string;
        organizationId: string;
        loginAt: number;
        isCurrent: boolean;
        inGrace: boolean;
        isLive: boolean;
        isAllowed: boolean;
        email: string;
        roleName: string | null;
      }>;
      if (!session || !session.isLive || !session.isAllowed) return null;

      const activity = {
        userId: session.userId,
        organizationId: session.organizationId,
        usernameOrEmail: session.email,
        roleName: session.roleName,
        sessionId: session.sessionId,
        meta,
        now,
      };

      if (!session.isCurrent && !session.inGrace) {
        // An already replaced token came back: someone else may hold a copy of it.
        await manager.getRepository(UserSession).update(
          { sessionId: session.sessionId },
          {
            sessionStatus: 'revoked',
            logoutType: 'revoked',
            logoutAt: now,
            durationSeconds: Math.max(0, now - session.loginAt),
          },
        );
        await this.insertActivity(manager, {
          ...activity,
          eventType: 'session_revoked',
          failureReasonCode: 'REFRESH_TOKEN_REUSED',
        });
        return null;
      }

      const next = nextRefreshToken(session.sessionId, refreshToken);
      if (session.isCurrent) {
        await manager.getRepository(UserSession).update(
          { sessionId: session.sessionId },
          {
            refreshTokenHash: hashRefreshToken(next),
            prevRefreshTokenHash: tokenHash,
            refreshRotatedAt: now,
            expiresAt: now + SESSION_IDLE_SECONDS,
            lastSeenAt: now,
          },
        );
        // Only one request can move last_login_date into today, so there is one row per user per day.
        const firstToday = await manager
          .createQueryBuilder()
          .update(User)
          .set({ lastLoginDate: now })
          .where('user_id = :userId', { userId: session.userId })
          .andWhere('(last_login_date IS NULL OR last_login_date < :dayStart)', {
            dayStart: startOfIstDay(now),
          })
          .execute();
        if (firstToday.affected) {
          await this.insertActivity(manager, { ...activity, eventType: 'session_active' });
        }
      }
      return { sessionId: session.sessionId, userId: session.userId, refreshToken: next };
    });

    if (!rotated) throw sessionEnded();
    return rotated;
  }

  private async insertActivity(
    manager: EntityManager,
    entry: {
      userId: string;
      organizationId: string;
      usernameOrEmail: string;
      roleName: string | null;
      sessionId: string;
      eventType: LoginEventType;
      failureReasonCode?: string;
      meta?: ClientRequestMeta;
      now: number;
    },
  ): Promise<void> {
    const { meta, now, failureReasonCode, ...fields } = entry;
    await manager.getRepository(LoginActivityLog).insert({
      ...fields,
      ...parseUserAgent(meta?.userAgent),
      authenticationResult: 'success',
      failureReasonCode: failureReasonCode ?? null,
      ipAddress: meta?.ipAddress ?? null,
      eventTimestamp: now,
      createdAt: now,
    });
  }

  /** The session this refresh token belongs to, whatever its status. */
  async findSessionByRefreshToken(refreshToken: string): Promise<UserSession | null> {
    const tokenHash = hashRefreshToken(refreshToken);
    return dbConfig.getRepository(UserSession).findOne({
      where: [{ refreshTokenHash: tokenHash }, { prevRefreshTokenHash: tokenHash }],
    });
  }

  /** Signs the user out everywhere, e.g. after a password change. */
  async revokeUserSessions(userId: string, exceptSessionId?: string): Promise<void> {
    if (!dbConfig.isInitialized) return;
    await dbConfig.getRepository(UserSession).update(
      {
        userId,
        sessionStatus: 'active',
        ...(exceptSessionId ? { sessionId: Not(exceptSessionId) } : {}),
      },
      { sessionStatus: 'revoked', logoutType: 'revoked', logoutAt: unixSeconds() },
    );
  }

  async confirmUserLogout(params: {
    sessionId?: string;
    userId: string;
    organizationId: string;
    email: string;
    meta?: ClientRequestMeta;
  }): Promise<void> {
    if (!dbConfig.isInitialized) return;
    const now = unixSeconds();
    const sessionRepo = dbConfig.getRepository(UserSession);
    const logRepo = dbConfig.getRepository(LoginActivityLog);
    const { deviceType, browserInfo } = parseUserAgent(params.meta?.userAgent);

    let session: UserSession | null = null;
    if (params.sessionId) {
      session = await sessionRepo.findOne({
        where: { sessionId: params.sessionId, userId: params.userId },
      });
    }

    if (session && session.sessionStatus === 'active') {
      session.logoutAt = now;
      session.lastSeenAt = now;
      session.sessionStatus = 'logged_out';
      session.logoutType = 'confirmed_logout';
      session.durationSeconds = Math.max(0, now - session.loginAt);
      await sessionRepo.save(session);
    }

    await logRepo.save(
      logRepo.create({
        userId: params.userId,
        organizationId: params.organizationId,
        usernameOrEmail: params.email,
        roleName: null,
        sessionId: session?.sessionId ?? null,
        eventType: 'logout',
        authenticationResult: 'success',
        failureReasonCode: null,
        deviceType,
        browserInfo,
        ipAddress: params.meta?.ipAddress ?? null,
        eventTimestamp: now,
        createdAt: now,
      }),
    );
  }

  /** Revokes every active session for the given user across all devices immediately. */
  async confirmUserLogoutAllDevices(params: {
    userId: string;
    organizationId: string;
    email: string;
    meta?: ClientRequestMeta;
  }): Promise<number> {
    if (!dbConfig.isInitialized) return 0;
    const now = unixSeconds();
    const { deviceType, browserInfo } = parseUserAgent(params.meta?.userAgent);

    return dbConfig.transaction(async (manager) => {
      const result = await manager
        .createQueryBuilder()
        .update(UserSession)
        .set({
          logoutAt: now,
          lastSeenAt: now,
          sessionStatus: 'logged_out',
          logoutType: 'logout_all_devices',
          durationSeconds: () => `GREATEST(0, ${now} - login_at)`,
        })
        .where('user_id = :userId', { userId: params.userId })
        .andWhere('session_status = :status', { status: 'active' })
        .execute();

      await manager.getRepository(LoginActivityLog).save(
        manager.getRepository(LoginActivityLog).create({
          userId: params.userId,
          organizationId: params.organizationId,
          usernameOrEmail: params.email,
          roleName: null,
          sessionId: null,
          eventType: 'logout',
          authenticationResult: 'success',
          failureReasonCode: null,
          deviceType,
          browserInfo,
          ipAddress: params.meta?.ipAddress ?? null,
          eventTimestamp: now,
          createdAt: now,
        }),
      );

      return result.affected ?? 0;
    });
  }

  /** Counts active, non-expired sessions for a user. */
  async countActiveSessions(userId: string): Promise<number> {
    if (!dbConfig.isInitialized) return 0;
    const now = unixSeconds();
    const rows = (await dbConfig.query(
      `SELECT COUNT(*)::int AS count
       FROM user_sessions
       WHERE user_id = $1
         AND session_status = 'active'
         AND expires_at > $2`,
      [userId, now],
    )) as Array<{ count: number }>;
    return Number(rows?.[0]?.count ?? 0);
  }

  async heartbeatSession(sessionId: string | undefined, userId: string): Promise<void> {
    if (!dbConfig.isInitialized || !sessionId) return;
    const now = unixSeconds();
    await dbConfig.getRepository(UserSession).update(
      { sessionId, userId, sessionStatus: 'active' },
      { lastSeenAt: now },
    );
  }

  async expireStaleSessions(): Promise<number> {
    if (!dbConfig.isInitialized) return 0;
    const now = unixSeconds();
    const sessionRepo = dbConfig.getRepository(UserSession);
    const stale = await sessionRepo.find({
      where: { sessionStatus: 'active', expiresAt: LessThan(now) },
      take: 200,
    });
    if (stale.length === 0) return 0;

    const logRepo = dbConfig.getRepository(LoginActivityLog);
    for (const s of stale) {
      s.sessionStatus = 'expired';
      s.logoutType = 'session_expired';
      s.durationSeconds = Math.max(0, (s.lastSeenAt || s.loginAt) - s.loginAt);
      await sessionRepo.save(s);
      await logRepo.save(
        logRepo.create({
          userId: s.userId,
          organizationId: s.organizationId,
          usernameOrEmail: s.userId,
          roleName: null,
          sessionId: s.sessionId,
          eventType: 'session_expired',
          authenticationResult: 'success',
          failureReasonCode: 'TOKEN_OR_SESSION_EXPIRED',
          deviceType: s.deviceType,
          browserInfo: s.browserInfo,
          ipAddress: s.ipAddress,
          eventTimestamp: now,
          createdAt: now,
        }),
      );
    }
    return stale.length;
  }

  async listSessions(filter: {
    organizationId?: string;
    userId?: string;
    status?: string;
    fromTs?: number;
    toTs?: number;
    page?: number;
    limit?: number;
  }) {
    await this.expireStaleSessions();
    const page = Math.max(1, filter.page ?? 1);
    const limit = Math.min(100, Math.max(1, filter.limit ?? 25));

    const qb = dbConfig
      .createQueryBuilder()
      .select('s.session_id', 'sessionId')
      .addSelect('s.user_id', 'userId')
      .addSelect('s.organization_id', 'organizationId')
      .addSelect('u.full_name', 'fullName')
      .addSelect('u.email', 'email')
      .addSelect('o.name', 'organizationName')
      .addSelect('o.slug', 'organizationCode')
      .addSelect('sr.name', 'roleName')
      .addSelect('s.login_at', 'loginAt')
      .addSelect('s.logout_at', 'logoutAt')
      .addSelect('s.last_seen_at', 'lastSeenAt')
      .addSelect('s.expires_at', 'expiresAt')
      .addSelect('s.session_status', 'sessionStatus')
      .addSelect('s.logout_type', 'logoutType')
      .addSelect('s.duration_seconds', 'durationSeconds')
      .addSelect('s.device_type', 'deviceType')
      .addSelect('s.browser_info', 'browserInfo')
      .addSelect('s.ip_address', 'ipAddress')
      .from('user_sessions', 's')
      .leftJoin('users', 'u', 'u.user_id = s.user_id')
      .leftJoin('organizations', 'o', 'o.organization_id = s.organization_id')
      .leftJoin('security_roles', 'sr', 'sr.security_role_id = u.security_role_id')
      .where('1 = 1');

    if (filter.organizationId) {
      qb.andWhere('s.organization_id = :organizationId', { organizationId: filter.organizationId });
    }
    if (filter.userId) {
      qb.andWhere('s.user_id = :userId', { userId: filter.userId });
    }
    if (filter.status && filter.status !== 'all') {
      qb.andWhere('s.session_status = :status', { status: filter.status });
    }
    if (filter.fromTs) {
      qb.andWhere('s.login_at >= :fromTs', { fromTs: filter.fromTs });
    }
    if (filter.toTs) {
      qb.andWhere('s.login_at <= :toTs', { toTs: filter.toTs });
    }

    const total = await qb.getCount();
    const items = await qb
      .orderBy('s.login_at', 'DESC')
      .offset((page - 1) * limit)
      .limit(limit)
      .getRawMany();

    return {
      items: items.map((r) => ({
        ...r,
        loginAt: Number(r.loginAt),
        logoutAt: r.logoutAt ? Number(r.logoutAt) : null,
        lastSeenAt: Number(r.lastSeenAt),
        expiresAt: Number(r.expiresAt),
        durationSeconds: r.durationSeconds !== null ? Number(r.durationSeconds) : null,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  async revokeSession(
    sessionId: string,
    superAdminId: string,
    ipAddress?: string | null,
  ) {
    const now = unixSeconds();
    const sessionRepo = dbConfig.getRepository(UserSession);
    const session = await sessionRepo.findOne({ where: { sessionId } });
    if (!session) {
      throw new Error('Session not found');
    }
    if (session.sessionStatus === 'active') {
      session.sessionStatus = 'revoked';
      session.logoutType = 'revoked';
      session.logoutAt = now;
      session.durationSeconds = Math.max(0, now - session.loginAt);
      await sessionRepo.save(session);

      await dbConfig.getRepository(LoginActivityLog).save(
        dbConfig.getRepository(LoginActivityLog).create({
          userId: session.userId,
          organizationId: session.organizationId,
          usernameOrEmail: session.userId,
          roleName: null,
          sessionId: session.sessionId,
          eventType: 'session_revoked',
          authenticationResult: 'success',
          failureReasonCode: 'REVOKED_BY_SUPERADMIN',
          deviceType: session.deviceType,
          browserInfo: session.browserInfo,
          ipAddress: session.ipAddress,
          eventTimestamp: now,
          createdAt: now,
        }),
      );
    }

    await dbConfig.getRepository(SuperAdminAuditLog).save(
      dbConfig.getRepository(SuperAdminAuditLog).create({
        superAdminId,
        action: 'session.revoke',
        targetType: 'user_session',
        targetId: sessionId,
        result: 'success',
        metadata: { userId: session.userId, organizationId: session.organizationId },
        ipAddress: ipAddress ?? null,
        createdAt: now,
      }),
    );

    return session;
  }
}
