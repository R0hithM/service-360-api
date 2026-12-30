import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dbConfig } from '../../config/db';
import { REPORT_CATALOG } from './reports.catalog';
import { reportsSchemas } from './reports.schema';
import { escapeCsvCell, ReportsService } from './reports.service';

describe('Reports Module', () => {
  it('registers all 30 ERP reports across 6 categories including segregated payment reports', () => {
    assert.equal(REPORT_CATALOG.length, 30);
    const categories = new Set(REPORT_CATALOG.map((r) => r.category));
    assert.deepEqual(
      Array.from(categories).sort(),
      ['customers', 'finance', 'inventory', 'sales', 'service', 'staff'],
    );
    const keys = new Set(REPORT_CATALOG.map((r) => r.key));
    for (const k of [
      'payment-mode-ledger',
      'service-billing-coverage',
      'sales-segment-category-report',
      'credit-note-advance-ledger',
      'payments-collection',
      'expense-summary',
    ] as const) {
      assert.equal(keys.has(k), true, `Missing report key: ${k}`);
    }
    const payCol = REPORT_CATALOG.find((r) => r.key === 'payments-collection')!;
    assert.deepEqual(payCol.segmentOptions, ['Cleared', 'Partial']);
    const expSum = REPORT_CATALOG.find((r) => r.key === 'expense-summary')!;
    assert.ok(expSum.segmentOptions?.includes('Supplier Purchase'));
    assert.ok(expSum.segmentOptions?.includes('Customer Refund'));
  });

  it('validates report query params including granularity, segment, and inverted date ranges', () => {
    const valid = reportsSchemas.query.safeParse({
      fromDate: '1764547200',
      toDate: '1765324799',
      granularity: 'month',
      segment: 'B2B',
      page: '1',
      limit: '25',
    });
    assert.equal(valid.success, true);

    const inverted = reportsSchemas.query.safeParse({
      fromDate: '2000',
      toDate: '1000',
    });
    assert.equal(inverted.success, false);
  });

  it('neutralizes CSV formula injection and escapes commas/quotes', () => {
    assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(escapeCsvCell('+cmd'), "'+cmd");
    assert.equal(escapeCsvCell('Acme, "Pvt" Ltd'), '"Acme, ""Pvt"" Ltd"');
    assert.equal(escapeCsvCell(null), '');
  });

  it('scopes report SQL queries by organizationId', async () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const captured: Array<{ sql: string; params: unknown[] }> = [];
    const originalQuery = dbConfig.query.bind(dbConfig);

    (dbConfig as unknown as { query: typeof dbConfig.query }).query = async <T = unknown>(
      sql: string,
      params: unknown[] = [],
    ): Promise<T> => {
      captured.push({ sql, params });
      return [] as unknown as T;
    };

    try {
      const result = await ReportsService.runReport(orgId, 'sales-register', {
        fromDate: 1764547200,
        toDate: 1765324799,
        page: 1,
        limit: 25,
      });

      assert.equal(captured.length, 2);
      for (const q of captured) {
        assert.equal(q.params[0], orgId);
        assert.match(q.sql, /organization_id\s*=\s*\$1/i);
      }
      assert.equal(result.reportKey, 'sales-register');
      assert.equal(result.rows.length, 0);
      assert.equal(result.totalElements, 0);
    } finally {
      (dbConfig as unknown as { query: typeof dbConfig.query }).query = originalQuery;
    }
  });
});
