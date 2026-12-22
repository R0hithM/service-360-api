import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dbConfig } from '../../config/db';
import { globalSearchQuerySchema } from './global-search.schema';
import { GlobalSearchService } from './global-search.service';
import { scoreFieldMatch } from './search-ranking.service';

describe('GlobalSearch Module', () => {
  it('validates search query schema with sort and deep offset', () => {
    const parsed = globalSearchQuerySchema.parse({
      q: '  9876543210  ',
      category: 'customers',
      limit: '10',
      offset: '600',
      sort: 'recent',
    });
    assert.equal(parsed.q, '9876543210');
    assert.equal(parsed.category, 'customers');
    assert.equal(parsed.limit, 10);
    assert.equal(parsed.offset, 600);
    assert.equal(parsed.sort, 'recent');

    assert.throws(() => globalSearchQuerySchema.parse({ q: '   ' }));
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

  it('skips restricted providers, scopes every query to organizationId, and returns true total_count', async () => {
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
            total_count: 42,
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
      assert.equal(result.total, 42);
      assert.equal(result.categoryCounts.customers, 42);
      assert.equal(result.groups[0].total, 42);
      assert.equal(result.groups[0].items[0].metaRightValue, '₹4,500');
      assert.equal(result.groups[0].items[0].route, '/customers/cust-1');
    } finally {
      (dbConfig as unknown as { query: typeof originalQuery }).query = originalQuery;
    }
  });

  it('enforces global ranking and global limit across categories when category=all', async () => {
    const originalQuery = dbConfig.query.bind(dbConfig);

    (dbConfig as unknown as { query: (sql: string, params?: unknown[]) => Promise<unknown[]> }).query = async (
      sql: string,
    ) => {
      if (sql.includes('FROM customers')) {
        return Array.from({ length: 4 }, (_, i) => ({
          id: `c-${i}`,
          code: `CUS-${i}`,
          name: `Test Customer ${i}`,
          phone: '9000000000',
          city: 'City',
          status: 'Active',
          ts: 1700000000 - i,
          outstanding: 0,
          total_count: 25,
        }));
      }
      if (sql.includes('FROM invoices')) {
        return [
          {
            id: 'inv-exact',
            code: 'TEST-1',
            customer_name: 'Someone',
            customer_phone: '9111111111',
            source_type: 'sales_order',
            source_id: 'so-1',
            grand_total: 500,
            balance_due: 0,
            amount_paid: 500,
            status: 'Completed',
            created_date: 1699999000,
            total_count: 10,
          },
          {
            id: 'inv-partial',
            code: 'INV-OTHER',
            customer_name: 'Test Customer',
            customer_phone: '9111111111',
            source_type: 'sales_order',
            source_id: 'so-2',
            grand_total: 300,
            balance_due: 300,
            amount_paid: 0,
            status: 'Pending',
            created_date: 1699999000,
            total_count: 10,
          },
        ];
      }
      return [];
    };

    try {
      const result = await GlobalSearchService.search(
        'org-tenant-1',
        'TEST-1',
        'all',
        { roleCode: 'AGENT', granted: new Set(['customers:view', 'billing:view']) },
        { limit: 3, offset: 0 },
      );

      const returnedItemsCount = result.groups.reduce((sum, g) => sum + g.items.length, 0);
      assert.equal(returnedItemsCount, 3);
      assert.equal(result.groups[0].category, 'billing');
      assert.equal(result.groups[0].items[0].title, 'TEST-1');
      assert.equal(result.total, 35);
      assert.equal(result.categoryCounts.customers, 25);
      assert.equal(result.categoryCounts.billing, 10);
    } finally {
      (dbConfig as unknown as { query: typeof originalQuery }).query = originalQuery;
    }
  });

  it('runs only the requested category provider and supports offset >= 50', async () => {
    const capturedQueries: Array<{ sql: string; params: unknown[] }> = [];
    const originalQuery = dbConfig.query.bind(dbConfig);

    (dbConfig as unknown as { query: (sql: string, params?: unknown[]) => Promise<unknown[]> }).query = async (
      sql: string,
      params: unknown[] = [],
    ) => {
      capturedQueries.push({ sql, params });
      return Array.from({ length: 65 }, (_, idx) => ({
        id: `cust-${idx}`,
        code: `CUS-${String(idx).padStart(3, '0')}`,
        name: `Customer ${idx}`,
        phone: `90000000${String(idx).padStart(2, '0')}`,
        city: 'Hyderabad',
        status: 'Active',
        ts: 1700000000 - idx,
        outstanding: 0,
        total_count: 120,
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

      assert.equal(capturedQueries.length, 1);
      assert.match(capturedQueries[0].sql, /FROM customers/);
      assert.equal(capturedQueries[0].params[2], 60);
      assert.equal(page.groups.length, 1);
      assert.equal(page.groups[0].items.length, 10);
      assert.equal(page.groups[0].total, 120);
      assert.equal(page.total, 120);
    } finally {
      (dbConfig as unknown as { query: typeof originalQuery }).query = originalQuery;
    }
  });

  it('passes ctx.limit to mastersProvider and omits relevance CASE when sort=recent', async () => {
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
        'Water',
        'masters',
        { roleCode: 'ADMINISTRATOR', granted: new Set() },
        { limit: 10, offset: 50, sort: 'recent' },
      );

      assert.ok(capturedQueries.length > 0);
      for (const q of capturedQueries) {
        assert.equal(q.params[4], 60);
        assert.doesNotMatch(q.sql, /CASE\s+WHEN/);
        assert.match(q.sql, /ORDER BY COALESCE\(updated_date, created_date, 0\) DESC/);
      }
    } finally {
      (dbConfig as unknown as { query: typeof originalQuery }).query = originalQuery;
    }
  });

  it('orders normalized phone exact matches with priority 0 in SQL ORDER BY', async () => {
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
        '+91 98765 43210',
        'customers',
        { roleCode: 'ADMINISTRATOR', granted: new Set() },
        { sort: 'relevance' },
      );

      assert.equal(capturedQueries.length, 1);
      assert.match(capturedQueries[0].sql, /regexp_replace\(c\.phone, '\[\^0-9\]', '', 'g'\) = \$7/);
      assert.equal(capturedQueries[0].params[6], '919876543210');
      assert.equal(capturedQueries[0].params[7], '%919876543210');
    } finally {
      (dbConfig as unknown as { query: typeof originalQuery }).query = originalQuery;
    }
  });

  it('prioritizes HSN exact matches in mastersProvider, scores inventory barcodes, and normalizes finance phones', async () => {
    const capturedQueries: Array<{ sql: string; params: unknown[] }> = [];
    const originalQuery = dbConfig.query.bind(dbConfig);

    (dbConfig as unknown as { query: (sql: string, params?: unknown[]) => Promise<unknown[]> }).query = async (
      sql: string,
      params: unknown[] = [],
    ) => {
      capturedQueries.push({ sql, params });
      if (sql.includes('FROM products')) {
        return [
          {
            id: 'p-bc',
            code: 'PRD099',
            name: 'Filter Cartridge',
            sku: 'FC-10',
            barcode: 'BC915300242781',
            hsn: '8421',
            stock: 5,
            sell_price: 500,
            category_name: 'Filters',
            brand_name: 'Kent',
            ts: 1700000000,
            total_count: 1,
          },
        ];
      }
      return [];
    };

    try {
      await GlobalSearchService.search(
        'org-tenant-1',
        '8421',
        'masters',
        { roleCode: 'ADMINISTRATOR', granted: new Set() },
      );
      const catQuery = capturedQueries.find((q) => q.sql.includes('FROM product_categories'));
      assert.ok(catQuery);
      assert.match(catQuery.sql, /LOWER\(COALESCE\(hsn,''\)\) = LOWER\(\$3\)/);

      const invRes = await GlobalSearchService.search(
        'org-tenant-1',
        'BC915300242781',
        'inventory',
        { roleCode: 'ADMINISTRATOR', granted: new Set() },
      );
      assert.equal(invRes.groups[0].items[0].score, 90);

      capturedQueries.length = 0;
      const hsnRes = await GlobalSearchService.search(
        'org-tenant-1',
        '8421',
        'inventory',
        { roleCode: 'ADMINISTRATOR', granted: new Set() },
      );
      const prodQuery = capturedQueries.find((q) => q.sql.includes('FROM products'));
      assert.ok(prodQuery);
      assert.match(prodQuery.sql, /LOWER\(COALESCE\(p\.hsn,''\)\) = LOWER\(\$4\)/);
      assert.equal(hsnRes.groups[0].items[0].score, 90);

      capturedQueries.length = 0;
      await GlobalSearchService.search(
        'org-tenant-1',
        '+91 98765 43210',
        'billing',
        { roleCode: 'ADMINISTRATOR', granted: new Set() },
      );
      assert.equal(capturedQueries.length, 1);
      assert.match(capturedQueries[0].sql, /regexp_replace\(COALESCE\(customer_phone,''\), '\[\^0-9\]', '', 'g'\) = \$7/);
      assert.equal(capturedQueries[0].params[5], '%919876543210%');
      assert.equal(capturedQueries[0].params[6], '919876543210');
    } finally {
      (dbConfig as unknown as { query: typeof originalQuery }).query = originalQuery;
    }
  });

  it('rejects offset above 1000 and escapes SQL LIKE wildcards in patterns', async () => {
    assert.throws(() => globalSearchQuerySchema.parse({ q: 'test', offset: '1001' }));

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
        '100%_off\\x',
        'customers',
        { roleCode: 'ADMINISTRATOR', granted: new Set() },
      );
      assert.equal(capturedQueries.length, 1);
      assert.equal(capturedQueries[0].params[1], '%100\\%\\_off\\\\x%');
      assert.ok(capturedQueries[0].params.includes('100%_off\\x'));
      assert.ok(capturedQueries[0].params.includes('100\\%\\_off\\\\x%'));
    } finally {
      (dbConfig as unknown as { query: typeof originalQuery }).query = originalQuery;
    }
  });
});
