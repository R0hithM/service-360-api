import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dbConfig } from '../../config/db';
import {
  createGstBundleSchema,
  gstInvoicesQuerySchema,
  updateGstBundleSchema,
  updateGstSettingsSchema,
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

    const clearedStart = updateGstSettingsSchema.safeParse({ gstStartDate: null });
    assert.equal(clearedStart.success, true);
    if (clearedStart.success) {
      assert.equal(clearedStart.data.gstStartDate, null);
    }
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
      assert.ok(captured[1].sql.includes('LEFT JOIN LATERAL'));
      assert.ok(captured[1].sql.includes('LIMIT 1'));
    } finally {
      (dbConfig as unknown as { query: typeof dbConfig.query }).query = originalQuery;
    }
  });

  it('normalizes overlapping add/remove IDs without executing redundant item queries', async () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const bundleId = '22222222-2222-4222-8222-222222222222';
    const sharedOrderId = '33333333-3333-4333-8333-333333333333';
    const executedSql: string[] = [];
    const originalTx = dbConfig.transaction.bind(dbConfig);

    const fakeBundle = {
      bundleId,
      organizationId: orgId,
      bundleCode: 'GST-202612-B2C-ABC123',
      title: 'Test Bundle',
      segment: 'B2C',
      returnPeriod: '2026-12',
      filingStatus: 'Draft',
      filingDate: null,
      arnReference: null,
      notes: null,
      invoiceCount: 1,
      taxableAmount: 100,
      cgstAmount: 9,
      sgstAmount: 9,
      igstAmount: 0,
      taxAmount: 18,
      grandTotal: 118,
      isDeleted: false,
      createdDate: 1700000000,
      updatedDate: 1700000000,
      createdBy: null,
      updatedBy: null,
    };

    (dbConfig as unknown as { transaction: typeof dbConfig.transaction }).transaction = (async <
      T,
    >(
      cb: (manager: unknown) => Promise<T>,
    ): Promise<T> => {
      const fakeManager = {
        getRepository: () => ({
          findOne: async () => ({ ...fakeBundle }),
          save: async (entity: unknown) => entity,
          create: (data: unknown) => data,
        }),
        query: async (sql: string) => {
          executedSql.push(sql);
          return [{ invoiceCount: 1, taxableAmount: 100, cgstAmount: 9, sgstAmount: 9, igstAmount: 0, taxAmount: 18, grandTotal: 118, b2bCount: 0, b2cCount: 1 }];
        },
      };
      return cb(fakeManager);
    }) as typeof dbConfig.transaction;

    try {
      await GstFilingService.updateBundle(orgId, bundleId, null, {
        title: 'Updated Bundle',
        addSalesOrderIds: [sharedOrderId],
        removeSalesOrderIds: [sharedOrderId],
      });
      assert.equal(executedSql.some((s) => s.includes('SET is_deleted = TRUE')), false);
      assert.equal(executedSql.some((s) => s.includes('FROM sales_orders')), false);
    } finally {
      (dbConfig as unknown as { transaction: typeof dbConfig.transaction }).transaction = originalTx;
    }
  });
});
