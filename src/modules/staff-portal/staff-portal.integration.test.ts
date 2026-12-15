import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Container } from 'typedi';
import app from '../../app';
import { dbConfig, initializeDatabase } from '../../config/db';
import { Organization } from '../../models/entities/organization';
import { Role } from '../../models/entities/role';
import { User } from '../../models/entities/user';
import { hashPassword } from '../../utils/password';
import { unixSeconds } from '../../utils/unix-time';
import { StaffService } from '../staff/staff.service';

describe('Staff Portal & Dual-Portal Auth - Live PostgreSQL Integration', () => {
  const orgId = '99990000-5555-4555-8555-555500000001';
  const adminRoleId = '99990000-5555-4555-8555-555500000010';
  const staffRoleId = '99990000-5555-4555-8555-555500000011';
  const adminUserId = '99990000-5555-4555-8555-555500000020';

  let isDbConnected = false;
  let adminToken = '';
  let salesSecRoleId = '';

  async function withServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    try {
      return await fn(`http://127.0.0.1:${port}`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  async function cleanup() {
    if (!isDbConnected) return;
    await dbConfig.query('DELETE FROM staff_allowances WHERE organization_id = $1', [orgId]);
    await dbConfig.query('DELETE FROM staff_payroll_slips WHERE organization_id = $1', [orgId]);
    await dbConfig.query('DELETE FROM staff_salary_structures WHERE organization_id = $1', [orgId]);
    await dbConfig.query('DELETE FROM staff_attendance_breaks WHERE organization_id = $1', [orgId]);
    await dbConfig.query('DELETE FROM staff_attendance_logs WHERE organization_id = $1', [orgId]);
    await dbConfig.query('DELETE FROM staff_members WHERE organization_id = $1', [orgId]);
    await dbConfig.query('DELETE FROM users WHERE organization_id = $1', [orgId]);
    await dbConfig.query(
      'DELETE FROM security_role_permissions WHERE security_role_id IN (SELECT security_role_id FROM security_roles WHERE organization_id = $1)',
      [orgId],
    );
    await dbConfig.query('DELETE FROM security_roles WHERE organization_id = $1', [orgId]);
    await dbConfig.query('DELETE FROM roles WHERE organization_id = $1', [orgId]);
    await dbConfig.query('DELETE FROM organization_code_sequences WHERE organization_id = $1', [orgId]);
    await dbConfig.query('DELETE FROM organizations WHERE organization_id = $1', [orgId]);
  }

  before(async () => {
    try {
      await initializeDatabase();
      isDbConnected = dbConfig.isInitialized;
    } catch {
      isDbConnected = false;
      return;
    }

    await cleanup();
    const now = unixSeconds();

    await dbConfig.getRepository(Organization).save(
      dbConfig.getRepository(Organization).create({
        organizationId: orgId,
        name: 'Staff Portal IT Org',
        slug: 'staff-portal-it-org',
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );

    await dbConfig.query('CALL sp_seed_organization_security_roles($1)', [orgId]);

    const rolesRows = (await dbConfig.query(
      `SELECT security_role_id, code FROM security_roles WHERE organization_id = $1 AND code IN ('ADMINISTRATOR', 'SALES_EXECUTIVE')`,
      [orgId],
    )) as Array<{ security_role_id: string; code: string }>;
    const adminSecRoleId = rolesRows.find((r) => r.code === 'ADMINISTRATOR')!.security_role_id;
    salesSecRoleId = rolesRows.find((r) => r.code === 'SALES_EXECUTIVE')!.security_role_id;

    const roleRepo = dbConfig.getRepository(Role);
    await roleRepo.save([
      roleRepo.create({
        roleId: adminRoleId,
        organizationId: orgId,
        name: 'Admin',
        isSystem: true,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
      roleRepo.create({
        roleId: staffRoleId,
        organizationId: orgId,
        name: 'Sales Executive',
        isSystem: false,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    const adminPasswordHash = await hashPassword('AdminPass@123');
    await dbConfig.getRepository(User).save(
      dbConfig.getRepository(User).create({
        userId: adminUserId,
        organizationId: orgId,
        roleId: adminRoleId,
        securityRoleId: adminSecRoleId,
        fullName: 'Portal IT Admin',
        email: 'portal-admin@test.local',
        passwordHash: adminPasswordHash,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );

    await withServer(async (baseUrl) => {
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'portal-admin@test.local', password: 'AdminPass@123' }),
      });
      const loginJson = (await loginRes.json()) as { token: string };
      adminToken = loginJson.token;
    });
  });

  after(async () => {
    await cleanup();
  });

  it('creates staff with portal credentials, isolates Staff Portal vs ERP, and supports passwordless ERP grant -> both', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL unavailable');
      return;
    }

    const staffService = Container.get(StaffService);
    const officeStaff = await staffService.create(
      {
        name: 'Priya Office',
        phone: '9888800001',
        email: 'priya-office@test.local',
        staffType: 'Office / Sales Staff',
        roleId: staffRoleId,
        monthlyBaseSalary: 28000,
        portalPassword: 'StaffPass@123',
      },
      orgId,
      adminUserId,
    );
    assert.equal(officeStaff.portalCredentials?.email, 'priya-office@test.local');
    assert.equal(officeStaff.portalCredentials?.password, 'StaffPass@123');

    const fieldAgent = await staffService.create(
      {
        name: 'Ravi Agent',
        phone: '9888800002',
        email: 'ravi-agent@test.local',
        staffType: 'Field Agent',
        roleId: staffRoleId,
        monthlyBaseSalary: 22000,
        portalPassword: 'AgentPass@123',
      },
      orgId,
      adminUserId,
    );

    await withServer(async (baseUrl) => {
      // 1. Office staff login -> staff_only
      const officeLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'priya-office@test.local', password: 'StaffPass@123' }),
      });
      assert.equal(officeLoginRes.status, 200);
      const officeLoginJson = (await officeLoginRes.json()) as {
        token: string;
        user: { portalAccess: string; securityRole: unknown; staffContext: { staffType: string } };
      };
      assert.equal(officeLoginJson.user.portalAccess, 'staff_only');
      assert.equal(officeLoginJson.user.securityRole, null);
      assert.equal(officeLoginJson.user.staffContext.staffType, 'Office / Sales Staff');

      const officeToken = officeLoginJson.token;

      // Office staff can access staff-portal dashboard, punch in, payroll, targets
      const dashRes = await fetch(`${baseUrl}/api/staff-portal/dashboard`, {
        headers: { Authorization: `Bearer ${officeToken}` },
      });
      assert.equal(dashRes.status, 200);

      const punchRes = await fetch(`${baseUrl}/api/staff-portal/attendance/shift`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${officeToken}` },
        body: JSON.stringify({ action: 'login', location: 'HQ' }),
      });
      assert.equal(punchRes.status, 200);

      // Office staff is blocked (403) from ERP routes and Field-Agent-only routes
      const erpUsersRes = await fetch(`${baseUrl}/api/users`, {
        headers: { Authorization: `Bearer ${officeToken}` },
      });
      assert.equal(erpUsersRes.status, 403);

      const fieldServicesRes = await fetch(`${baseUrl}/api/staff-portal/services`, {
        headers: { Authorization: `Bearer ${officeToken}` },
      });
      assert.equal(fieldServicesRes.status, 403);

      // 2. Field agent login -> can access /services, /spares, /payments
      const agentLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'ravi-agent@test.local', password: 'AgentPass@123' }),
      });
      const agentLoginJson = (await agentLoginRes.json()) as { token: string };
      const agentServicesRes = await fetch(`${baseUrl}/api/staff-portal/services`, {
        headers: { Authorization: `Bearer ${agentLoginJson.token}` },
      });
      assert.equal(agentServicesRes.status, 200);
      assert.ok(fieldAgent.id);

      // 3. Before ERP registration: Office/Field staff must NOT appear in GET /api/users,
      // and ONLY Office / Sales Staff appear in GET /api/staff/options?staffType=Office%20%2F%20Sales%20Staff&forErpRegistration=true
      const usersBeforeRes = await fetch(`${baseUrl}/api/users`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(usersBeforeRes.status, 200);
      const usersBeforeJson = (await usersBeforeRes.json()) as {
        data: Array<{ staffMemberId: string | null }>;
      };
      assert.equal(
        usersBeforeJson.data.some(
          (u) => u.staffMemberId === officeStaff.id || u.staffMemberId === fieldAgent.id,
        ),
        false,
      );

      const officeOptionsRes = await fetch(
        `${baseUrl}/api/staff/options?staffType=${encodeURIComponent('Office / Sales Staff')}&forErpRegistration=true`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      assert.equal(officeOptionsRes.status, 200);
      const officeOptionsJson = (await officeOptionsRes.json()) as Array<{
        id: string;
        hasPortalAccount?: boolean;
      }>;
      assert.equal(officeOptionsJson.some((s) => s.id === officeStaff.id && s.hasPortalAccount), true);
      assert.equal(officeOptionsJson.some((s) => s.id === fieldAgent.id), false);

      // 4. Grant ERP security role to Office staff WITHOUT password
      const grantRes = await fetch(`${baseUrl}/api/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          staffMemberId: officeStaff.id,
          fullName: officeStaff.name,
          email: 'priya-office@test.local',
          securityRoleId: salesSecRoleId,
          isActive: true,
        }),
      });
      assert.equal(grantRes.status, 201);

      // After ERP registration: Office staff now appears in GET /api/users
      const usersAfterRes = await fetch(`${baseUrl}/api/users`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const usersAfterJson = (await usersAfterRes.json()) as {
        data: Array<{ staffMemberId: string | null }>;
      };
      assert.equal(usersAfterJson.data.some((u) => u.staffMemberId === officeStaff.id), true);

      // Next login returns portalAccess: 'both' using the same password
      const dualLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'priya-office@test.local', password: 'StaffPass@123' }),
      });
      const dualLoginJson = (await dualLoginRes.json()) as {
        user: { portalAccess: string; securityRole: { code: string } };
      };
      assert.equal(dualLoginJson.user.portalAccess, 'both');
      assert.equal(dualLoginJson.user.securityRole.code, 'SALES_EXECUTIVE');
    });
  });
});
