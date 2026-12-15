import { Service } from 'typedi';
import { QueryFailedError } from 'typeorm';
import { ApiError } from '../../models/api-error';
import { User } from '../../models/entities/user';
import { signToken } from '../../utils/jwt';
import { hashPassword, verifyPassword } from '../../utils/password';
import { unixSeconds } from '../../utils/unix-time';
import { AuthCredentialsError, AuthRepository } from './auth.repository';
import { AuthResponse, AuthUser, LoginInput, RegisterInput } from './auth.schema';

function isEmailUniqueViolation(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }
  const driverError = error.driverError as { code?: string; constraint?: string };
  return driverError.code === '23505' && driverError.constraint === 'idx_users_email';
}

@Service()
export class AuthService {
  constructor(private readonly authRepository: AuthRepository) {}

  async register(input: RegisterInput): Promise<AuthResponse> {
    const email = input.email.toLowerCase();
    const existing = await this.authRepository.findUserByEmail(email);
    if (existing) {
      throw new ApiError('Auth.register', 'Email is already registered');
    }

    const passwordHash = await hashPassword(input.password);

    try {
      const user = await this.authRepository.registerOrganizationAdmin({
        fullName: input.fullName,
        email,
        passwordHash,
        organizationName: input.organizationName,
        mobileNumber: input.mobileNumber ?? null,
      });
      return this.toAuthResponse(user);
    } catch (error) {
      if (isEmailUniqueViolation(error)) {
        throw new ApiError('Auth.register', 'Email is already registered');
      }
      throw error;
    }
  }

  async login(input: LoginInput): Promise<AuthResponse> {
    const email = input.email.toLowerCase();
    const user = await this.authRepository.findUserByEmail(email);
    if (!user || !user.isActive) {
      throw new AuthCredentialsError();
    }

    const passwordMatches = await verifyPassword(input.password, user.passwordHash);
    if (!passwordMatches) {
      throw new AuthCredentialsError();
    }

    const organization = await this.authRepository.findOrganizationById(user.organizationId);
    if (!organization || !organization.isActive) {
      throw new AuthCredentialsError();
    }

    const now = unixSeconds();
    await this.authRepository.updateLastLogin(user.userId, now);

    return this.toAuthResponse(user);
  }

  async getMe(userId: string): Promise<AuthUser> {
    const user = await this.authRepository.findUserById(userId);
    if (!user || !user.isActive) {
      throw new AuthCredentialsError();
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

  private async toAuthResponse(user: User): Promise<AuthResponse> {
    const ctx = await this.authRepository.findUserSecurityContext(user);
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
      }),
      user: publicUser,
    };
  }
}
