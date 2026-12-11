import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dashboardSchemas } from './dashboard.schema';
import { computeDeltaPct, resolveDashboardWindow } from './dashboard.service';

describe('Executive Dashboard Module', () => {
  it('validates period and revenueWindow defaults and rejects invalid values', () => {
    const def = dashboardSchemas.query.parse({});
    assert.equal(def.period, 'this_month');
    assert.equal(def.revenueWindow, '12m');

    const fy = dashboardSchemas.query.parse({ period: 'this_fy', revenueWindow: '6m' });
    assert.equal(fy.period, 'this_fy');
    assert.equal(fy.revenueWindow, '6m');

    assert.throws(() => dashboardSchemas.query.parse({ period: 'invalid_period' }));
  });

  it('resolves IST period windows and previous comparison windows cleanly', () => {
    // 2026-12-11T06:00:00Z = 2026-12-11 11:30 IST
    const nowSec = Math.floor(new Date('2026-12-11T06:00:00Z').getTime() / 1000);
    const thisMonth = resolveDashboardWindow('this_month', nowSec);
    assert.equal(thisMonth.fromIso, '2026-12-01');
    assert.equal(thisMonth.toIso, '2026-12-31');
    assert.ok(thisMonth.prevFromSec !== null && thisMonth.prevToSec !== null);

    const all = resolveDashboardWindow('all', nowSec);
    assert.equal(all.fromSec, 0);
    assert.equal(all.prevFromSec, null);
  });

  it('computes period-over-period delta percentages accurately', () => {
    assert.equal(computeDeltaPct(150, 100), 50);
    assert.equal(computeDeltaPct(75, 100), -25);
    assert.equal(computeDeltaPct(50, 0), 100);
    assert.equal(computeDeltaPct(0, 0), 0);
    assert.equal(computeDeltaPct(100, null), null);
  });
});
