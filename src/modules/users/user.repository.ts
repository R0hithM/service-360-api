import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { Role } from '../../models/entities/role';
import { SecurityRole } from '../../models/entities/security-role';
import { StaffMember } from '../../models/entities/staff-member';
import { User } from '../../models/entities/user';
import { unixSeconds } from '../../utils/unix-time';
import { UserDto } from './users.schema';

interface RawUserRow {
  user_id: string;
  full_name: string;
  email: string;
  mobile_number: string | null;
  staff_member_id: string | null;
  staff_code: string | null;
  staff_phone: string | null;
  security_role_id: string | null;
  sr_code: string | null;
  sr_name: string | null;
  sr_color: string | null;
  sr_is_permanent: boolean | null;
  is_active: boolean;
  last_login_date: string | number | null;
  created_date: string | number;
  updated_date: string | number;
}

function mapRawUser(row: RawUserRow): UserDto {
  return {
    id: row.user_id,
    userId: row.user_id,
    fullName: row.full_name,
    email: row.email,
    mobileNumber: row.mobile_number,
    staffMemberId: row.staff_member_id,
    staffCode: row.staff_code,
    staffPhone: row.staff_phone,
    securityRoleId: row.security_role_id,
    securityRole:
      row.security_role_id && row.sr_name
        ? {
            id: row.security_role_id,
            code: row.sr_code ?? '',
            name: row.sr_name,
            color: row.sr_color ?? '#3B82F6',
            isPermanent: Boolean(row.sr_is_permanent),
          }
        : null,
    isActive: row.is_active,
    lastLoginDate: row.last_login_date !== null ? Number(row.last_login_date) : null,
    createdAt: Number(row.created_date),
    updatedAt: Number(row.updated_date),
  };
}

@Service()
export class UserRepository {
  private readonly userRepo = dbConfig.getRepository(User);

  async getUsers(organizationId: string): Promise<UserDto[]> {
    const rows = (await dbConfig.query(
      `
      SELECT
        u.user_id,
        u.full_name,
        u.email,
        u.mobile_number,
        u.staff_member_id,
        sm.code AS staff_code,
        sm.phone AS staff_phone,
        u.security_role_id,
        sr.code AS sr_code,
        sr.name AS sr_name,
        sr.color AS sr_color,
        sr.is_permanent AS sr_is_permanent,
        u.is_active,
        u.last_login_date,
        u.created_date,
        u.updated_date
      FROM users u
      JOIN security_roles sr ON sr.security_role_id = u.security_role_id
      LEFT JOIN staff_members sm ON sm.staff_member_id = u.staff_member_id
      WHERE u.organization_id = $1
        AND u.security_role_id IS NOT NULL
      ORDER BY u.created_date DESC
      `,
      [organizationId],
    )) as RawUserRow[];

    return rows.map(mapRawUser);
  }

  async getUserById(organizationId: string, userId: string): Promise<UserDto | null> {
    const rows = (await dbConfig.query(
      `
      SELECT
        u.user_id,
        u.full_name,
        u.email,
        u.mobile_number,
        u.staff_member_id,
        sm.code AS staff_code,
        sm.phone AS staff_phone,
        u.security_role_id,
        sr.code AS sr_code,
        sr.name AS sr_name,
        sr.color AS sr_color,
        sr.is_permanent AS sr_is_permanent,
        u.is_active,
        u.last_login_date,
        u.created_date,
        u.updated_date
      FROM users u
      LEFT JOIN security_roles sr ON sr.security_role_id = u.security_role_id
      LEFT JOIN staff_members sm ON sm.staff_member_id = u.staff_member_id
      WHERE u.organization_id = $1 AND u.user_id = $2
      LIMIT 1
      `,
      [organizationId, userId],
    )) as RawUserRow[];

    return rows[0] ? mapRawUser(rows[0]) : null;
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.userRepo.findOne({ where: { email: email.toLowerCase() } });
  }

  async findByMobileNumber(mobileNumber: string): Promise<User | null> {
    return this.userRepo.findOne({ where: { mobileNumber } });
  }

  async findSecurityRole(organizationId: string, securityRoleId: string): Promise<SecurityRole | null> {
    return dbConfig.getRepository(SecurityRole).findOne({
      where: { organizationId, securityRoleId, isActive: true },
    });
  }

  async getActorSecurityContext(
    organizationId: string,
    actorUserId: string,
  ): Promise<{ roleCode: string; permissions: Set<string> } | null> {
    if (!actorUserId) {
      return null;
    }
    const rows = (await dbConfig.query(
      `
      SELECT sr.code AS role_code, p.code AS perm_code
      FROM users u
      JOIN security_roles sr ON sr.security_role_id = u.security_role_id
      LEFT JOIN security_role_permissions srp ON srp.security_role_id = sr.security_role_id
      LEFT JOIN permissions p ON p.permission_id = srp.permission_id
      WHERE u.user_id = $1
        AND u.organization_id = $2
        AND u.is_active = TRUE
        AND sr.is_active = TRUE
      `,
      [actorUserId, organizationId],
    )) as Array<{ role_code: string; perm_code: string | null }>;

    if (rows.length === 0) {
      return null;
    }

    return {
      roleCode: rows[0].role_code,
      permissions: new Set(rows.map((r) => r.perm_code).filter((c): c is string => Boolean(c))),
    };
  }

  async getSecurityRolePermissions(securityRoleId: string): Promise<string[]> {
    const rows = (await dbConfig.query(
      `
      SELECT p.code AS perm_code
      FROM security_role_permissions srp
      JOIN permissions p ON p.permission_id = srp.permission_id
      WHERE srp.security_role_id = $1
      `,
      [securityRoleId],
    )) as Array<{ perm_code: string }>;
    return rows.map((r) => r.perm_code);
  }

  async findStaffMember(organizationId: string, staffMemberId: string): Promise<StaffMember | null> {
    return dbConfig.getRepository(StaffMember).findOne({
      where: { organizationId, staffMemberId, isDeleted: false },
    });
  }

  async findFallbackLegacyRoleId(organizationId: string): Promise<string> {
    const role = await dbConfig.getRepository(Role).findOne({
      where: { organizationId },
      order: { createdDate: 'ASC' },
    });
    if (!role) {
      throw new Error('Organization has no legacy role row for user foreign key');
    }
    return role.roleId;
  }

  async createUser(input: {
    organizationId: string;
    actorUserId: string;
    roleId: string;
    securityRoleId: string;
    staffMemberId: string | null;
    fullName: string;
    email: string;
    mobileNumber: string | null;
    passwordHash: string;
    isActive: boolean;
  }): Promise<UserDto> {
    const now = unixSeconds();

    const savedUser = await dbConfig.transaction(async (manager) => {
      const entity = manager.create(User, {
        organizationId: input.organizationId,
        roleId: input.roleId,
        securityRoleId: input.securityRoleId,
        staffMemberId: input.staffMemberId,
        fullName: input.fullName,
        email: input.email.toLowerCase(),
        mobileNumber: input.mobileNumber,
        passwordHash: input.passwordHash,
        isActive: input.isActive,
        createdDate: now,
        updatedDate: now,
        createdBy: input.actorUserId || null,
        updatedBy: input.actorUserId || null,
      });
      const created = await manager.save(entity);

      if (input.staffMemberId) {
        await manager.update(
          StaffMember,
          { organizationId: input.organizationId, staffMemberId: input.staffMemberId },
          { userId: created.userId, updatedDate: now, updatedBy: input.actorUserId || null },
        );
      }

      return created;
    });

    const dto = await this.getUserById(input.organizationId, savedUser.userId);
    if (!dto) {
      throw new Error('Failed to load created user');
    }
    return dto;
  }

  async updateUser(
    organizationId: string,
    userId: string,
    actorUserId: string,
    patch: Partial<User>,
  ): Promise<UserDto | null> {
    const now = unixSeconds();
    await this.userRepo.update(
      { organizationId, userId },
      { ...patch, updatedDate: now, updatedBy: actorUserId || null },
    );
    return this.getUserById(organizationId, userId);
  }

  async deleteUser(organizationId: string, userId: string): Promise<boolean> {
    return dbConfig.transaction(async (manager) => {
      await manager.update(
        StaffMember,
        { organizationId, userId },
        { userId: null, updatedDate: unixSeconds() },
      );
      const result = await manager.delete(User, { organizationId, userId });
      return (result.affected ?? 0) > 0;
    });
  }
}
