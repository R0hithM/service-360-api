import { Container, Service } from 'typedi';
import { QueryFailedError } from 'typeorm';
import type { JwtPayload } from '../../middlewares/auth';
import { ApiError } from '../../models/api-error';
import { User } from '../../models/entities/user';
import { signToken } from '../../utils/jwt';
import { hashPassword, verifyPassword } from '../../utils/password';
import { unixSeconds } from '../../utils/unix-time';
import { ClientRequestMeta, SessionTrackingService } from '../superadmin/sessions/sessions.service';
import { OrganizationActivityService } from '../superadmin/activity-logs/org-activity.service';
import { AuthCredentialsError, AuthRepository } from './auth.repository';
import { OtpSentResult, OtpService } from '../otp/otp.service';
import {
  AuthResponse,
  AuthUser,
  LoginInput,
  RegisterInput,
  RegistrationOtpInput,
} from './auth.schema';

const REGISTRATION_OTP = 'organization_registration' as const;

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

  async login(input: LoginInput, meta?: ClientRequestMeta): Promise<AuthResponse> {
    const email = input.email.toLowerCase();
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
      throw new AuthCredentialsError();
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

    const now = unixSeconds();
    await this.authRepository.updateLastLogin(user.userId, now);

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
    const ctx = await this.authRepository.findUserSecurityContext(user);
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

  private async toAuthResponse(user: User, meta?: ClientRequestMeta): Promise<AuthResponse> {
    const ctx = await this.authRepository.findUserSecurityContext(user);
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
      referenceId: session?.sessionId ?? null,
    });
    const publicUser: AuthUser = {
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

    return {
      token: signToken({
        userId: user.userId,
        email: user.email,
        roleId: user.roleId,
        organizationId: user.organizationId,
        securityRoleId: ctx.securityRole?.id,
        securityRoleCode: ctx.securityRole?.code,
        sessionId: session?.sessionId,
      }),
      user: publicUser,
    };
  }
}
