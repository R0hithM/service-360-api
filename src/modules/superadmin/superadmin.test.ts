import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dbConfig } from '../../config/db';
import { authMiddleware } from '../../middlewares/auth';
import { signToken } from '../../utils/jwt';
import { requireSuperAdmin, signSuperAdminToken } from './superadmin.middleware';
import { parseUserAgent } from './sessions/sessions.service';
import { updateUsageLimitsSchema } from './usage/usage.router';
import { OrganizationUsageLimitsService } from './usage/usage-limits.service';
import { estimateDataUriBytes } from './usage/usage-aggregator.service';

describe('Super Admin Security Isolation & Telemetry', () => {
  it('blocks Super Admin tokens from ERP authMiddleware', () => {
    const saToken = signSuperAdminToken({
      sub: 'sa-1',
      username: 'root',
      email: 'root@service360.local',
      sessionId: 'sess-1',
    });

    let statusCode = 200;
    let nextCalled = false;
    const req: any = { headers: { authorization: `Bearer ${saToken}` } };
    const res: any = {
      locals: {},
      status(code: number) {
        statusCode = code;
        return this;
      },
      json() {
        return this;
      },
    };

    authMiddleware(req, res, () => {
      nextCalled = true;
    });

    assert.equal(statusCode, 401);
    assert.equal(nextCalled, false);
  });

  it('blocks ERP user tokens from requireSuperAdmin middleware', async () => {
    const erpToken = signToken({
      userId: 'user-1',
      email: 'admin@tenant.com',
      roleId: 'role-1',
      organizationId: 'org-1',
      securityRoleCode: 'ADMINISTRATOR',
    });

    let statusCode = 200;
    let nextCalled = false;
    const req: any = { headers: { authorization: `Bearer ${erpToken}` } };
    const res: any = {
      locals: {},
      status(code: number) {
        statusCode = code;
        return this;
      },
      json() {
        return this;
      },
    };

    await requireSuperAdmin(req, res, () => {
      nextCalled = true;
    });

    assert.equal(statusCode, 401);
    assert.equal(nextCalled, false);
  });

  it('allows active Super Admin token and blocks inactive Super Admin in DB', async () => {
    const origGetRepo = dbConfig.getRepository;
    const saToken = signSuperAdminToken({
      sub: 'sa-1',
      username: 'root',
      email: 'root@service360.local',
      sessionId: 'sess-1',
    });

    try {
      let dbStatus: 'active' | 'suspended' = 'active';
      (dbConfig as any).getRepository = () => ({
        findOne: async () => ({
          superAdminId: 'sa-1',
          username: 'root',
          email: 'root@service360.local',
          fullName: 'Root Admin',
          status: dbStatus,
        }),
      });

      let nextCalled = false;
      const req: any = { headers: { authorization: `Bearer ${saToken}` } };
      const res: any = {
        locals: {},
        statusCode: 200,
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json() {
          return this;
        },
      };

      await requireSuperAdmin(req, res, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, true);
      assert.equal(res.locals.superAdmin.superAdminId, 'sa-1');

      dbStatus = 'suspended';
      nextCalled = false;
      await requireSuperAdmin(req, res, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, false);
      assert.equal(res.statusCode, 403);
    } finally {
      (dbConfig as any).getRepository = origGetRepo;
    }
  });

  it('parses device type and browser info from user-agent', () => {
    const desktop = parseUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
    );
    assert.equal(desktop.deviceType, 'Desktop');
    assert.equal(desktop.browserInfo, 'Google Chrome');

    const mobile = parseUserAgent(
      'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
    );
    assert.equal(mobile.deviceType, 'Mobile');
    assert.equal(mobile.browserInfo, 'Google Chrome');
  });

  it('rejects active ERP token immediately with 401 when organization is deactivated or session is revoked', async () => {
    const origIsInitialized = Object.getOwnPropertyDescriptor(dbConfig, 'isInitialized');
    const origQuery = dbConfig.query;
    const erpToken = signToken({
      userId: 'user-1',
      email: 'admin@tenant.com',
      roleId: 'role-1',
      organizationId: 'org-1',
      sessionId: 'sess-1',
    });

    try {
      Object.defineProperty(dbConfig, 'isInitialized', { value: true, configurable: true });

      // 1. Deactivated organization -> 401
      (dbConfig as any).query = async () => [
        { userActive: true, orgActive: false, orgStatus: 'inactive', sessionStatus: 'revoked' },
      ];
      let nextCalled = false;
      const res1: any = {
        locals: {},
        statusCode: 200,
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json() {
          return this;
        },
      };
      await authMiddleware({ headers: { authorization: `Bearer ${erpToken}` } } as any, res1, () => {
        nextCalled = true;
      });
      assert.equal(res1.statusCode, 401);
      assert.equal(nextCalled, false);

      // 2. Active organization but revoked session -> 401
      (dbConfig as any).query = async () => [
        { userActive: true, orgActive: true, orgStatus: 'active', sessionStatus: 'revoked' },
      ];
      const res2: any = {
        locals: {},
        statusCode: 200,
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json() {
          return this;
        },
      };
      await authMiddleware({ headers: { authorization: `Bearer ${erpToken}` } } as any, res2, () => {
        nextCalled = true;
      });
      assert.equal(res2.statusCode, 401);
      assert.equal(nextCalled, false);

      // 3. Active organization + active session -> next()
      (dbConfig as any).query = async () => [
        { userActive: true, orgActive: true, orgStatus: 'active', sessionStatus: 'active' },
      ];
      const res3: any = {
        locals: {},
        statusCode: 200,
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json() {
          return this;
        },
      };
      await authMiddleware({ headers: { authorization: `Bearer ${erpToken}` } } as any, res3, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, true);
    } finally {
      if (origIsInitialized) {
        Object.defineProperty(dbConfig, 'isInitialized', origIsInitialized);
      }
      (dbConfig as any).query = origQuery;
    }
  });

  it('rejects string "false" and out-of-range integers in updateUsageLimitsSchema', () => {
    const invalid = updateUsageLimitsSchema.safeParse({ enforceLimits: 'false' });
    assert.equal(invalid.success, false);

    const overflow = updateUsageLimitsSchema.safeParse({ maxUsers: 2_147_483_648 });
    assert.equal(overflow.success, false);

    const valid = updateUsageLimitsSchema.safeParse({
      maxUsers: 25,
      maxDatabaseBytes: null,
      enforceLimits: false,
    });
    assert.equal(valid.success, true);
  });

  it('assertWithinLimit enforces limits only when enforce_limits is true', async () => {
    const origIsInitialized = Object.getOwnPropertyDescriptor(dbConfig, 'isInitialized');
    const origQuery = dbConfig.query.bind(dbConfig);
    try {
      Object.defineProperty(dbConfig, 'isInitialized', { value: true, configurable: true });

      // 1. enforceLimits = false -> allows even if count >= maxUsers
      (dbConfig as any).query = async () => [
        { maxUsers: 5, maxCustomers: null, maxInvoices: null, maxDatabaseBytes: null, maxFileStorageBytes: null, enforceLimits: false },
      ];
      await OrganizationUsageLimitsService.assertWithinLimit('org-1', 'users');

      // 2. enforceLimits = true and count >= maxUsers -> throws 403 UsageLimit.exceeded
      let call = 0;
      (dbConfig as any).query = async () => {
        call++;
        if (call === 1) {
          return [
            { maxUsers: 5, maxCustomers: null, maxInvoices: null, maxDatabaseBytes: null, maxFileStorageBytes: null, enforceLimits: true },
          ];
        }
        return [{ cnt: 5 }];
      };
      await assert.rejects(
        () => OrganizationUsageLimitsService.assertWithinLimit('org-1', 'users'),
        (err: any) => err?.statusCode === 403 && err?.type === 'UsageLimit.exceeded',
      );
    } finally {
      if (origIsInitialized) {
        Object.defineProperty(dbConfig, 'isInitialized', origIsInitialized);
      }
      (dbConfig as any).query = origQuery;
    }
  });

  it('computes decoded bytes only for inline data URIs and 0 for external URLs', () => {
    const sample = Buffer.from('hello-service360').toString('base64');
    assert.equal(estimateDataUriBytes(`data:image/png;base64,${sample}`), 16);
    assert.equal(estimateDataUriBytes('https://cdn.example.com/uploads/logo.png'), 0);
    assert.equal(estimateDataUriBytes('/uploads/logo.png'), 0);
    assert.equal(estimateDataUriBytes(null), 0);
  });
});
