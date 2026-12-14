import test from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Request, Response } from 'express';
import { requireMethodPermissions, requirePermission } from '../../middlewares/permission';
import { dbConfig } from '../../config/db';

function mockReq(method: string, path = '/'): Request {
  return { method, path } as unknown as Request;
}

function mockRes(user?: Record<string, unknown>) {
  const state: { statusCode: number; body: unknown; nextCalled: boolean } = {
    statusCode: 200,
    body: null,
    nextCalled: false,
  };
  const res = {
    locals: user ? { user } : {},
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      state.body = payload;
      return this;
    },
  } as unknown as Response;

  const next: NextFunction = () => {
    state.nextCalled = true;
  };

  return { res, next, state };
}

test('requirePermission returns 401 when unauthenticated', async () => {
  const mw = requirePermission('dashboard:view');
  const { res, next, state } = mockRes(undefined);
  await mw(mockReq('GET'), res, next);
  assert.equal(state.statusCode, 401);
  assert.equal(state.nextCalled, false);
});

test('requirePermission allows ADMINISTRATOR without DB lookup', async () => {
  const mw = requirePermission('users:manage');
  const { res, next, state } = mockRes({
    userId: 'u-admin',
    organizationId: 'org-1',
    securityRoleCode: 'ADMINISTRATOR',
  });
  await mw(mockReq('POST'), res, next);
  assert.equal(state.nextCalled, true);
  assert.equal(state.statusCode, 200);
});

test('Dashboard-only user (e.g. RAM 4488) gets 200 on dashboard:view and 403 on restricted APIs', async () => {
  const originalQuery = dbConfig.query.bind(dbConfig);
  (dbConfig as unknown as { query: typeof dbConfig.query }).query = (async () => [
    { role_code: 'CUSTOM_DASHBOARD', perm_code: 'dashboard:view' },
  ]) as unknown as typeof dbConfig.query;

  try {
    // Allowed: GET /api/dashboard
    const dashMw = requireMethodPermissions({ GET: ['dashboard:view'] });
    const ok = mockRes({ userId: 'u-ram', organizationId: 'org-1', securityRoleCode: 'CUSTOM_DASHBOARD' });
    await dashMw(mockReq('GET', '/'), ok.res, ok.next);
    assert.equal(ok.state.nextCalled, true);

    // Denied: POST /api/customer-service-requests (services:create)
    const srPostMw = requireMethodPermissions({
      GET: ['services:view'],
      POST: ['services:create'],
    });
    const deniedSr = mockRes({ userId: 'u-ram', organizationId: 'org-1', securityRoleCode: 'CUSTOM_DASHBOARD' });
    await srPostMw(mockReq('POST', '/'), deniedSr.res, deniedSr.next);
    assert.equal(deniedSr.state.statusCode, 403);
    assert.equal(deniedSr.state.nextCalled, false);

    // Denied: GET /api/staff (staff:view)
    const staffMw = requireMethodPermissions({ GET: ['staff:view'], allowOptions: true });
    const deniedStaff = mockRes({ userId: 'u-ram', organizationId: 'org-1', securityRoleCode: 'CUSTOM_DASHBOARD' });
    await staffMw(mockReq('GET', '/'), deniedStaff.res, deniedStaff.next);
    assert.equal(deniedStaff.state.statusCode, 403);
    assert.equal(deniedStaff.state.nextCalled, false);

    // Allowed: GET /api/masters/products/options (shared dropdown options)
    const mastersMw = requireMethodPermissions({ GET: ['masters:view'], allowOptions: true });
    const allowedOpts = mockRes({ userId: 'u-ram', organizationId: 'org-1', securityRoleCode: 'CUSTOM_DASHBOARD' });
    await mastersMw(mockReq('GET', '/products/options'), allowedOpts.res, allowedOpts.next);
    assert.equal(allowedOpts.state.nextCalled, true);

    // Denied: unmapped HTTP method (PATCH on dashboard) -> fail-closed 403
    const deniedMethod = mockRes({ userId: 'u-ram', organizationId: 'org-1', securityRoleCode: 'CUSTOM_DASHBOARD' });
    await dashMw(mockReq('PATCH', '/'), deniedMethod.res, deniedMethod.next);
    assert.equal(deniedMethod.state.statusCode, 403);
    assert.equal(deniedMethod.state.nextCalled, false);
  } finally {
    (dbConfig as unknown as { query: typeof dbConfig.query }).query = originalQuery;
  }
});
