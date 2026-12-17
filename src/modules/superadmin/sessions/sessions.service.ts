import { randomUUID } from 'crypto';
import { Service } from 'typedi';
import { LessThan } from 'typeorm';
import { dbConfig } from '../../../config/db';
import { LoginActivityLog } from '../../../models/entities/login-activity-log';
import { SuperAdminAuditLog } from '../../../models/entities/super-admin-audit-log';
import { UserSession } from '../../../models/entities/user-session';
import { unixSeconds } from '../../../utils/unix-time';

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

  async startUserSession(params: {
    userId: string;
    organizationId: string;
    usernameOrEmail: string;
    roleName?: string | null;
    ttlSeconds?: number;
    meta?: ClientRequestMeta;
  }): Promise<{ sessionId: string; sessionIdentifier: string } | null> {
    if (!dbConfig.isInitialized) return null;
    try {
      const now = unixSeconds();
      const ttl = params.ttlSeconds ?? 24 * 60 * 60;
      const sessionIdentifier = randomUUID();
      const { deviceType, browserInfo } = parseUserAgent(params.meta?.userAgent);

      const session = await dbConfig.getRepository(UserSession).save(
        dbConfig.getRepository(UserSession).create({
          userId: params.userId,
          organizationId: params.organizationId,
          sessionIdentifier,
          loginAt: now,
          logoutAt: null,
          lastSeenAt: now,
          expiresAt: now + ttl,
          sessionStatus: 'active',
          logoutType: null,
          durationSeconds: null,
          deviceType,
          browserInfo,
          ipAddress: params.meta?.ipAddress ?? null,
        }),
      );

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

      return { sessionId: session.sessionId, sessionIdentifier };
    } catch {
      return null;
    }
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
