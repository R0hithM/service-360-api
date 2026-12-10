import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dbConfig } from '../../config/db';
import {
  createGstBundleSchema,
  gstInvoicesQuerySchema,
  updateGstBundleSchema,
} from './gst-filing.schema';
import { GstFilingService } from './gst-filing.service';

describe('GST Filing Module', () => {
  it('validates invoice query params and rejects inverted date ranges', () => {
    const valid = gstInvoicesQuerySchema.safeParse({
      fromDate: '1764547200',
      toDate: '1765324799',
      segment: 'B2C',
      dueStatus: 'Due',
      filingStatus: 'Unfiled',
      page: '1',
      limit: '50',
    });
    assert.equal(valid.success, true);

    const inverted = gstInvoicesQuerySchema.safeParse({
      fromDate: '2000',
      toDate: '1000',
    });
    assert.equal(inverted.success, false);
  });

  it('validates bundle create and update payloads', () => {
    const emptyOrders = createGstBundleSchema.safeParse({
      title: 'GSTR-1 Dec 2026',
      segment: 'B2C',
      returnPeriod: '2026-12',
      filingStatus: 'Filed',
      salesOrderIds: [],
    });
    assert.equal(emptyOrders.success, false);

    const validBundle = createGstBundleSchema.safeParse({
      title: 'GSTR-1 Dec 2026 - B2C',
      segment: 'B2C',
      returnPeriod: '2026-12',
      filingStatus: 'Filed',
      salesOrderIds: ['11111111-1111-4111-8111-111111111111'],
    });
    assert.equal(validBundle.success, true);

    const invalidPeriod = updateGstBundleSchema.safeParse({
      returnPeriod: '12-2026',
    });
    assert.equal(invalidPeriod.success, false);
  });

  it('scopes GST-applicable invoice queries by organizationId and enforces tax_amount > 0', async () => {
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
      const result = await GstFilingService.listInvoices(orgId, {
        fromDate: 1764547200,
        toDate: 1765324799,
        segment: 'all',
        dueStatus: 'all',
        filingStatus: 'all',
        page: 1,
        limit: 50,
      });

      assert.equal(result.totalElements, 0);
      assert.equal(captured.length, 2);
      assert.equal(captured[1].params[0], orgId);
      assert.ok(captured[1].sql.includes('so.tax_amount > 0'));
      assert.ok(captured[1].sql.includes("so.status <> 'Draft'"));
    } finally {
      (dbConfig as unknown as { query: typeof dbConfig.query }).query = originalQuery;
    }
  });
});
