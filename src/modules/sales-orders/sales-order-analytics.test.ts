import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { SalesOrderRepository } from './sales-order.repository';
import {
  buildIstAnalyticsTrend,
  computeInvoicedDeltaPct,
  resolveAnalyticsWindows,
  SalesOrderService,
} from './sales-order.service';
import { salesOrdersSchemas } from './sales-orders.schema';

describe('Sales Orders Analytics', () => {
  it('validates analytics query params and rejects inverted date ranges', () => {
    const valid = salesOrdersSchemas.analytics.safeParse({
      fromDate: '1764547200',
      toDate: '1765324799',
    });
    assert.equal(valid.success, true);

    const invalidNegative = salesOrdersSchemas.analytics.safeParse({
      fromDate: -1,
    });
    assert.equal(invalidNegative.success, false);

    const invalidOrder = salesOrdersSchemas.analytics.safeParse({
      fromDate: '2000',
      toDate: '1000',
    });
    assert.equal(invalidOrder.success, false);
  });

  it('computes period-over-period invoiced delta percentage', () => {
    assert.equal(computeInvoicedDeltaPct(150000, 100000), 50);
    assert.equal(computeInvoicedDeltaPct(80000, 100000), -20);
    assert.equal(computeInvoicedDeltaPct(25000, 0), 100);
    assert.equal(computeInvoicedDeltaPct(0, 0), 0);
  });

  it('resolves exact inclusive previous-period UNIX boundaries and rejects inverted ranges', () => {
    const fromSec = 1764547200; // 2025-12-01T00:00:00Z
    const toSec = fromSec + 7 * 86400 - 1; // exact 7-day inclusive span
    const win = resolveAnalyticsWindows(fromSec, toSec);

    assert.equal(win.effectiveFrom, fromSec);
    assert.equal(win.effectiveTo, toSec);
    assert.equal(win.prevTo, fromSec - 1);
    assert.equal(win.effectiveTo - win.effectiveFrom, win.prevTo - win.prevFrom);

    assert.throws(
      () => resolveAnalyticsWindows(toSec, fromSec),
      (err: unknown) => err instanceof ApiError && err.type === 'SalesOrders.analytics',
    );
  });

  it('builds continuous IST daily trend buckets with zero-filled gaps', () => {
    const fromSec = Math.floor(new Date('2026-12-07T00:00:00+05:30').getTime() / 1000);
    const toSec = Math.floor(new Date('2026-12-09T23:59:59+05:30').getTime() / 1000);

    const trend = buildIstAnalyticsTrend(fromSec, toSec, [
      { day: '2026-12-07', invoiced: '12000', collected: '10000', orders: 1 },
      { day: '2026-12-09', invoiced: '25000', collected: '25000', orders: 2 },
    ]);

    assert.equal(trend.length, 3);
    assert.deepEqual(trend[0], { date: '2026-12-07', invoiced: 12000, collected: 10000, orders: 1 });
    assert.deepEqual(trend[1], { date: '2026-12-08', invoiced: 0, collected: 0, orders: 0 });
    assert.deepEqual(trend[2], { date: '2026-12-09', invoiced: 25000, collected: 25000, orders: 2 });
  });

  it('scopes all analytics queries by organizationId and handles empty and return-adjusted totals', async () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const capturedQueries: Array<{ sql: string; params: unknown[] }> = [];
    const originalQuery = dbConfig.query.bind(dbConfig);

    (dbConfig as unknown as { query: typeof dbConfig.query }).query = async <T = unknown>(
      sql: string,
      params: unknown[] = [],
    ): Promise<T> => {
      capturedQueries.push({ sql, params });
      if (sql.includes('AS "periodInvoiced"')) {
        return [{ periodOrders: 2, periodInvoiced: '50000', periodCollected: '35000', periodOutstanding: '15000', completedOrders: 1 }] as unknown as T;
      }
      if (sql.includes('AS "prevInvoiced"')) {
        return [{ prevInvoiced: '40000' }] as unknown as T;
      }
      if (sql.includes('AS "returnsTotal"')) {
        return [{ returnsTotal: '5000' }] as unknown as T;
      }
      return [] as unknown as T;
    };

    try {
      const service = new SalesOrderService({} as SalesOrderRepository);
      const fromSec = Math.floor(new Date('2026-12-08T00:00:00+05:30').getTime() / 1000);
      const toSec = Math.floor(new Date('2026-12-09T23:59:59+05:30').getTime() / 1000);
      const res = await service.getAnalytics(orgId, fromSec, toSec);

      assert.equal(capturedQueries.length, 13);
      for (const q of capturedQueries) {
        assert.equal(q.params[0], orgId);
        assert.match(q.sql, /organization_id\s*=\s*\$1/i);
      }

      assert.equal(res.kpis.periodInvoiced, 50000);
      assert.equal(res.kpis.returnsTotal, 5000);
      assert.equal(res.kpis.netRevenue, 45000);
      assert.equal(res.kpis.invoicedDeltaPct, 25);
      assert.equal(res.topProducts.length, 0);
      assert.equal(res.actionItems.pendingQuotations.length, 0);
    } finally {
      (dbConfig as unknown as { query: typeof dbConfig.query }).query = originalQuery;
    }
  });
});
