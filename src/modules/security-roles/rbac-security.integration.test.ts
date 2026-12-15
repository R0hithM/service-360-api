import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../../app';
import { dbConfig, initializeDatabase } from '../../config/db';
import { Organization } from '../../models/entities/organization';
import { Role } from '../../models/entities/role';
import { SecurityRole } from '../../models/entities/security-role';
import { User } from '../../models/entities/user';
import { signToken } from '../../utils/jwt';
import { unixSeconds } from '../../utils/unix-time';

describe('RBAC Security Enforcement - Live PostgreSQL Integration', () => {
  const orgId = '99990000-4444-4444-8444-444400000001';
  const sysRoleId = '99990000-4444-4444-8444-444400000010';
  const legacyRoleId = '99990000-4444-4444-8444-444400000011';
  const adminUserId = '99990000-4444-4444-8444-444400000020';
  const dashUserId = '99990000-4444-4444-8444-444400000021';
  const legacyUserId = '99990000-4444-4444-8444-444400000022';

  let isDbConnected = false;
  let adminSecRoleId = '';
  let dashSecRoleId = '';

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
    await dbConfig.query('DELETE FROM users WHERE organization_id = $1', [orgId]);
    await dbConfig.query(
      'DELETE FROM security_role_permissions WHERE security_role_id IN (SELECT security_role_id FROM security_roles WHERE organization_id = $1)',
      [orgId],
    );
    await dbConfig.query('DELETE FROM security_roles WHERE organization_id = $1', [orgId]);
    await dbConfig.query('DELETE FROM roles WHERE organization_id = $1', [orgId]);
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
        name: 'RBAC Security Test Org',
        slug: 'rbac-security-test-org',
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );

    await dbConfig.query('CALL sp_seed_organization_security_roles($1)', [orgId]);

    const adminRows = (await dbConfig.query(
      `SELECT security_role_id FROM security_roles WHERE organization_id = $1 AND code = 'ADMINISTRATOR' LIMIT 1`,
      [orgId],
    )) as Array<{ security_role_id: string }>;
    adminSecRoleId = adminRows[0].security_role_id;

    const dashRole = await dbConfig.getRepository(SecurityRole).save(
      dbConfig.getRepository(SecurityRole).create({
        organizationId: orgId,
        code: 'DASHBOARD_ONLY_TEST',
        name: 'Dashboard Only Test',
        isPermanent: false,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );
    dashSecRoleId = dashRole.securityRoleId;

    await dbConfig.query(
      `INSERT INTO security_role_permissions (security_role_id, permission_id)
       SELECT $1, permission_id FROM permissions WHERE code = 'dashboard:view'
       ON CONFLICT DO NOTHING`,
      [dashSecRoleId],
    );

    const roleRepo = dbConfig.getRepository(Role);
    await roleRepo.save([
      roleRepo.create({
        roleId: sysRoleId,
        organizationId: orgId,
        name: 'Admin',
        isSystem: true,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
      roleRepo.create({
        roleId: legacyRoleId,
        organizationId: orgId,
        name: 'Custom Legacy Staff',
        isSystem: false,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    const userRepo = dbConfig.getRepository(User);
    await userRepo.save([
      userRepo.create({
        userId: adminUserId,
        organizationId: orgId,
        roleId: sysRoleId,
        securityRoleId: adminSecRoleId,
        fullName: 'RBAC Admin',
        email: 'rbac-admin@test.local',
        passwordHash: 'hashed',
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
      userRepo.create({
        userId: dashUserId,
        organizationId: orgId,
        roleId: legacyRoleId,
        securityRoleId: dashSecRoleId,
        fullName: 'RAM 4488',
        email: 'rbac-dash@test.local',
        passwordHash: 'hashed',
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
      userRepo.create({
        userId: legacyUserId,
        organizationId: orgId,
        roleId: legacyRoleId,
        securityRoleId: null,
        fullName: 'Legacy Staff',
        email: 'rbac-legacy@test.local',
        passwordHash: 'hashed',
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    ]);
  });

  after(async () => {
    await cleanup();
  });

  it('blocks stale ADMINISTRATOR JWT after DB demotion or deactivation', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL is not available');
      return;
    }

    const staleAdminJwt = signToken({
      userId: adminUserId,
      email: 'rbac-admin@test.local',
      roleId: sysRoleId,
      organizationId: orgId,
      securityRoleId: adminSecRoleId,
      securityRoleCode: 'ADMINISTRATOR',
    });

    await withServer(async (baseUrl) => {
      const okRes = await fetch(`${baseUrl}/api/users`, {
        headers: { Authorization: `Bearer ${staleAdminJwt}` },
      });
      assert.equal(okRes.status, 200);

      // Demote user in DB to Dashboard-only role while keeping the same JWT
      await dbConfig.query('UPDATE users SET security_role_id = $1 WHERE user_id = $2', [
        dashSecRoleId,
        adminUserId,
      ]);

      const demotedRes = await fetch(`${baseUrl}/api/users`, {
        headers: { Authorization: `Bearer ${staleAdminJwt}` },
      });
      assert.equal(demotedRes.status, 403);

      // Restore admin role, then deactivate user
      await dbConfig.query(
        'UPDATE users SET security_role_id = $1, is_active = FALSE WHERE user_id = $2',
        [adminSecRoleId, adminUserId],
      );

      const deactivatedRes = await fetch(`${baseUrl}/api/users`, {
        headers: { Authorization: `Bearer ${staleAdminJwt}` },
      });
      assert.equal(deactivatedRes.status, 403);

      // Re-activate for subsequent tests
      await dbConfig.query('UPDATE users SET is_active = TRUE WHERE user_id = $1', [adminUserId]);
    });
  });

  it('blocks users whose assigned security_role is deactivated (is_active = FALSE)', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL is not available');
      return;
    }

    const dashJwt = signToken({
      userId: dashUserId,
      email: 'rbac-dash@test.local',
      roleId: legacyRoleId,
      organizationId: orgId,
      securityRoleId: dashSecRoleId,
      securityRoleCode: 'DASHBOARD_ONLY_TEST',
    });

    await withServer(async (baseUrl) => {
      const okRes = await fetch(`${baseUrl}/api/dashboard`, {
        headers: { Authorization: `Bearer ${dashJwt}` },
      });
      assert.equal(okRes.status, 200);

      await dbConfig.query(
        'UPDATE security_roles SET is_active = FALSE WHERE security_role_id = $1',
        [dashSecRoleId],
      );

      const blockedRes = await fetch(`${baseUrl}/api/dashboard`, {
        headers: { Authorization: `Bearer ${dashJwt}` },
      });
      assert.equal(blockedRes.status, 403);

      await dbConfig.query(
        'UPDATE security_roles SET is_active = TRUE WHERE security_role_id = $1',
        [dashSecRoleId],
      );
    });
  });

  it('blocks dashboard-only users from accessing /options endpoints', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL is not available');
      return;
    }

    const dashJwt = signToken({
      userId: dashUserId,
      email: 'rbac-dash@test.local',
      roleId: legacyRoleId,
      organizationId: orgId,
      securityRoleId: dashSecRoleId,
      securityRoleCode: 'DASHBOARD_ONLY_TEST',
    });

    await withServer(async (baseUrl) => {
      const optionPaths = [
        '/api/leads/options',
        '/api/customers/options',
        '/api/staff/options',
        '/api/referrals/options',
        '/api/customer-products/options',
        '/api/masters/products/options',
        '/api/roles/options',
      ];

      for (const path of optionPaths) {
        const res = await fetch(`${baseUrl}${path}`, {
          headers: { Authorization: `Bearer ${dashJwt}` },
        });
        assert.equal(res.status, 403, `Expected 403 on ${path} for dashboard-only user`);
      }
    });
  });

  it('does not escalate legacy non-admin staff without security_role_id to ADMINISTRATOR', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL is not available');
      return;
    }

    // Run the exact least-privilege admin backfill from security_roles_and_rbac.sql
    await dbConfig.query(
      `
      UPDATE users u
      SET security_role_id = sr.security_role_id
      FROM security_roles sr
      JOIN roles r ON r.organization_id = sr.organization_id
      WHERE sr.organization_id = u.organization_id
        AND sr.code = 'ADMINISTRATOR'
        AND sr.is_active = TRUE
        AND u.role_id = r.role_id
        AND u.security_role_id IS NULL
        AND u.staff_member_id IS NULL
        AND (r.is_system = TRUE OR UPPER(TRIM(r.name)) IN ('ADMIN', 'ADMINISTRATOR'))
      `,
    );

    const rows = (await dbConfig.query(
      'SELECT security_role_id FROM users WHERE user_id = $1',
      [legacyUserId],
    )) as Array<{ security_role_id: string | null }>;
    assert.equal(rows[0]?.security_role_id, null);

    const legacyJwt = signToken({
      userId: legacyUserId,
      email: 'rbac-legacy@test.local',
      roleId: legacyRoleId,
      organizationId: orgId,
    });

    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/users`, {
        headers: { Authorization: `Bearer ${legacyJwt}` },
      });
      assert.equal(res.status, 403);
    });
  });

  it('prevents non-Admin with users:manage from creating/promoting to ADMINISTRATOR or resetting Admin password (403)', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL is not available');
      return;
    }

    const now = unixSeconds();
    const userMgrRole = await dbConfig.getRepository(SecurityRole).save(
      dbConfig.getRepository(SecurityRole).create({
        organizationId: orgId,
        code: 'USER_MANAGER_TEST',
        name: 'User Manager Test',
        isPermanent: false,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );

    await dbConfig.query(
      `INSERT INTO security_role_permissions (security_role_id, permission_id)
       SELECT $1, permission_id FROM permissions WHERE code IN ('users:view', 'users:manage', 'dashboard:view')
       ON CONFLICT DO NOTHING`,
      [userMgrRole.securityRoleId],
    );

    const mgrUserId = '99990000-4444-4444-8444-444400000023';
    await dbConfig.getRepository(User).save(
      dbConfig.getRepository(User).create({
        userId: mgrUserId,
        organizationId: orgId,
        roleId: legacyRoleId,
        securityRoleId: userMgrRole.securityRoleId,
        fullName: 'User Manager',
        email: 'rbac-usermgr@test.local',
        passwordHash: 'hashed',
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );

    const mgrJwt = signToken({
      userId: mgrUserId,
      email: 'rbac-usermgr@test.local',
      roleId: legacyRoleId,
      organizationId: orgId,
      securityRoleId: userMgrRole.securityRoleId,
      securityRoleCode: 'USER_MANAGER_TEST',
    });

    await withServer(async (baseUrl) => {
      // 1. POST /api/users assigning ADMINISTRATOR -> 403
      const createAdminRes = await fetch(`${baseUrl}/api/users`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${mgrJwt}`,
        },
        body: JSON.stringify({
          fullName: 'Sneaky Admin',
          email: 'sneaky-admin@test.local',
          password: 'Password@123',
          securityRoleId: adminSecRoleId,
        }),
      });
      assert.equal(createAdminRes.status, 403);

      // 2. PUT /api/users/:id promoting dashboard user to ADMINISTRATOR -> 403
      const promoteRes = await fetch(`${baseUrl}/api/users/${dashUserId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${mgrJwt}`,
        },
        body: JSON.stringify({
          securityRoleId: adminSecRoleId,
        }),
      });
      assert.equal(promoteRes.status, 403);

      // 3. PUT /api/users/:id/password resetting ADMINISTRATOR password -> 403
      const resetAdminPwRes = await fetch(`${baseUrl}/api/users/${adminUserId}/password`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${mgrJwt}`,
        },
        body: JSON.stringify({
          password: 'HijackedPassword@123',
        }),
      });
      assert.equal(resetAdminPwRes.status, 403);
    });
  });
});
