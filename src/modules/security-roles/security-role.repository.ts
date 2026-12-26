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
      VALUES
        -- Overview
        ('dashboard:view', 'View Dashboard', 'Access main ERP dashboard KPIs and quick metrics', 'overview', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('summary:view', 'View Summary', 'Access executive summary and operational overview', 'overview', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('notifications:view', 'View & Receive Notifications', 'Receive staff punch-in/out, service completion & support alerts', 'overview', EXTRACT(EPOCH FROM NOW())::BIGINT),
        -- Sales & CRM
        ('leads:view', 'View Leads & Funnel', 'Read CRM leads list, funnel, and lead details', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('leads:create', 'Create Leads & Bulk Upload', 'Add new leads and import leads via bulk upload', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('leads:edit', 'Edit Leads & Follow-ups', 'Update lead status, details, notes, and log follow-ups', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('leads:convert', 'Convert Leads to Customers', 'Convert qualified leads into customer accounts', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('customers:view', 'View Customers & Profiles', 'View customer directory, profiles, and guest lookups', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('customers:create', 'Create Customers', 'Create new B2C/B2B customer profiles and add customer products', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('customers:edit', 'Edit Customers', 'Edit existing customer profiles and customer products', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('quotations:view', 'View Quotations', 'View sales quotations and line-item proposals', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('quotations:create', 'Create Quotations', 'Draft and share new customer quotations', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('quotations:edit', 'Edit Quotations', 'Modify existing quotations and prices', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('quotations:approve_discount', 'Approve Quotation Discounts', 'Authorize custom discounts above baseline limits', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('sales:view', 'View Sales Orders', 'View sales order list and order statuses', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('sales:create', 'Create Sales Orders', 'Create new customer sales orders', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('sales:edit', 'Edit Sales Orders', 'Modify existing sales orders', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('referrals:view', 'View Referrals & Commissions', 'View referral partners and commission summaries', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('referrals:create', 'Create Referrals', 'Create referral partner records', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('referrals:edit', 'Edit Referrals', 'Modify referral partner records and record payouts', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
        -- Operations
        ('inventory:view', 'View Inventory & Stock', 'Check product and spare part stock levels', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('inventory:create', 'Create Inventory Items', 'Add new products and spare parts to inventory', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('inventory:edit', 'Edit Inventory Items', 'Edit existing products, spares, and adjust stock levels', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('inventory:view_cost', 'View Cost Price & Margins', 'View and edit product/spare cost prices, margins, and inventory value at cost', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('services:view', 'View Service Calls & Parts Tracker', 'Read service requests, work queue, service list, and parts tracker', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('services:create', 'Create Service Requests', 'Book new installation, maintenance, or repair calls', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('services:edit', 'Edit Service Calls', 'Edit existing service requests and closures', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('services:approve', 'Approve Completed Services', 'Verify & approve or reject pending service closures and settlements', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('services:assign', 'Dispatch Techs, Calendar & Routes', 'Assign technicians, manage calendar and route plans', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('services:close', 'Execute & Close Service Calls', 'Complete assigned calls, checklists, and closures', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
        -- Contracts
        ('amc:view', 'View AMC Contracts', 'View active and expired AMC contracts', 'contracts', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('amc:create', 'Create AMC Contracts', 'Enroll new AMC agreements', 'contracts', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('amc:edit', 'Edit AMC Contracts', 'Modify and renew existing AMC agreements', 'contracts', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('warranty:view', 'View Warranties', 'Check product and spare part warranty coverage', 'contracts', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('complaints:view', 'View Complaints', 'View customer complaints and SLA status', 'contracts', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('complaints:create', 'Create Complaints', 'Raise new customer complaint tickets', 'contracts', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('complaints:edit', 'Edit Complaints', 'Update and resolve existing complaint tickets', 'contracts', EXTRACT(EPOCH FROM NOW())::BIGINT),
        -- Finance
        ('billing:view', 'View Invoices & Credit Notes', 'View tax invoices and credit notes', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('billing:create', 'Create Invoices & Credit Notes', 'Generate new GST invoices and credit notes', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('billing:edit', 'Edit Invoices & Sales Returns', 'Modify existing invoices and process sales returns', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('payments:view', 'View Payments, Dues & EMI', 'Read-only access to payments ledger, due payments, and EMI schedules', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('payments:collect', 'Collect Payments & Settlements', 'Record customer payments and staff cash handovers', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('payments:refund', 'Issue Refunds', 'Process cancellation refunds and settlements', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('expenses:view', 'View Expenses', 'View staff and business expense claims', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('expenses:create', 'Create Expenses', 'Submit new expense claims', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('expenses:edit', 'Edit Expenses', 'Modify existing expense claims', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('expenses:approve', 'Approve Staff Expense Claims', 'Approve or reject submitted expense claims', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('purchase:view', 'View Purchases & Suppliers', 'View purchase orders, suppliers, and request orders', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('purchase:create', 'Create Purchase Orders', 'Create new supplier purchase orders and drafts', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('purchase:edit', 'Edit Purchase Orders', 'Modify purchase orders and manage suppliers', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
        -- Admin
        ('staff:view', 'View Staff List & Performance', 'View staff directory, attendance, and performance', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('staff:create', 'Create Staff Members', 'Onboard new staff profiles', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('staff:edit', 'Edit Staff Members', 'Update staff profiles, salaries, targets, and leaves', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('staff:change_password', 'Change Staff Portal Password', 'Change or reset Staff Portal login passwords', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('staff_spares:manage', 'Staff Spare Parts Handling', 'Access Staff Spare Parts Handling menu, assign spare parts to field staff, record returns, and view stock reports & movement history', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('masters:view', 'View System Masters', 'View master tables and lookup values', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('masters:create', 'Create Master Records', 'Add new master entries (zones, categories, taxes, etc.)', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('masters:edit', 'Edit Master Records', 'Modify existing master entries', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('reports:view', 'View GST & Financial Reports', 'Access GST filings and business reports', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('audit:view', 'View Audit Trails & Invoice Audits', 'Access the global Audit Trail and per-invoice Audit History popups (requires at least one Edit permission)', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('settings:manage', 'Modify ERP & Invoice Settings', 'Configure organization, tax, and invoice settings', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
        -- Users & Roles
        ('users:view', 'View Users & Roles', 'View registered system users and role assignments', 'users', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('users:create', 'Create Users', 'Create new ERP login accounts', 'users', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('users:edit', 'Edit Users', 'Modify user accounts, role assignments, status & reset passwords', 'users', EXTRACT(EPOCH FROM NOW())::BIGINT),
        ('roles:manage', 'Manage Security Roles & Permissions', 'Create custom security roles and edit permissions', 'roles', EXTRACT(EPOCH FROM NOW())::BIGINT)
      ON CONFLICT (code) DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        module = EXCLUDED.module
      `,
    );

    // Migrate legacy combined *:manage / inventory:adjust role grants to granular :create / :edit keys
    await dbConfig.query(
      `
      INSERT INTO security_role_permissions (security_role_id, permission_id)
      SELECT DISTINCT srp.security_role_id, target.permission_id
      FROM security_role_permissions srp
      JOIN permissions legacy ON legacy.permission_id = srp.permission_id
      JOIN (VALUES
        ('customers:manage',  'customers:create'),
        ('customers:manage',  'customers:edit'),
        ('referrals:manage',  'referrals:create'),
        ('referrals:manage',  'referrals:edit'),
        ('inventory:adjust',  'inventory:edit'),
        ('amc:manage',        'amc:create'),
        ('amc:manage',        'amc:edit'),
        ('complaints:manage', 'complaints:create'),
        ('complaints:manage', 'complaints:edit'),
        ('purchase:manage',   'purchase:create'),
        ('purchase:manage',   'purchase:edit'),
        ('staff:manage',      'staff:create'),
        ('staff:manage',      'staff:edit'),
        ('masters:manage',    'masters:create'),
        ('masters:manage',    'masters:edit'),
        ('users:manage',      'users:create'),
        ('users:manage',      'users:edit')
      ) AS map(old_code, new_code) ON map.old_code = legacy.code
      JOIN permissions target ON target.code = map.new_code
      ON CONFLICT DO NOTHING
      `,
    );

    // Remove redundant combined and orphaned legacy permission rows
    await dbConfig.query(
      `
      DELETE FROM permissions
      WHERE code IN (
        'customers:manage', 'referrals:manage', 'inventory:adjust',
        'amc:manage', 'complaints:manage', 'purchase:manage',
        'staff:manage', 'masters:manage', 'users:manage',
        'users:read', 'users:update', 'users:delete',
        'roles:create', 'roles:read', 'roles:update', 'roles:delete'
      )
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
