import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { NextFunction, Request, Response } from 'express';
import { dbConfig } from '../config/db';
import { RoleController } from './roles/role.controller';
import rolesRouter from './roles/roles.router';
import leadsRouter from './leads/leads.router';
import customerProductsRouter from './customer-products/customer-product.router';

interface JsonResponse {
  status: number;
  body: Record<string, unknown>;
}

async function requestJson(
  server: http.Server,
  method: string,
  path: string,
): Promise<JsonResponse> {
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Server not listening');
  }
  const url = `http://127.0.0.1:${addr.port}${path}`;
  const res = await fetch(url, { method });
  const body = (await res.json()) as Record<string, unknown>;
  return { status: res.status, body };
}

describe('Lightweight Options & Summary Routes', () => {
  const orgId = '11111111-1111-4111-8111-111111111111';
  const customerId = '22222222-2222-4222-8222-222222222222';
  let server: http.Server;
  let capturedQueries: Array<{ sql: string; params: unknown[] }> = [];
  let mockQueryRows: Array<Record<string, unknown>> = [];
  const originalQuery = dbConfig.query.bind(dbConfig);
  const originalRoleList = RoleController.prototype.list;

  before(async () => {
    (dbConfig as unknown as { query: (sql: string, params?: unknown[]) => Promise<unknown> }).query =
      async (sql: string, params: unknown[] = []) => {
        capturedQueries.push({ sql, params });
        return mockQueryRows;
      };

    RoleController.prototype.list = async () => [
      { id: 'role-1', name: 'Admin', isActive: true, isSystem: true } as never,
      { id: 'role-2', name: 'Inactive Role', isActive: false, isSystem: false } as never,
    ];

    const app = express();
    app.use((_req: Request, res: Response, next: NextFunction) => {
      res.locals.user = {
        organizationId: orgId,
        userId: '33333333-3333-4333-8333-333333333333',
      };
      next();
    });
    app.use('/api/leads', leadsRouter);
    app.use('/api/roles', rolesRouter);
    app.use('/api/customer-products', customerProductsRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
  });

  after(async () => {
    dbConfig.query = originalQuery;
    RoleController.prototype.list = originalRoleList;
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('GET /api/leads/options clamps limit to [1, 50], scopes by organizationId, and parameterizes search', async () => {
    capturedQueries = [];
    mockQueryRows = [{ id: 'lead-1', code: 'LD-001', name: 'Asha', phone: '9999999999' }];

    const res = await requestJson(server, 'GET', '/api/leads/options?search=Asha&limit=999');

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.deepEqual(res.body.data, mockQueryRows);
    assert.equal(capturedQueries.length, 1);
    assert.deepEqual(capturedQueries[0].params, [orgId, '%Asha%', 50]);
  });

  it('GET /api/roles/options returns only active roles with id, name, and isSystem', async () => {
    const res = await requestJson(server, 'GET', '/api/roles/options');

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.deepEqual(res.body.data, [{ id: 'role-1', name: 'Admin', isSystem: true }]);
  });

  it('GET /api/customer-products/customer/:customerId/summary scopes by org+customer and coerces price to number', async () => {
    capturedQueries = [];
    mockQueryRows = [
      {
        id: 'cp-1',
        customerId,
        productName: 'RO Purifier',
        price: '14999.50',
        amcStatus: 'Active',
      },
    ];

    const res = await requestJson(
      server,
      'GET',
      `/api/customer-products/customer/${customerId}/summary`,
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    const data = res.body.data as Array<Record<string, unknown>>;
    assert.equal(data.length, 1);
    assert.equal(data[0].price, 14999.5);
    assert.deepEqual(capturedQueries[0].params, [orgId, customerId]);
  });

  it('GET /api/customer-products/customer/:customerId/options guards VARCHAR warranty dates against CURRENT_DATE', async () => {
    capturedQueries = [];
    mockQueryRows = [
      {
        id: 'cp-1',
        productName: 'RO Purifier',
        warrantyStatus: 'Active',
      },
    ];

    const res = await requestJson(
      server,
      'GET',
      `/api/customer-products/customer/${customerId}/options`,
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(capturedQueries.length, 1);
    assert.match(capturedQueries[0].sql, /(?:NULLIF|COALESCE)\(TRIM\(cp\.warranty_end_date\), ''\)/);
    assert.match(capturedQueries[0].sql, /::date >= CURRENT_DATE/);
    assert.deepEqual(capturedQueries[0].params, [orgId, customerId]);
  });
});
