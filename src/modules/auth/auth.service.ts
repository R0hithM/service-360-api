import { createHash } from 'node:crypto';
import { Container, Service } from 'typedi';
import { QueryFailedError } from 'typeorm';
import { dbConfig } from '../../config/db';
import type { JwtPayload } from '../../middlewares/auth';
import { ApiError } from '../../models/api-error';
import { PasswordResetToken } from '../../models/entities/password-reset-token';
import { User } from '../../models/entities/user';
import { signToken } from '../../utils/jwt';
import { hashPassword, verifyPassword } from '../../utils/password';
import { unixSeconds } from '../../utils/unix-time';
import { ClientRequestMeta, SessionTrackingService } from '../superadmin/sessions/sessions.service';
import { OrganizationActivityService } from '../superadmin/activity-logs/org-activity.service';
import { AuthCredentialsError, AuthRepository } from './auth.repository';
import { EmailService } from '../email/email.service';
import { OtpSentResult, OtpService } from '../otp/otp.service';
import {
  ActivatePasswordInput,
  AuthResponse,
  AuthUser,
  ForgotPasswordOtpInput,
  ForgotPasswordResetInput,
  LoginInput,
  LoginOtpRequestInput,
  LoginOtpVerifyInput,
  RegisterInput,
  RegistrationOtpInput,
} from './auth.schema';

type SecurityContext = Awaited<ReturnType<AuthRepository['findUserSecurityContext']>>;

const REGISTRATION_OTP = 'organization_registration' as const;
const LOGIN_OTP = 'login' as const;

const PASSWORD_LOCKOUT_MAX_ATTEMPTS = 5;
const PASSWORD_LOCKOUT_WINDOW_SECONDS = 60;
const PASSWORD_LOCKOUT_DURATION_SECONDS = 10 * 60;

export interface PasswordLockoutState {
  locked: boolean;
  retryAfterSeconds: number;
  lockedUntil: number;
  attemptsUsed: number;
  attemptsRemaining: number;
}

/**
 * Pure helper evaluating whether >= 5 failed password attempts occurred within
 * any 60-second window during the last 10 minutes.
 */
export function evaluatePasswordLockout(
  failureTimestampsDesc: number[],
  nowSec: number,
): PasswordLockoutState {
  const sortedDesc = [...failureTimestampsDesc].sort((a, b) => b - a);
  for (let i = 0; i <= sortedDesc.length - PASSWORD_LOCKOUT_MAX_ATTEMPTS; i++) {
    const newest = sortedDesc[i];
    const oldest = sortedDesc[i + PASSWORD_LOCKOUT_MAX_ATTEMPTS - 1];
    if (newest - oldest <= PASSWORD_LOCKOUT_WINDOW_SECONDS) {
      const lockedUntil = newest + PASSWORD_LOCKOUT_DURATION_SECONDS;
      if (nowSec < lockedUntil) {
        return {
          locked: true,
          retryAfterSeconds: Math.max(1, lockedUntil - nowSec),
          lockedUntil,
          attemptsUsed: PASSWORD_LOCKOUT_MAX_ATTEMPTS,
          attemptsRemaining: 0,
        };
      }
    }
  }
  const windowStart = nowSec - PASSWORD_LOCKOUT_WINDOW_SECONDS;
  const attemptsUsed = sortedDesc.filter((ts) => ts >= windowStart).length;
  return {
    locked: false,
    retryAfterSeconds: 0,
    lockedUntil: 0,
    attemptsUsed,
    attemptsRemaining: Math.max(0, PASSWORD_LOCKOUT_MAX_ATTEMPTS - attemptsUsed),
  };
}

function isEmailUniqueViolation(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }
  const driverError = error.driverError as { code?: string; constraint?: string };
  return driverError.code === '23505' && driverError.constraint === 'idx_users_email';
}

function isMobileUniqueViolation(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }
  const driverError = error.driverError as { code?: string; constraint?: string; detail?: string };
  return (
    driverError.code === '23505' &&
    Boolean(
      driverError.constraint?.toLowerCase().includes('mobile') ||
        driverError.detail?.toLowerCase().includes('mobile'),
    )
  );
}

@Service()
export class AuthService {
  constructor(
    private readonly authRepository: AuthRepository,
    private readonly otpService: OtpService,
  ) {}

  private get sessions(): SessionTrackingService {
    return Container.get(SessionTrackingService);
  }

  private async assertCanRegister(email: string, mobileNumber: string | null): Promise<void> {
    if (await this.authRepository.findUserByEmail(email)) {
      throw new ApiError('Auth.register', 'Email is already registered', 409);
    }
    if (mobileNumber && (await this.authRepository.findUserByMobileNumber(mobileNumber))) {
      throw new ApiError('Auth.register', 'Mobile number is already registered', 409);
    }
  }

  /** Step 1 of registration: emails a code. Nothing is created until it is verified. */
  async requestRegistrationOtp(input: RegistrationOtpInput): Promise<OtpSentResult> {
    const email = input.email.toLowerCase();
    await this.assertCanRegister(email, input.mobileNumber?.trim() || null);
    return this.otpService.request({
      email,
      purpose: REGISTRATION_OTP,
      recipientName: input.fullName,
    });
  }

  /** Step 2: checks the code, then creates the organization and its admin. */
  async register(input: RegisterInput, meta?: ClientRequestMeta): Promise<AuthResponse> {
    const email = input.email.toLowerCase();
    const cleanMobile = input.mobileNumber?.trim() || null;
    await this.assertCanRegister(email, cleanMobile);
    const otpId = await this.otpService.verify({
      email,
      purpose: REGISTRATION_OTP,
      otp: input.otp,
    });

    const passwordHash = await hashPassword(input.password);

    try {
      const user = await this.authRepository.registerOrganizationAdmin({
        fullName: input.fullName,
        email,
        passwordHash,
        organizationName: input.organizationName,
        mobileNumber: cleanMobile,
        consumeOtp: (manager) => this.otpService.consume(otpId, manager),
      });
      try {
        void Container.get(EmailService)
          .sendNewOrganizationAlert?.({
            organizationId: user.organizationId,
            organizationName: input.organizationName,
            ownerName: input.fullName,
            ownerEmail: email,
            ownerMobile: cleanMobile,
          })
          ?.catch(() => {});
      } catch {
        // Non-blocking support alert must never break registration.
      }
      return this.toAuthResponse(user, meta);
    } catch (error) {
      if (isEmailUniqueViolation(error)) {
        throw new ApiError('Auth.register', 'Email is already registered', 409);
      }
      if (isMobileUniqueViolation(error)) {
        throw new ApiError('Auth.register', 'Mobile number is already registered', 409);
      }
      throw error;
    }
  }

  private async getPasswordLockoutState(email: string): Promise<PasswordLockoutState> {
    if (!dbConfig.isInitialized) {
      return {
        locked: false,
        retryAfterSeconds: 0,
        lockedUntil: 0,
        attemptsUsed: 0,
        attemptsRemaining: PASSWORD_LOCKOUT_MAX_ATTEMPTS,
      };
    }
    const now = unixSeconds();
    const lookback = now - (PASSWORD_LOCKOUT_DURATION_SECONDS + PASSWORD_LOCKOUT_WINDOW_SECONDS);
    const rows = (await dbConfig.query(
      `
      SELECT event_timestamp::bigint AS ts
      FROM login_activity_logs
      WHERE LOWER(username_or_email) = $1
        AND failure_reason_code = 'INVALID_PASSWORD'
        AND event_timestamp >= GREATEST(
          $2::bigint,
          COALESCE(
            (SELECT MAX(event_timestamp)::bigint
             FROM login_activity_logs
             WHERE LOWER(username_or_email) = $1
               AND event_type = 'login_success'),
            0
          ) + 1
        )
      ORDER BY event_timestamp DESC
      LIMIT 25
      `,
      [email, lookback],
    )) as Array<{ ts: string | number }>;
    return evaluatePasswordLockout(
      rows.map((r) => Number(r.ts)),
      now,
    );
  }

  private buildPasswordLockedError(state: PasswordLockoutState): ApiError {
    const minutes = Math.max(1, Math.ceil(state.retryAfterSeconds / 60));
    return new ApiError(
      'Auth.passwordLocked',
      `Too many wrong password attempts. Password login is frozen for ${minutes} minute${minutes === 1 ? '' : 's'}. You can use Login with OTP to sign in.`,
      429,
      {
        retryAfterSeconds: state.retryAfterSeconds,
        lockedUntil: state.lockedUntil,
        canUseOtp: true,
      },
    );
  }

  async login(input: LoginInput, meta?: ClientRequestMeta): Promise<AuthResponse> {
    const email = input.email.trim().toLowerCase();

    const preLock = await this.getPasswordLockoutState(email);
    if (preLock.locked) {
      throw this.buildPasswordLockedError(preLock);
    }

    const user = await this.authRepository.findUserByEmail(email);
    if (!user || !user.isActive) {
      await this.sessions.recordLoginFailure({
        userId: user?.userId ?? null,
        organizationId: user?.organizationId ?? null,
        usernameOrEmail: email,
        failureReasonCode: !user ? 'USER_NOT_FOUND' : 'USER_INACTIVE',
        meta,
      });
      throw new AuthCredentialsError();
    }

    const passwordMatches = await verifyPassword(input.password, user.passwordHash);
    if (!passwordMatches) {
      await this.sessions.recordLoginFailure({
        userId: user.userId,
        organizationId: user.organizationId,
        usernameOrEmail: email,
        failureReasonCode: 'INVALID_PASSWORD',
        meta,
      });
      const postLock = await this.getPasswordLockoutState(email);
      if (postLock.locked) {
        throw this.buildPasswordLockedError(postLock);
      }
      const left = postLock.attemptsRemaining;
      throw new ApiError(
        'Auth.login',
        left <= 2
          ? `Invalid email or password. ${left} attempt${left === 1 ? '' : 's'} remaining before a 10-minute freeze.`
          : 'Invalid email or password',
        401,
        { attemptsRemaining: left },
      );
    }

    const organization = await this.authRepository.findOrganizationById(user.organizationId);
    const orgStatus = organization?.status ?? (organization?.isActive ? 'active' : 'inactive');
    if (!organization || !organization.isActive || orgStatus !== 'active') {
      await this.sessions.recordLoginFailure({
        userId: user.userId,
        organizationId: user.organizationId,
        usernameOrEmail: email,
        failureReasonCode: orgStatus === 'suspended' ? 'ORG_SUSPENDED' : 'ORG_INACTIVE',
        meta,
      });
      throw new AuthCredentialsError();
    }

    return this.toAuthResponse(user, meta);
  }

  /** Step 1 of OTP sign-in: verifies user + org are active, otherwise rejects with 403. */
  async requestLoginOtp(
    input: LoginOtpRequestInput,
    meta?: ClientRequestMeta,
  ): Promise<OtpSentResult> {
    const email = input.email.trim().toLowerCase();
    const user = await this.authRepository.findUserByEmail(email);
    if (!user || !user.isActive) {
      await this.sessions.recordLoginFailure({
        userId: user?.userId ?? null,
        organizationId: user?.organizationId ?? null,
        usernameOrEmail: email,
        failureReasonCode: !user ? 'USER_NOT_FOUND' : 'USER_INACTIVE',
        meta,
      });
      throw new ApiError('Auth.loginOtp', 'You are not authorized', 403);
    }

    const organization = await this.authRepository.findOrganizationById(user.organizationId);
    const orgStatus = organization?.status ?? (organization?.isActive ? 'active' : 'inactive');
    if (!organization || !organization.isActive || orgStatus !== 'active') {
      await this.sessions.recordLoginFailure({
        userId: user.userId,
        organizationId: user.organizationId,
        usernameOrEmail: email,
        failureReasonCode: orgStatus === 'suspended' ? 'ORG_SUSPENDED' : 'ORG_INACTIVE',
        meta,
      });
      throw new ApiError('Auth.loginOtp', 'You are not authorized', 403);
    }

    return this.otpService.request({
      email,
      purpose: LOGIN_OTP,
      recipientName: user.fullName,
    });
  }

  /** Step 2 of OTP sign-in: verifies code, consumes it atomically, and starts a session. */
  async loginWithOtp(input: LoginOtpVerifyInput, meta?: ClientRequestMeta): Promise<AuthResponse> {
    const email = input.email.trim().toLowerCase();
    const user = await this.authRepository.findUserByEmail(email);
    if (!user || !user.isActive) {
      throw new ApiError('Auth.loginOtp', 'You are not authorized', 403);
    }

    const organization = await this.authRepository.findOrganizationById(user.organizationId);
    const orgStatus = organization?.status ?? (organization?.isActive ? 'active' : 'inactive');
    if (!organization || !organization.isActive || orgStatus !== 'active') {
      throw new ApiError('Auth.loginOtp', 'You are not authorized', 403);
    }

    const otpId = await this.otpService.verify({
      email,
      purpose: LOGIN_OTP,
      otp: input.otp,
    });

    await dbConfig.transaction((manager) => this.otpService.consume(otpId, manager));

    return this.toAuthResponse(user, meta);
  }

  async logout(payload: JwtPayload, meta?: ClientRequestMeta): Promise<{ loggedOut: true }> {
    await this.sessions.confirmUserLogout({
      sessionId: payload.sessionId,
      userId: payload.userId,
      organizationId: payload.organizationId,
      email: payload.email,
      meta,
    });
    return { loggedOut: true };
  }

  /** Unknown tokens are ignored: there is nothing left to log out of. */
  async logoutByRefreshToken(
    refreshToken: string,
    meta?: ClientRequestMeta,
  ): Promise<{ loggedOut: true }> {
    const session = await this.sessions.findSessionByRefreshToken(refreshToken);
    const user = session && (await this.authRepository.findUserById(session.userId));
    if (session?.sessionStatus === 'active' && user) {
      await this.sessions.confirmUserLogout({
        sessionId: session.sessionId,
        userId: user.userId,
        organizationId: user.organizationId,
        email: user.email,
        meta,
      });
    }
    return { loggedOut: true };
  }

  /** Signs out every active device/session for the authenticated user. */
  async logoutAllDevices(
    payload: JwtPayload,
    meta?: ClientRequestMeta,
  ): Promise<{ loggedOutAll: true; revokedSessions: number }> {
    const revokedSessions = await this.sessions.confirmUserLogoutAllDevices({
      userId: payload.userId,
      organizationId: payload.organizationId,
      email: payload.email,
      meta,
    });
    return { loggedOutAll: true, revokedSessions };
  }

  /** Works even after the access token expires, using the refresh token to identify the user. */
  async logoutAllDevicesByRefreshToken(
    refreshToken: string,
    meta?: ClientRequestMeta,
  ): Promise<{ loggedOutAll: true; revokedSessions: number }> {
    const session = await this.sessions.findSessionByRefreshToken(refreshToken);
    const user = session && (await this.authRepository.findUserById(session.userId));
    if (!session || session.sessionStatus !== 'active' || !user) {
      return { loggedOutAll: true, revokedSessions: 0 };
    }
    const revokedSessions = await this.sessions.confirmUserLogoutAllDevices({
      userId: user.userId,
      organizationId: user.organizationId,
      email: user.email,
      meta,
    });
    return { loggedOutAll: true, revokedSessions };
  }

  async getActiveSessionCount(userId: string): Promise<{ count: number }> {
    return { count: await this.sessions.countActiveSessions(userId) };
  }

  async heartbeat(payload: JwtPayload): Promise<{ ok: true }> {
    await this.sessions.heartbeatSession(payload.sessionId, payload.userId);
    return { ok: true };
  }

  async getMe(userId: string): Promise<AuthUser> {
    const user = await this.authRepository.findUserById(userId);
    if (!user || !user.isActive) {
      throw new ApiError('Auth.me', 'User account is inactive', 401);
    }
    const org = await this.authRepository.findOrganizationById(user.organizationId);
    const orgStatus = org?.status ?? (org?.isActive ? 'active' : 'inactive');
    if (!org || !org.isActive || orgStatus !== 'active') {
      throw new ApiError('Auth.me', 'Organization is deactivated or suspended', 401);
    }
    return this.toAuthUser(user, await this.authRepository.findUserSecurityContext(user));
  }

  /** New access and refresh tokens. Role claims are read again, so role changes apply. */
  async refresh(refreshToken: string, meta?: ClientRequestMeta): Promise<AuthResponse> {
    const session = await this.sessions.rotateSession(refreshToken, meta);
    const user = await this.authRepository.findUserById(session.userId);
    if (!user) {
      throw new ApiError('Auth.refresh', 'Session expired, please log in again', 401);
    }
    const ctx = await this.authRepository.findUserSecurityContext(user);
    return {
      token: this.signAccessToken(user, ctx, session.sessionId),
      refreshToken: session.refreshToken,
      user: this.toAuthUser(user, ctx),
    };
  }

  /** Requests a password-reset OTP email (anti-enumeration safe response). */
  async requestForgotPasswordOtp(
    input: ForgotPasswordOtpInput,
  ): Promise<{ message: string; resendAfterSeconds: number; sendsLeft: number }> {
    const email = input.email.trim().toLowerCase();
    const user = await dbConfig.getRepository(User).findOne({
      where: { email, isActive: true },
    });
    let sendsLeft = 2;
    let resendAfterSeconds = 60;
    if (user) {
      const res = await this.otpService.request({
        email,
        purpose: 'password_reset',
        recipientName: user.fullName,
      });
      sendsLeft = res.sendsLeft;
      resendAfterSeconds = res.resendAfterSeconds;
    }
    return {
      message: 'If an active account exists for this email, a 6-digit reset code has been sent.',
      resendAfterSeconds,
      sendsLeft,
    };
  }

  async resetPasswordWithOtp(
    input: ForgotPasswordResetInput,
  ): Promise<{ message: string }> {
    const email = input.email.trim().toLowerCase();
    const otpId = await this.otpService.verify({
      email,
      purpose: 'password_reset',
      otp: input.otp.trim(),
    });
    const newHash = await hashPassword(input.newPassword);
    const now = unixSeconds();

    await dbConfig.transaction(async (manager) => {
      await this.otpService.consume(otpId, manager);
      const user = await manager.getRepository(User).findOne({
        where: { email, isActive: true },
      });
      if (!user) {
        throw new ApiError('Auth.resetPassword', 'Account not found or inactive.', 404);
      }
      await manager.getRepository(User).update(
        { userId: user.userId },
        { passwordHash: newHash, mustChangePassword: false, updatedDate: now },
      );
      await manager.query(
        `UPDATE user_sessions
         SET session_status = 'revoked', logout_type = 'revoked', logout_at = $2
         WHERE user_id = $1 AND session_status = 'active'`,
        [user.userId, now],
      );
    });

    return { message: 'Password updated successfully. You can now sign in.' };
  }

  async activatePasswordWithToken(
    input: ActivatePasswordInput,
    meta?: ClientRequestMeta,
  ): Promise<AuthResponse> {
    const tokenHash = createHash('sha256').update(input.token.trim()).digest('hex');
    const now = unixSeconds();
    const newHash = await hashPassword(input.newPassword);

    const activatedUser = await dbConfig.transaction(async (manager) => {
      const tokenRepo = manager.getRepository(PasswordResetToken);
      const row = await tokenRepo.findOne({
        where: { tokenHash },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row || row.consumedDate !== null || Number(row.expiresDate) <= now) {
        throw new ApiError(
          'Auth.activatePassword',
          'This activation link has expired or was already used. Ask your administrator to resend it.',
          400,
        );
      }

      const user = await manager.getRepository(User).findOne({
        where: { userId: row.userId, organizationId: row.organizationId, isActive: true },
      });
      if (!user) {
        throw new ApiError('Auth.activatePassword', 'Account not found or inactive.', 404);
      }

      await tokenRepo.update({ tokenId: row.tokenId }, { consumedDate: now });
      await manager.getRepository(User).update(
        { userId: user.userId },
        { passwordHash: newHash, mustChangePassword: false, updatedDate: now },
      );
      await manager.query(
        `UPDATE user_sessions
         SET session_status = 'revoked', logout_type = 'revoked', logout_at = $2
         WHERE user_id = $1 AND session_status = 'active'`,
        [user.userId, now],
      );

      return manager.getRepository(User).findOneOrFail({ where: { userId: user.userId } });
    });

    return this.toAuthResponse(activatedUser, meta);
  }

  private async toAuthResponse(user: User, meta?: ClientRequestMeta): Promise<AuthResponse> {
    const ctx = await this.authRepository.findUserSecurityContext(user);
    // Marks today as recorded, so the first refresh does not add a second activity row.
    await this.authRepository.updateLastLogin(user.userId, unixSeconds());
    const session = await this.sessions.startUserSession({
      userId: user.userId,
      organizationId: user.organizationId,
      usernameOrEmail: user.email,
      roleName: ctx.securityRole?.name ?? null,
      meta,
    });
    void OrganizationActivityService.log({
      organizationId: user.organizationId,
      userId: user.userId,
      actorName: user.fullName,
      activityType: 'user.login',
      description: `${user.fullName} signed in`,
      referenceId: session.sessionId,
    });
    return {
      token: this.signAccessToken(user, ctx, session.sessionId),
      refreshToken: session.refreshToken,
      user: this.toAuthUser(user, ctx),
    };
  }

  private signAccessToken(user: User, ctx: SecurityContext, sessionId: string): string {
    return signToken({
      userId: user.userId,
      email: user.email,
      roleId: user.roleId,
      organizationId: user.organizationId,
      securityRoleId: ctx.securityRole?.id,
      securityRoleCode: ctx.securityRole?.code,
      sessionId,
    });
  }

  private toAuthUser(user: User, ctx: SecurityContext): AuthUser {
    return {
      userId: user.userId,
      fullName: user.fullName,
      email: user.email,
      organizationId: user.organizationId,
      organizationName: ctx.organizationName,
      roleId: user.roleId,
      securityRole: ctx.securityRole,
      permissions: ctx.permissions,
      staffContext: ctx.staffContext,
      portalAccess: ctx.portalAccess,
      mustChangePassword: user.mustChangePassword,
    };
  }
}
