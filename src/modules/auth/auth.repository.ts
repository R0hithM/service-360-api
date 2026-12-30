import { randomBytes } from 'crypto';
import { Service } from 'typedi';
import { EntityManager, QueryFailedError } from 'typeorm';
import { AUTH, ROLES } from '../../config/constants';
import { dbConfig } from '../../config/db';
import { Organization } from '../../models/entities/organization';
import { Permission } from '../../models/entities/permission';
import { Role } from '../../models/entities/role';
import { RolePermission } from '../../models/entities/role-permission';
import { SecurityRole } from '../../models/entities/security-role';
import { StaffMember } from '../../models/entities/staff-member';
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

  async findUserById(userId: string): Promise<User | null> {
    return this.userRepo.findOne({ where: { userId } });
  }

  async findUserByMobileNumber(mobileNumber: string): Promise<User | null> {
    return this.userRepo.findOne({ where: { mobileNumber } });
  }

  async findUserSecurityContext(
    user: User,
  ): Promise<{
    organizationName?: string;
    securityRole: { id: string; code: string; name: string; isPermanent: boolean } | null;
    permissions: string[];
    staffContext: { staffMemberId: string; code: string; name: string; staffType: string } | null;
    portalAccess: 'staff_only' | 'erp_only' | 'both';
  }> {
    const org = await this.findOrganizationById(user.organizationId);
    const securityRoleId = user.securityRoleId;

    let staffContext: { staffMemberId: string; code: string; name: string; staffType: string } | null = null;
    if (user.staffMemberId) {
      const staff = await dbConfig.getRepository(StaffMember).findOne({
        where: {
          staffMemberId: user.staffMemberId,
          organizationId: user.organizationId,
          isActive: true,
          isDeleted: false,
        },
      });
      if (staff) {
        staffContext = {
          staffMemberId: staff.staffMemberId,
          code: staff.code,
          name: staff.name,
          staffType: staff.staffType,
        };
      }
    }

    if (!securityRoleId) {
      return {
        organizationName: org?.name,
        securityRole: null,
        permissions: [],
        staffContext,
        portalAccess: staffContext ? 'staff_only' : 'erp_only',
      };
    }

    const role = await dbConfig
      .getRepository(SecurityRole)
      .findOne({ where: { securityRoleId, organizationId: user.organizationId, isActive: true } });

    if (!role) {
      return {
        organizationName: org?.name,
        securityRole: null,
        permissions: [],
        staffContext,
        portalAccess: staffContext ? 'staff_only' : 'erp_only',
      };
    }

    const permRows = (await dbConfig.query(
      `
      SELECT p.code
      FROM security_role_permissions srp
      JOIN permissions p ON p.permission_id = srp.permission_id
      WHERE srp.security_role_id = $1
      ORDER BY p.code ASC
      `,
      [role.securityRoleId],
    )) as Array<{ code: string }>;

    const securityRole = {
      id: role.securityRoleId,
      code: role.code,
      name: role.name,
      isPermanent: role.isPermanent,
    };

    return {
      organizationName: org?.name,
      securityRole,
      permissions: permRows.map((r) => r.code),
      staffContext,
      portalAccess: staffContext ? 'both' : 'erp_only',
    };
  }

  /**
   * Creates organization, default Admin role (all catalog permissions), and first user
   * in a single transaction. The email must already be verified; `consumeOtp` runs
   * inside that transaction so a failed registration leaves the code usable.
   */
  async registerOrganizationAdmin(input: {
    fullName: string;
    email: string;
    passwordHash: string;
    organizationName: string;
    mobileNumber: string | null;
    consumeOtp: (manager: EntityManager) => Promise<void>;
  }): Promise<User> {
    const now = unixSeconds();
    const baseSlug = slugify(input.organizationName);

    const saveWithSlug = (slug: string) =>
      dbConfig.transaction(async (manager) => {
        await input.consumeOtp(manager);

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
        await manager.query(
          `INSERT INTO warranty_types (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
           VALUES
             ($1, 'WTY001', 'Internal Warranty', 'Company / service center warranty', '#3B82F6', 10, TRUE, TRUE, EXTRACT(EPOCH FROM NOW())::BIGINT, EXTRACT(EPOCH FROM NOW())::BIGINT),
             ($1, 'WTY002', 'Manufacturer Warranty', 'OEM / brand warranty', '#10B981', 20, FALSE, TRUE, EXTRACT(EPOCH FROM NOW())::BIGINT, EXTRACT(EPOCH FROM NOW())::BIGINT)
           ON CONFLICT DO NOTHING`,
          [organization.organizationId],
        );
        await manager.query(
          `INSERT INTO stock_adjustment_reasons (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
           VALUES
             ($1, 'SAR001', 'Broken', 'Damaged or broken item', '#EF4444', 10, TRUE, TRUE, EXTRACT(EPOCH FROM NOW())::BIGINT, EXTRACT(EPOCH FROM NOW())::BIGINT),
             ($1, 'SAR002', 'Expired', 'Shelf life or validity expired', '#F59E0B', 20, FALSE, TRUE, EXTRACT(EPOCH FROM NOW())::BIGINT, EXTRACT(EPOCH FROM NOW())::BIGINT)
           ON CONFLICT DO NOTHING`,
          [organization.organizationId],
        );
        await manager.query('CALL sp_seed_organization_security_roles($1)', [organization.organizationId]);

        const adminSecurityRoles = (await manager.query(
          `SELECT security_role_id FROM security_roles WHERE organization_id = $1 AND code = 'ADMINISTRATOR' LIMIT 1`,
          [organization.organizationId],
        )) as Array<{ security_role_id: string }>;
        const adminSecurityRoleId = adminSecurityRoles[0]?.security_role_id ?? null;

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
          securityRoleId: adminSecurityRoleId,
          fullName: input.fullName,
          email: input.email,
          mobileNumber: input.mobileNumber,
          passwordHash: input.passwordHash,
          emailVerifiedDate: now,
          isActive: true,
          createdDate: now,
          updatedDate: now,
        });
        await manager.save(user);

        organization.ownerUserId = user.userId;
        organization.updatedDate = now;
        await manager.save(organization);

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
