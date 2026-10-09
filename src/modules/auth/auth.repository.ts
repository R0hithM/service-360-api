import { randomBytes } from 'crypto';
import { Service } from 'typedi';
import { QueryFailedError } from 'typeorm';
import { AUTH, ROLES } from '../../config/constants';
import { dbConfig } from '../../config/db';
import { Organization } from '../../models/entities/organization';
import { Permission } from '../../models/entities/permission';
import { Role } from '../../models/entities/role';
import { RolePermission } from '../../models/entities/role-permission';
import { User } from '../../models/entities/user';
import { slugify } from '../../utils/slug';
import { unixSeconds } from '../../utils/unix-time';

export class AuthCredentialsError extends Error {
  constructor() {
    super('Invalid email or password');
    this.name = 'AuthCredentialsError';
  }
}

function isUniqueViolation(error: unknown, constraint: string): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }
  const driverError = error.driverError as { code?: string; constraint?: string };
  return driverError.code === '23505' && driverError.constraint === constraint;
}

@Service()
export class AuthRepository {
  private readonly userRepo = dbConfig.getRepository(User);
  private readonly organizationRepo = dbConfig.getRepository(Organization);

  findUserByEmail(email: string): Promise<User | null> {
    return this.userRepo.findOne({ where: { email } });
  }

  findOrganizationById(organizationId: string): Promise<Organization | null> {
    return this.organizationRepo.findOne({ where: { organizationId } });
  }

  updateLastLogin(userId: string, lastLoginDate: number): Promise<void> {
    return this.userRepo
      .update({ userId }, { lastLoginDate, updatedDate: lastLoginDate })
      .then(() => undefined);
  }

  /**
   * Creates organization, default Admin role (all catalog permissions), and first user
   * in a single transaction.
   */
  async registerOrganizationAdmin(input: {
    fullName: string;
    email: string;
    passwordHash: string;
    organizationName: string;
    mobileNumber: string | null;
  }): Promise<User> {
    const now = unixSeconds();
    const baseSlug = slugify(input.organizationName);

    const saveWithSlug = (slug: string) =>
      dbConfig.transaction(async (manager) => {
        const organization = manager.create(Organization, {
          name: input.organizationName,
          slug,
          isActive: true,
          createdDate: now,
          updatedDate: now,
        });
        await manager.save(organization);

        // Seed default master rows for this new organization. Runs inside the
        // same transaction so it is atomic with org/role/user creation. The SP
        // is idempotent (ON CONFLICT DO NOTHING), so a retry with a different
        // slug is safe.
        await manager.query('CALL sp_seed_organization_masters($1)', [organization.organizationId]);

        const role = manager.create(Role, {
          organizationId: organization.organizationId,
          name: AUTH.DEFAULT_ADMIN_ROLE_NAME,
          isSystem: true,
          isActive: true,
          createdDate: now,
          updatedDate: now,
        });
        await manager.save(role);

        const permissions = await manager.find(Permission);
        if (permissions.length > 0) {
          const rolePermissions = permissions.map((permission) =>
            manager.create(RolePermission, {
              roleId: role.roleId,
              permissionId: permission.permissionId,
            }),
          );
          await manager.save(rolePermissions);
        }

        const user = manager.create(User, {
          organizationId: organization.organizationId,
          roleId: role.roleId,
          fullName: input.fullName,
          email: input.email,
          mobileNumber: input.mobileNumber,
          passwordHash: input.passwordHash,
          isActive: true,
          createdDate: now,
          updatedDate: now,
        });
        await manager.save(user);

        role.createdBy = user.userId;
        role.updatedBy = user.userId;
        role.updatedDate = now;
        await manager.save(role);

        // Seed the additional system roles for this organization (Manager,
        // Technician, Sales Executive). They are created with is_system = true
        // and no role_permissions rows — the Admin role above stays the only
        // permission-attached seed. Runs inside the same transaction so the
        // seed is atomic with org/role/user creation.
        for (const systemRoleName of ROLES.SYSTEM_ROLE_SEED_NAMES) {
          const systemRole = manager.create(Role, {
            organizationId: organization.organizationId,
            name: systemRoleName,
            isSystem: true,
            isActive: true,
            createdDate: now,
            updatedDate: now,
            createdBy: user.userId,
            updatedBy: user.userId,
          });
          await manager.save(systemRole);
        }

        user.createdBy = user.userId;
        user.updatedBy = user.userId;
        await manager.save(user);

        return user;
      });

    try {
      return await saveWithSlug(baseSlug);
    } catch (error) {
      if (isUniqueViolation(error, 'idx_organizations_slug')) {
        return saveWithSlug(`${baseSlug}-${randomBytes(3).toString('hex')}`);
      }
      throw error;
    }
  }
}
