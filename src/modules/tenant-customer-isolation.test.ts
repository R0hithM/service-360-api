import test from 'node:test';
import assert from 'node:assert/strict';
import type { Response } from 'express';
import { ApiError } from '../models/api-error';
import { requireOrgId, resolveTenantCustomer } from '../utils/tenant-context';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const CUST_ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CUST_ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('requireOrgId rejects missing or invalid organization context with 401', () => {
  assert.throws(
    () => requireOrgId({ locals: {} } as unknown as Response),
    (err: unknown) => err instanceof ApiError && err.statusCode === 401,
  );
  assert.equal(
    requireOrgId({ locals: { user: { organizationId: ` ${ORG_A} ` } } } as unknown as Response),
    ORG_A,
  );
});

test('resolveTenantCustomer resolves same-organization UUID and code', async () => {
  const store = [
    { customerId: CUST_ORG_A, code: 'CUS0001', organizationId: ORG_A },
    { customerId: CUST_ORG_B, code: 'CUS0001', organizationId: ORG_B },
  ];

  const findCustomer = async (where: { customerId?: string; code?: string; organizationId: string }) => {
    const found = store.find(
      (c) =>
        c.organizationId === where.organizationId &&
        ((where.customerId && c.customerId === where.customerId) || (where.code && c.code === where.code)),
    );
    return found ? { customerId: found.customerId } : null;
  };

  assert.equal(await resolveTenantCustomer(CUST_ORG_A, ORG_A, { findCustomer }), CUST_ORG_A);
  assert.equal(await resolveTenantCustomer('CUS0001', ORG_A, { findCustomer }), CUST_ORG_A);
  assert.equal(await resolveTenantCustomer('CUS0001', ORG_B, { findCustomer }), CUST_ORG_B);
});

test('resolveTenantCustomer rejects cross-organization or unknown customer UUIDs with 404', async () => {
  const store = [{ customerId: CUST_ORG_B, code: 'CUS0001', organizationId: ORG_B }];

  const findCustomer = async (where: { customerId?: string; code?: string; organizationId: string }) => {
    const found = store.find(
      (c) =>
        c.organizationId === where.organizationId &&
        ((where.customerId && c.customerId === where.customerId) || (where.code && c.code === where.code)),
    );
    return found ? { customerId: found.customerId } : null;
  };

  await assert.rejects(
    () => resolveTenantCustomer(CUST_ORG_B, ORG_A, { findCustomer }),
    (err: unknown) => err instanceof ApiError && err.statusCode === 404,
  );

  await assert.rejects(
    () => resolveTenantCustomer('cccccccc-cccc-4ccc-8ccc-cccccccccccc', ORG_A, { findCustomer }),
    (err: unknown) => err instanceof ApiError && err.statusCode === 404,
  );
});

test('resolveTenantCustomer allows walkin keys only when allowWalkin is enabled and still rejects foreign UUIDs', async () => {
  const findCustomer = async () => null;

  assert.equal(
    await resolveTenantCustomer('walkin:Rahul', ORG_A, { allowWalkin: true, findCustomer }),
    'walkin:Rahul',
  );

  await assert.rejects(
    () => resolveTenantCustomer(CUST_ORG_B, ORG_A, { allowWalkin: true, findCustomer }),
    (err: unknown) => err instanceof ApiError && err.statusCode === 404,
  );
});
