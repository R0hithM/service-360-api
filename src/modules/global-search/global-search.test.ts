import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dbConfig } from '../../config/db';
import { globalSearchQuerySchema } from './global-search.schema';
import { GlobalSearchService } from './global-search.service';
import { scoreFieldMatch } from './search-ranking.service';

describe('GlobalSearch Module', () => {
  it('validates search query schema with sort and bounded offset', () => {
    const parsed = globalSearchQuerySchema.parse({
      q: '  9876543210  ',
      category: 'customers',
      limit: '10',
      offset: '50',
      sort: 'recent',
    });
    assert.equal(parsed.q, '9876543210');
    assert.equal(parsed.category, 'customers');
    assert.equal(parsed.limit, 10);
    assert.equal(parsed.offset, 50);
    assert.equal(parsed.sort, 'recent');

    assert.throws(() => globalSearchQuerySchema.parse({ q: '   ' }));
    assert.throws(() => globalSearchQuerySchema.parse({ q: 'a', offset: '501' }));
  });

  it('ranks exact ID > exact phone > exact SKU > partial text', () => {
    const exactId = scoreFieldMatch('INV-2026-001', '', { code: 'INV-2026-001' });
    const exactPhone = scoreFieldMatch('9876543210', '9876543210', { phone: '+91 9876543210' });
    const exactSku = scoreFieldMatch('UREA-001', '', { skuOrBarcode: 'UREA-001' });
    const partial = scoreFieldMatch('Ravi', '', { name: 'Ravi Kumar' });

    assert.ok(exactId.score > exactPhone.score);
    assert.ok(exactPhone.score > exactSku.score);
    assert.ok(exactSku.score > partial.score);
  });

  it('skips restricted providers, scopes every query to organizationId, and returns categoryCounts', async () => {
    const capturedQueries: Array<{ sql: string; params: unknown[] }> = [];
    const originalQuery = dbConfig.query.bind(dbConfig);

    (dbConfig as unknown as { query: (sql: string, params?: unknown[]) => Promise<unknown[]> }).query = async (
      sql: string,
      params: unknown[] = [],
    ) => {
      capturedQueries.push({ sql, params });
      if (sql.includes('FROM customers')) {
        return [
          {
            id: 'cust-1',
            code: 'CUS-001',
            name: 'Ravi Kumar',
            phone: '9876543210',
            city: 'Hyderabad',
            status: 'Active',
            ts: 1700000000,
            outstanding: 4500,
          },
        ];
      }
      return [];
    };

    try {
      const result = await GlobalSearchService.search(
        'org-tenant-1',
        '9876543210',
        'all',
        { roleCode: 'AGENT', granted: new Set(['customers:view']) },
      );

      assert.equal(capturedQueries.length, 1);
      assert.equal(capturedQueries[0].params[0], 'org-tenant-1');
      assert.match(capturedQueries[0].sql, /organization_id = \$1/);
      assert.match(capturedQueries[0].sql, /ORDER BY/);
      assert.equal(result.total, 1);
      assert.equal(result.categoryCounts.customers, 1);
      assert.equal(result.groups[0].category, 'customers');
      assert.equal(result.groups[0].items[0].metaRightValue, '₹4,500');
      assert.equal(result.groups[0].items[0].route, '/customers/cust-1');
    } finally {
      (dbConfig as unknown as { query: typeof originalQuery }).query = originalQuery;
    }
  });

  it('runs only the requested category provider and blocks unauthorized category access', async () => {
    const capturedQueries: Array<{ sql: string; params: unknown[] }> = [];
    const originalQuery = dbConfig.query.bind(dbConfig);

    (dbConfig as unknown as { query: (sql: string, params?: unknown[]) => Promise<unknown[]> }).query = async (
      sql: string,
      params: unknown[] = [],
    ) => {
      capturedQueries.push({ sql, params });
      return [];
    };

    try {
      await GlobalSearchService.search(
        'org-tenant-1',
        'Ravi',
        'customers',
        { roleCode: 'ADMINISTRATOR', granted: new Set() },
      );
      assert.equal(capturedQueries.length, 1);
      assert.match(capturedQueries[0].sql, /FROM customers/);

      capturedQueries.length = 0;
      const denied = await GlobalSearchService.search(
        'org-tenant-1',
        'Ravi',
        'customers',
        { roleCode: 'BILLING_ONLY', granted: new Set(['billing:view']) },
      );
      assert.equal(capturedQueries.length, 0);
      assert.equal(denied.total, 0);
      assert.equal(denied.groups.length, 0);
    } finally {
      (dbConfig as unknown as { query: typeof originalQuery }).query = originalQuery;
    }
  });

  it('supports pagination when offset >= 50', async () => {
    const capturedLimits: number[] = [];
    const originalQuery = dbConfig.query.bind(dbConfig);

    (dbConfig as unknown as { query: (sql: string, params?: unknown[]) => Promise<unknown[]> }).query = async (
      _sql: string,
      params: unknown[] = [],
    ) => {
      capturedLimits.push(Number(params[2] || 0));
      return Array.from({ length: 60 }, (_, idx) => ({
        id: `cust-${idx}`,
        code: `CUS-${String(idx).padStart(3, '0')}`,
        name: `Customer ${idx}`,
        phone: `90000000${String(idx).padStart(2, '0')}`,
        city: 'Hyderabad',
        status: 'Active',
        ts: 1700000000 - idx,
        outstanding: 0,
      }));
    };

    try {
      const page = await GlobalSearchService.search(
        'org-tenant-1',
        'Customer',
        'customers',
        { roleCode: 'ADMINISTRATOR', granted: new Set() },
        { limit: 10, offset: 50 },
      );

      assert.equal(capturedLimits[0], 60);
      assert.equal(page.groups.length, 1);
      assert.equal(page.groups[0].items.length, 10);
      assert.equal(page.groups[0].total, 60);
    } finally {
      (dbConfig as unknown as { query: typeof originalQuery }).query = originalQuery;
    }
  });
});
