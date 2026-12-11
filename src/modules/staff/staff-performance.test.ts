import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { staffPerformanceSchemas } from './staff-performance.schema';
import {
  computePaceStatus,
  computeWeightedAttainment,
  getCatalogForStaffType,
  type StaffTargetMetricDto,
} from './staff-performance.service';

describe('Staff Performance & Targets Module', () => {
  it('returns distinct role-specific KPI catalogs for Field Agent and Office / Sales Staff', () => {
    const field = getCatalogForStaffType('Field Agent');
    const office = getCatalogForStaffType('Office / Sales Staff');

    assert.equal(field.length, 7);
    assert.equal(office.length, 7);
    assert.ok(field.some((m) => m.metricKey === 'installations'));
    assert.ok(field.some((m) => m.metricKey === 'service_calls'));
    assert.ok(office.some((m) => m.metricKey === 'sales_revenue' && m.unit === 'currency'));
    assert.ok(office.some((m) => m.metricKey === 'quotations_sent'));
  });

  it('validates month format and target payloads', () => {
    const parsed = staffPerformanceSchemas.query.parse({
      month: '2026-12',
      period: 'quarter',
      staffType: 'Field Agent',
    });
    assert.equal(parsed.month, '2026-12');
    assert.equal(parsed.period, 'quarter');

    assert.throws(() =>
      staffPerformanceSchemas.query.parse({ month: '2026-13', period: 'month' }),
    );
    assert.throws(() =>
      staffPerformanceSchemas.bulkAssign.parse({
        month: '2026-12',
        staffType: 'Field Agent',
        staffIds: [],
        targets: [{ metricKey: 'service_calls', targetValue: 30 }],
      }),
    );
  });

  it('computes Zoho-style pace status and weighted attainment accurately', () => {
    assert.equal(computePaceStatus(0, 0, 50), 'No Target');
    assert.equal(computePaceStatus(100, 105, 50), 'Ahead');
    assert.equal(computePaceStatus(100, 48, 50), 'On Track');
    assert.equal(computePaceStatus(100, 30, 50), 'At Risk');
    assert.equal(computePaceStatus(100, 10, 50), 'Behind');

    const metrics: StaffTargetMetricDto[] = [
      {
        metricKey: 'sales_revenue',
        metricLabel: 'Sales Revenue',
        unit: 'currency',
        description: '',
        targetValue: 100000,
        achievedValue: 100000,
        attainmentPct: 100,
        weightage: 60,
        incentiveNote: null,
        isActive: true,
        paceStatus: 'Ahead',
      },
      {
        metricKey: 'quotations_sent',
        metricLabel: 'Quotations Sent',
        unit: 'count',
        description: '',
        targetValue: 20,
        achievedValue: 10,
        attainmentPct: 50,
        weightage: 40,
        incentiveNote: null,
        isActive: true,
        paceStatus: 'On Track',
      },
    ];
    // 100 * 0.6 + 50 * 0.4 = 80
    assert.equal(computeWeightedAttainment(metrics), 80);
  });
});
