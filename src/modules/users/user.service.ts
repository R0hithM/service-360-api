import { Container, Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { Organization } from '../../models/entities/organization';
import { SecurityRole } from '../../models/entities/security-role';
import { hashPassword } from '../../utils/password';
import { EmailService } from '../email/email.service';
import { UserRepository } from './user.repository';
import { SessionTrackingService } from '../superadmin/sessions/sessions.service';
import { OrganizationUsageLimitsService } from '../superadmin/usage/usage-limits.service';
import { CreateUserInput, UpdateUserInput, UserDto } from './users.schema';

@Service()
export class UserService {
  constructor(private readonly userRepository: UserRepository) {}

  private async requireActorContext(
    organizationId: string,
    actorUserId: string,
  ): Promise<{ roleCode: string; permissions: Set<string> }> {
    const actor = await this.userRepository.getActorSecurityContext(organizationId, actorUserId);
    if (!actor) {
      throw new ApiError('Forbidden', 'Forbidden: no active security role assigned', 403);
    }
    return actor;
  }

  private async assertCanAssignSecurityRole(
    organizationId: string,
    actorUserId: string,
    targetRole: Pick<SecurityRole, 'securityRoleId' | 'code'>,
  ): Promise<void> {
    const actor = await this.requireActorContext(organizationId, actorUserId);
    if (actor.roleCode === 'ADMINISTRATOR') {
      return;
    }
    if (targetRole.code === 'ADMINISTRATOR') {
      throw new ApiError(
        'Forbidden',
        'Forbidden: only an Administrator can assign the Administrator security role',
        403,
      );
    }
    const targetPerms = await this.userRepository.getSecurityRolePermissions(
      targetRole.securityRoleId,
    );
    const hasEscalatedPerm = targetPerms.some(
      (perm) => perm === 'roles:manage' || !actor.permissions.has(perm),
    );
    if (hasEscalatedPerm) {
      throw new ApiError(
        'Forbidden',
        'Forbidden: cannot assign a security role with permissions you do not hold',
        403,
      );
    }
  }

  async createUser(
    organizationId: string,
    actorUserId: string,
    input: CreateUserInput,
  ): Promise<UserDto> {
    await OrganizationUsageLimitsService.assertWithinLimit(organizationId, 'users');
    const securityRole = await this.userRepository.findSecurityRole(
      organizationId,
      input.securityRoleId,
    );
    if (!securityRole) {
      throw new ApiError('Users.createUser', 'Selected security role not found');
    }
    await this.assertCanAssignSecurityRole(organizationId, actorUserId, securityRole);

    let staffRoleId: string | null = null;
    let staffPhone: string | null = null;
    if (input.staffMemberId) {
      const staff = await this.userRepository.findStaffMember(
        organizationId,
        input.staffMemberId,
      );
      if (!staff) {
        throw new ApiError('Users.createUser', 'Selected staff member not found');
      }
      if (staff.userId) {
        const existingPortalUser = await this.userRepository.getUserById(
          organizationId,
          staff.userId,
        );
        if (!existingPortalUser) {
          throw new ApiError('Users.createUser', 'Linked staff portal account not found');
        }
        if (existingPortalUser.securityRoleId) {
          throw new ApiError(
            'Users.createUser',
            'This staff member already has an ERP security role assigned',
          );
        }
        const updated = await this.userRepository.updateUser(
          organizationId,
          staff.userId,
          actorUserId,
          {
            securityRoleId: securityRole.securityRoleId,
            isActive: input.isActive ?? true,
          },
        );
        if (!updated) {
          throw new ApiError('Users.createUser', 'Failed to grant ERP access to staff member');
        }
        return updated;
      }
      staffRoleId = staff.roleId;
      staffPhone = staff.phone;
    }

    if (!input.password) {
      throw new ApiError(
        'Users.createUser',
        'Password is required when creating a user without an existing Staff Portal account',
      );
    }

    const normalizedEmail = input.email.trim().toLowerCase();
    const existing = await this.userRepository.findByEmail(normalizedEmail);
    if (existing) {
      throw new ApiError('Users.createUser', 'A user with this email address already exists');
    }

    const legacyRoleId =
      staffRoleId ?? (await this.userRepository.findFallbackLegacyRoleId(organizationId));
    const passwordHash = await hashPassword(input.password);

    let mobileNumberToSave: string | null = staffPhone;
    if (mobileNumberToSave) {
      const existingMobile = await this.userRepository.findByMobileNumber(mobileNumberToSave);
      if (existingMobile) {
        mobileNumberToSave = null;
      }
    }

    const created = await this.userRepository.createUser({
      organizationId,
      actorUserId,
      roleId: legacyRoleId,
      securityRoleId: securityRole.securityRoleId,
      staffMemberId: input.staffMemberId ?? null,
      fullName: input.fullName.trim(),
      email: normalizedEmail,
      mobileNumber: mobileNumberToSave,
      passwordHash,
      isActive: input.isActive ?? true,
    });

    void dbConfig
      .getRepository(Organization)
      .findOne({ where: { organizationId } })
      .then((org) =>
        Container.get(EmailService).sendNewUserAlert({
          accountType: 'ERP User',
          name: created.fullName,
          email: created.email,
          mobile: created.mobileNumber,
          organizationName: org?.name ?? organizationId,
          roleLabel: securityRole.name,
        }),
      )
      .catch(() => {});

    return created;
  }

  async getUsers(organizationId: string): Promise<UserDto[]> {
    return this.userRepository.getUsers(organizationId);
  }

  async getUserById(organizationId: string, userId: string): Promise<UserDto> {
    const user = await this.userRepository.getUserById(organizationId, userId);
    if (!user) {
      throw new ApiError('Users.getUserById', 'User not found');
    }
    return user;
  }

  async updateUser(
    organizationId: string,
    userId: string,
    actorUserId: string,
    input: UpdateUserInput,
  ): Promise<UserDto> {
    const existing = await this.userRepository.getUserById(organizationId, userId);
    if (!existing) {
      throw new ApiError('Users.updateUser', 'User not found');
    }
    // Protect only permanent org-owner Administrator accounts from role edits;
    // staff members who were accidentally granted Administrator can still be downgraded by an Administrator.
    if (existing.securityRole?.code === 'ADMINISTRATOR' && !existing.staffMemberId) {
      throw new ApiError(
        'Users.updateUser',
        'Default Administrator user cannot be edited; only password reset is permitted',
      );
    }

    const patch: Record<string, unknown> = {};
    if (input.fullName !== undefined) patch.fullName = input.fullName.trim();
    if (input.email !== undefined) {
      const normalized = input.email.trim().toLowerCase();
      if (normalized !== existing.email.toLowerCase()) {
        const dup = await this.userRepository.findByEmail(normalized);
        if (dup) {
          throw new ApiError('Users.updateUser', 'A user with this email address already exists');
        }
      }
      patch.email = normalized;
    }
    if (input.securityRoleId !== undefined) {
      const role = await this.userRepository.findSecurityRole(
        organizationId,
        input.securityRoleId,
      );
      if (!role) {
        throw new ApiError('Users.updateUser', 'Selected security role not found');
      }
      await this.assertCanAssignSecurityRole(organizationId, actorUserId, role);
      patch.securityRoleId = role.securityRoleId;
    }
    if (input.isActive !== undefined) patch.isActive = input.isActive;

    const updated = await this.userRepository.updateUser(organizationId, userId, actorUserId, patch);
    if (!updated) {
      throw new ApiError('Users.updateUser', 'User not found');
    }

    // Revoke active sessions immediately whenever a user's role changes or account is deactivated
    const roleChanged =
      input.securityRoleId !== undefined &&
      input.securityRoleId !== (existing.securityRoleId ?? null);
    const deactivated = input.isActive === false;
    if (roleChanged || deactivated) {
      await Container.get(SessionTrackingService).revokeUserSessions(userId);
    }

    return updated;
  }

  async resetPassword(
    organizationId: string,
    userId: string,
    actorUserId: string,
    password: string,
    actorSessionId?: string,
  ): Promise<{ success: boolean }> {
    const existing = await this.userRepository.getUserById(organizationId, userId);
    if (!existing) {
      throw new ApiError('Users.resetPassword', 'User not found');
    }
    if (existing.securityRole?.code === 'ADMINISTRATOR') {
      const actor = await this.requireActorContext(organizationId, actorUserId);
      if (actor.roleCode !== 'ADMINISTRATOR') {
        throw new ApiError(
          'Forbidden',
          'Forbidden: only an Administrator can reset an Administrator password',
          403,
        );
      }
    }
    const passwordHash = await hashPassword(password);
    await this.userRepository.updateUser(organizationId, userId, actorUserId, { passwordHash });
    await Container.get(SessionTrackingService).revokeUserSessions(
      userId,
      userId === actorUserId ? actorSessionId : undefined,
    );
    return { success: true };
  }

  async deleteUser(organizationId: string, userId: string): Promise<boolean> {
    const existing = await this.userRepository.getUserById(organizationId, userId);
    if (!existing) {
      throw new ApiError('Users.deleteUser', 'User not found');
    }
    if (existing.staffMemberId) {
      await this.userRepository.updateUser(organizationId, userId, userId, {
        securityRoleId: null,
        isActive: true,
      });
      return true;
    }
    if (existing.securityRole?.code === 'ADMINISTRATOR') {
      throw new ApiError('Users.deleteUser', 'Default Administrator user cannot be deleted');
    }
    return this.userRepository.deleteUser(organizationId, userId);
  }
}
