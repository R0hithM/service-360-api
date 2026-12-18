import { Service } from 'typedi';
import { In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { Permission } from '../../models/entities/permission';
import { SecurityRole } from '../../models/entities/security-role';
import { SecurityRolePermission } from '../../models/entities/security-role-permission';
import { slugify } from '../../utils/slug';
import { unixSeconds } from '../../utils/unix-time';
import {
  CreateSecurityRoleInput,
  PermissionCatalogItemDto,
  SecurityRoleDto,
  SecurityRoleOptionDto,
  UpdateSecurityRoleInput,
} from './security-roles.schema';

const PERMANENT_ROLE_ORDER: Record<string, number> = {
  ADMINISTRATOR: 1,
  BRANCH_MANAGER: 2,
  SALES_EXECUTIVE: 3,
  SERVICE_TECHNICIAN: 4,
  ACCOUNTS: 5,
  SUPPORT_AGENT: 6,
};

function sortSecurityRoles<T extends { code: string; name: string; isPermanent: boolean; createdAt?: number }>(
  items: T[],
): T[] {
  return [...items].sort((a, b) => {
    if (a.isPermanent !== b.isPermanent) return a.isPermanent ? -1 : 1;
    if (a.isPermanent && b.isPermanent) {
      const orderA = PERMANENT_ROLE_ORDER[a.code] ?? 99;
      const orderB = PERMANENT_ROLE_ORDER[b.code] ?? 99;
      if (orderA !== orderB) return orderA - orderB;
    }
    const createdDiff = (a.createdAt ?? 0) - (b.createdAt ?? 0);
    if (createdDiff !== 0) return createdDiff;
    return a.name.localeCompare(b.name);
  });
}

@Service()
export class SecurityRoleRepository {
  private readonly roleRepo = dbConfig.getRepository(SecurityRole);
  private readonly permRepo = dbConfig.getRepository(Permission);

  async ensureOrgSeeded(organizationId: string): Promise<void> {
    const count = await this.roleRepo.count({ where: { organizationId } });
    if (count === 0) {
      await dbConfig.query('CALL sp_seed_organization_security_roles($1)', [organizationId]);
    }
  }

  async list(organizationId: string): Promise<SecurityRoleDto[]> {
    await this.ensureOrgSeeded(organizationId);

    const roles = await this.roleRepo.find({
      where: { organizationId },
      order: { isPermanent: 'DESC', createdDate: 'ASC', name: 'ASC' },
    });

    if (roles.length === 0) return [];

    const permRows = (await dbConfig.query(
      `
      SELECT srp.security_role_id, p.code
      FROM security_role_permissions srp
      JOIN permissions p ON p.permission_id = srp.permission_id
      JOIN security_roles sr ON sr.security_role_id = srp.security_role_id
      WHERE sr.organization_id = $1
      ORDER BY p.code ASC
      `,
      [organizationId],
    )) as Array<{ security_role_id: string; code: string }>;

    const countRows = (await dbConfig.query(
      `
      SELECT security_role_id, COUNT(*)::int AS user_count
      FROM users
      WHERE organization_id = $1 AND security_role_id IS NOT NULL
      GROUP BY security_role_id
      `,
      [organizationId],
    )) as Array<{ security_role_id: string; user_count: number }>;

    const permsByRole = new Map<string, string[]>();
    for (const row of permRows) {
      const list = permsByRole.get(row.security_role_id) ?? [];
      list.push(row.code);
      permsByRole.set(row.security_role_id, list);
    }

    const countsByRole = new Map<string, number>();
    for (const row of countRows) {
      countsByRole.set(row.security_role_id, Number(row.user_count));
    }

    const mapped = roles.map((r) => ({
      id: r.securityRoleId,
      code: r.code,
      name: r.name,
      description: r.description,
      color: r.color,
      isPermanent: r.isPermanent,
      isActive: r.isActive,
      userCount: countsByRole.get(r.securityRoleId) ?? 0,
      permissions: permsByRole.get(r.securityRoleId) ?? [],
      createdAt: r.createdDate,
      updatedAt: r.updatedDate,
    }));

    return sortSecurityRoles(mapped);
  }

  async listOptions(organizationId: string): Promise<SecurityRoleOptionDto[]> {
    await this.ensureOrgSeeded(organizationId);
    const roles = await this.roleRepo.find({
      where: { organizationId, isActive: true },
      order: { isPermanent: 'DESC', createdDate: 'ASC', name: 'ASC' },
    });
    const mapped = roles.map((r) => ({
      id: r.securityRoleId,
      code: r.code,
      name: r.name,
      color: r.color,
      isPermanent: r.isPermanent,
      createdAt: r.createdDate,
    }));
    return sortSecurityRoles(mapped).map(({ createdAt: _c, ...opt }) => opt);
  }

  async listPermissionsCatalog(): Promise<PermissionCatalogItemDto[]> {
    await dbConfig.query(
      `
      INSERT INTO permissions (code, name, description, module, created_date)
      VALUES (
        'notifications:view',
        'View & Receive Notifications',
        'Receive staff punch-in/out, service completion & support alerts',
        'overview',
        EXTRACT(EPOCH FROM NOW())::BIGINT
      )
      ON CONFLICT (code) DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        module = EXCLUDED.module
      `,
    );
    const perms = await this.permRepo.find({
      order: { module: 'ASC', code: 'ASC' },
    });
    return perms.map((p) => ({
      id: p.permissionId,
      code: p.code,
      name: p.name,
      description: p.description,
      module: p.module,
    }));
  }

  async findById(organizationId: string, securityRoleId: string): Promise<SecurityRole | null> {
    return this.roleRepo.findOne({ where: { organizationId, securityRoleId } });
  }

  async findByName(organizationId: string, name: string): Promise<SecurityRole | null> {
    return this.roleRepo.findOne({ where: { organizationId, name } });
  }

  async createCustomRole(
    organizationId: string,
    userId: string,
    input: CreateSecurityRoleInput,
  ): Promise<SecurityRoleDto> {
    const now = unixSeconds();
    const baseCode = slugify(input.name).replace(/-/g, '_').toUpperCase().slice(0, 50) || 'CUSTOM_ROLE';
    const uniqueSuffix = String(now).slice(-4);
    const code = `${baseCode}_${uniqueSuffix}`;

    return dbConfig.transaction(async (manager) => {
      const role = manager.create(SecurityRole, {
        organizationId,
        code,
        name: input.name,
        description: input.description ?? null,
        color: input.color ?? '#3B82F6',
        isPermanent: false,
        isActive: true,
        createdDate: now,
        updatedDate: now,
        createdBy: userId || null,
        updatedBy: userId || null,
      });
      await manager.save(role);

      const codes = Array.from(new Set(input.permissions));
      if (codes.length > 0) {
        const permEntities = await manager.find(Permission, { where: { code: In(codes) } });
        if (permEntities.length > 0) {
          const mappings = permEntities.map((p) =>
            manager.create(SecurityRolePermission, {
              securityRoleId: role.securityRoleId,
              permissionId: p.permissionId,
            }),
          );
          await manager.save(mappings);
        }
      }

      return {
        id: role.securityRoleId,
        code: role.code,
        name: role.name,
        description: role.description,
        color: role.color,
        isPermanent: role.isPermanent,
        isActive: role.isActive,
        userCount: 0,
        permissions: codes,
        createdAt: role.createdDate,
        updatedAt: role.updatedDate,
      };
    });
  }

  async replacePermissions(
    organizationId: string,
    securityRoleId: string,
    userId: string,
    permissionCodes: string[],
  ): Promise<SecurityRoleDto> {
    const now = unixSeconds();
    await dbConfig.transaction(async (manager) => {
      await manager.delete(SecurityRolePermission, { securityRoleId });

      const codes = Array.from(new Set(permissionCodes));
      if (codes.length > 0) {
        const permEntities = await manager.find(Permission, { where: { code: In(codes) } });
        if (permEntities.length > 0) {
          const mappings = permEntities.map((p) =>
            manager.create(SecurityRolePermission, {
              securityRoleId,
              permissionId: p.permissionId,
            }),
          );
          await manager.save(mappings);
        }
      }

      await manager.update(
        SecurityRole,
        { organizationId, securityRoleId },
        { updatedDate: now, updatedBy: userId || null },
      );
    });

    const all = await this.list(organizationId);
    const updated = all.find((r) => r.id === securityRoleId);
    if (!updated) {
      throw new Error('Security role not found after update');
    }
    return updated;
  }

  async updateCustomRole(
    organizationId: string,
    securityRoleId: string,
    userId: string,
    input: UpdateSecurityRoleInput,
  ): Promise<SecurityRoleDto> {
    const now = unixSeconds();
    const patch: Partial<SecurityRole> = {
      updatedDate: now,
      updatedBy: userId || null,
    };
    if (input.name !== undefined) patch.name = input.name;
    if (input.description !== undefined) patch.description = input.description;
    if (input.color !== undefined) patch.color = input.color;
    if (input.isActive !== undefined) patch.isActive = input.isActive;

    await this.roleRepo.update({ organizationId, securityRoleId }, patch);

    const all = await this.list(organizationId);
    const updated = all.find((r) => r.id === securityRoleId);
    if (!updated) {
      throw new Error('Security role not found after update');
    }
    return updated;
  }

  async deleteCustomRole(organizationId: string, securityRoleId: string): Promise<boolean> {
    const res = await this.roleRepo.delete({ organizationId, securityRoleId, isPermanent: false });
    return (res.affected ?? 0) > 0;
  }
}
