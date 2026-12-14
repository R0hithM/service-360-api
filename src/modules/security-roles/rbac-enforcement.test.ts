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

test('requirePermission validates ADMINISTRATOR against DB and blocks stale JWT claims', async () => {
  const originalQuery = dbConfig.query.bind(dbConfig);
  try {
    // 1. Active ADMINISTRATOR in DB -> allowed
    (dbConfig as unknown as { query: typeof dbConfig.query }).query = (async () => [
      { role_code: 'ADMINISTRATOR', perm_code: null },
    ]) as unknown as typeof dbConfig.query;

    const mw = requirePermission('users:manage');
    const activeAdmin = mockRes({
      userId: 'u-admin',
      organizationId: 'org-1',
      securityRoleCode: 'ADMINISTRATOR',
    });
    await mw(mockReq('POST'), activeAdmin.res, activeAdmin.next);
    assert.equal(activeAdmin.state.nextCalled, true);
    assert.equal(activeAdmin.state.statusCode, 200);

    // 2. Stale ADMINISTRATOR JWT after demotion in DB -> 403 Forbidden
    (dbConfig as unknown as { query: typeof dbConfig.query }).query = (async () => [
      { role_code: 'SUPPORT_AGENT', perm_code: 'dashboard:view' },
    ]) as unknown as typeof dbConfig.query;

    const demotedAdmin = mockRes({
      userId: 'u-admin',
      organizationId: 'org-1',
      securityRoleCode: 'ADMINISTRATOR',
    });
    await mw(mockReq('POST'), demotedAdmin.res, demotedAdmin.next);
    assert.equal(demotedAdmin.state.statusCode, 403);
    assert.equal(demotedAdmin.state.nextCalled, false);

    // 3. Stale ADMINISTRATOR JWT after deactivation or inactive security role -> 403 Forbidden
    (dbConfig as unknown as { query: typeof dbConfig.query }).query = (async () =>
      []) as unknown as typeof dbConfig.query;

    const deactivated = mockRes({
      userId: 'u-admin',
      organizationId: 'org-1',
      securityRoleCode: 'ADMINISTRATOR',
    });
    await mw(mockReq('POST'), deactivated.res, deactivated.next);
    assert.equal(deactivated.state.statusCode, 403);
    assert.equal(deactivated.state.nextCalled, false);
  } finally {
    (dbConfig as unknown as { query: typeof dbConfig.query }).query = originalQuery;
  }
});

test('Dashboard-only user (e.g. RAM 4488) gets 200 on dashboard:view and 403 on restricted APIs and /options', async () => {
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

    // Denied: GET /api/staff/options without operational permission
    const staffMw = requireMethodPermissions({
      GET: ['staff:view'],
      optionsPermissions: ['staff:view', 'users:manage', 'services:assign'],
    });
    const deniedStaffOpts = mockRes({ userId: 'u-ram', organizationId: 'org-1', securityRoleCode: 'CUSTOM_DASHBOARD' });
    await staffMw(mockReq('GET', '/options'), deniedStaffOpts.res, deniedStaffOpts.next);
    assert.equal(deniedStaffOpts.state.statusCode, 403);
    assert.equal(deniedStaffOpts.state.nextCalled, false);

    // Denied: GET /api/masters/products/options for dashboard-only user
    const mastersMw = requireMethodPermissions({
      GET: ['masters:view'],
      optionsPermissions: ['masters:view', 'leads:view', 'services:view'],
    });
    const deniedMasterOpts = mockRes({ userId: 'u-ram', organizationId: 'org-1', securityRoleCode: 'CUSTOM_DASHBOARD' });
    await mastersMw(mockReq('GET', '/products/options'), deniedMasterOpts.res, deniedMasterOpts.next);
    assert.equal(deniedMasterOpts.state.statusCode, 403);
    assert.equal(deniedMasterOpts.state.nextCalled, false);

    // Allowed: GET /api/masters/products/options for user with leads:view
    (dbConfig as unknown as { query: typeof dbConfig.query }).query = (async () => [
      { role_code: 'SALES_EXECUTIVE', perm_code: 'leads:view' },
    ]) as unknown as typeof dbConfig.query;
    const allowedOpts = mockRes({ userId: 'u-sales', organizationId: 'org-1', securityRoleCode: 'SALES_EXECUTIVE' });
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
