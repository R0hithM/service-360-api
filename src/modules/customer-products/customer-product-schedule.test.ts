import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addMonthsToIso,
  computeProductServiceSchedule,
  matchesDuePeriod,
  toIstIsoDateStr,
  type RawServiceScheduleRow,
} from './customer-product.service';

function makeBaseRow(overrides: Partial<RawServiceScheduleRow> = {}): RawServiceScheduleRow {
  return {
    customerProductId: 'cp-1',
    customerId: 'cust-1',
    customerCode: 'CUS0001',
    customerName: 'Ravi Kumar',
    customerPhone: '9876543210',
    customerAddress: '124 Rose Garden, Madhapur',
    customerSegment: 'B2C',
    zoneId: 'zone-1',
    zoneName: 'South',
    area: 'Madhapur',
    categoryId: 'cat-1',
    categoryName: 'Residential',
    customerTypeId: 'type-1',
    customerTypeName: 'VIP',
    productId: 'prod-1',
    productType: 'catalog',
    productName: 'RO Purifier Pro',
    brand: 'Kent',
    modelName: 'Grand+',
    serialNumber: 'SN-101',
    purchaseDate: '2026-01-15',
    installationDate: '2026-01-20',
    firstServiceDate: null,
    warrantyEndDate: null,
    cpServiceIntervalMonths: null,
    prodServiceIntervalMonths: null,
    createdDate: 1768435200,
    amcContractId: null,
    amcContractNumber: null,
    amcPlanName: null,
    amcEndDate: null,
    amcVisitsTotal: null,
    amcValidityMonths: null,
    amcCompletedVisits: null,
    lastServiceDate: null,
    lastServiceNumber: null,
    openServiceDate: null,
    openServiceNumber: null,
    openServiceStatus: null,
    ...overrides,
  };
}

describe('Customer Product Service Schedule', () => {
  it('classifies active AMC product, computes interval from plan visits, and marks past service Given', () => {
    const result = computeProductServiceSchedule(
      makeBaseRow({
        amcContractId: 'amc-1',
        amcContractNumber: 'AMC-001',
        amcPlanName: 'Gold 4V',
        amcEndDate: '2027-06-01',
        amcVisitsTotal: 4,
        amcValidityMonths: 12,
        amcCompletedVisits: 2,
        lastServiceDate: '2026-11-22',
        lastServiceNumber: 'SR-0042',
      }),
      '2026-12-11',
    );

    assert.equal(result.coverageTag, 'AMC');
    assert.equal(result.intervalMonths, 3);
    assert.equal(result.serviceLimitLabel, 'Every 3 Mo');
    assert.equal(result.pastServiceStatus, 'Given');
    assert.equal(result.nextServiceDate, '2027-02-22');
    assert.equal(result.dueStatus, 'Upcoming');
    assert.equal(result.isPendingMissed, false);
  });

  it('derives Warranty service limit from warranty duration and visits and shows next upcoming due when older cycles crossed >1 month ago', () => {
    const result = computeProductServiceSchedule(
      makeBaseRow({
        warrantyEndDate: '2027-05-01',
        warrantyMasterDuration: '1 Year',
        warrantyMasterVisits: 4,
        warrantyCompletedVisits: 1,
        lastServiceDate: '2026-04-12',
        lastServiceNumber: 'SR-0011',
      }),
      '2026-12-12',
    );

    assert.equal(result.coverageTag, 'Warranty');
    assert.equal(result.intervalMonths, 3);
    assert.equal(result.serviceLimitLabel, 'Every 3 Mo');
    assert.equal(result.missedCyclesCount, 2);
    assert.equal(result.nextServiceDate, '2027-01-12');
    assert.equal(result.dueStatus, 'Upcoming');
    assert.equal(result.isPendingMissed, true);
  });

  it('keeps recently crossed due date (<= 1 month ago) as Overdue in Upcoming Due', () => {
    const result = computeProductServiceSchedule(
      makeBaseRow({
        warrantyEndDate: '2025-12-31',
        prodServiceIntervalMonths: 3,
        lastServiceDate: '2026-08-25',
      }),
      '2026-12-12',
    );

    assert.equal(result.coverageTag, 'Paid');
    assert.equal(result.nextServiceDate, '2026-11-25');
    assert.equal(result.dueStatus, 'Overdue');
    assert.equal(result.missedCyclesCount, 1);
    assert.equal(result.isPendingMissed, true);
  });

  it('does not apply a hardcoded 6-month default when no service timeline is configured', () => {
    const result = computeProductServiceSchedule(
      makeBaseRow({
        productType: 'existing',
        warrantyEndDate: null,
        cpServiceIntervalMonths: null,
        prodServiceIntervalMonths: null,
        firstServiceDate: null,
      }),
      '2026-12-12',
    );

    assert.equal(result.coverageTag, 'Paid');
    assert.equal(result.intervalMonths, null);
    assert.equal(result.serviceLimitLabel, 'Not Configured');
    assert.equal(result.nextServiceDate, null);
    assert.equal(result.dueStatus, 'Not Scheduled');
    assert.equal(result.isPendingMissed, false);
  });

  it('uses existing product serviceIntervalMonths and firstServiceDate when provided', () => {
    const result = computeProductServiceSchedule(
      makeBaseRow({
        productType: 'existing',
        cpServiceIntervalMonths: 4,
        firstServiceDate: '2027-01-15',
      }),
      '2026-12-12',
    );

    assert.equal(result.coverageTag, 'Paid');
    assert.equal(result.intervalMonths, 4);
    assert.equal(result.serviceLimitLabel, 'Every 4 Mo');
    assert.equal(result.nextServiceDate, '2027-01-15');
    assert.equal(result.dueStatus, 'Upcoming');
    assert.equal(result.isPendingMissed, false);
  });

  it('resets active missed count to 0 when Service 4 completes after missed Services 2 & 3, and expires remaining warranty visits', () => {
    const afterCompletion = computeProductServiceSchedule(
      makeBaseRow({
        amcContractId: 'amc-1',
        amcContractNumber: 'AMC-4108',
        amcEndDate: '2027-06-01',
        amcVisitsTotal: 4,
        amcValidityMonths: 12,
        amcCompletedVisits: 2,
        lastServiceDate: '2026-12-10',
        lastServiceNumber: 'SR-0004',
        openServiceDate: '2026-11-18',
        openServiceNumber: 'SR-55494',
      }),
      '2026-12-13',
    );
    assert.equal(afterCompletion.missedCyclesCount, 0);
    assert.deepEqual(afterCompletion.missedCycleDates, []);
    assert.equal(afterCompletion.nextServiceDate, '2027-03-10');
    assert.equal(afterCompletion.dueStatus, 'Upcoming');

    const expiredWarranty = computeProductServiceSchedule(
      makeBaseRow({
        warrantyEndDate: '2026-11-01',
        warrantyMasterDuration: '1 Year',
        warrantyMasterVisits: 4,
        warrantyCompletedVisits: 2,
        lastServiceDate: '2026-08-01',
      }),
      '2026-12-13',
    );
    assert.equal(expiredWarranty.coverageTag, 'Paid');
    assert.equal(expiredWarranty.expiredEntitlementNote, 'Warranty Expired (2 unused services expired)');

    const manualPostExpiryTimeline = computeProductServiceSchedule(
      makeBaseRow({
        warrantyEndDate: '2026-11-01',
        lastServiceDate: '2026-08-01',
        cpServiceIntervalMonths: 3,
        firstServiceDate: '2027-01-15',
      }),
      '2026-12-13',
    );
    assert.equal(manualPostExpiryTimeline.coverageTag, 'Paid');
    assert.equal(manualPostExpiryTimeline.serviceLimitLabel, 'Every 3 Mo');
    assert.equal(manualPostExpiryTimeline.nextServiceDate, '2027-01-15');
  });

  it('evaluates duePeriod filters accurately', () => {
    assert.equal(matchesDuePeriod('2026-12-01', '2026-12-11', 'overdue'), true);
    assert.equal(matchesDuePeriod('2026-12-11', '2026-12-11', 'today'), true);
    assert.equal(matchesDuePeriod('2026-12-15', '2026-12-11', 'this_week'), true);
    assert.equal(matchesDuePeriod('2026-12-28', '2026-12-11', 'this_month'), true);
    assert.equal(matchesDuePeriod('2026-11-22', '2026-12-11', 'last_month'), true);
    assert.equal(matchesDuePeriod('2026-12-15', '2026-12-11', 'custom', '2026-12-10', '2026-12-20'), true);
    assert.equal(matchesDuePeriod('2026-12-25', '2026-12-11', 'custom', '2026-12-10', '2026-12-20'), false);
  });

  it('clamps month-end dates in addMonthsToIso and computes IST dates deterministically', () => {
    assert.equal(addMonthsToIso('2026-01-31', 1), '2026-02-28');
    assert.equal(addMonthsToIso('2024-01-31', 1), '2024-02-29');
    assert.equal(addMonthsToIso('2026-03-31', 1), '2026-04-30');
    assert.equal(toIstIsoDateStr(new Date('2026-12-12T18:45:00Z')), '2026-12-13');
    assert.equal(toIstIsoDateStr(new Date('2026-12-12T18:29:59Z')), '2026-12-12');
  });
});

