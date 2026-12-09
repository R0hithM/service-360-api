import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildIstAnalyticsTrend, computeInvoicedDeltaPct } from './sales-order.service';
import { salesOrdersSchemas } from './sales-orders.schema';

describe('Sales Orders Analytics', () => {
  it('validates analytics query params', () => {
    const valid = salesOrdersSchemas.analytics.safeParse({
      fromDate: '1764547200',
      toDate: '1765324799',
    });
    assert.equal(valid.success, true);

    const invalid = salesOrdersSchemas.analytics.safeParse({
      fromDate: -1,
    });
    assert.equal(invalid.success, false);
  });

  it('computes period-over-period invoiced delta percentage', () => {
    assert.equal(computeInvoicedDeltaPct(150000, 100000), 50);
    assert.equal(computeInvoicedDeltaPct(80000, 100000), -20);
    assert.equal(computeInvoicedDeltaPct(25000, 0), 100);
    assert.equal(computeInvoicedDeltaPct(0, 0), 0);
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
});
