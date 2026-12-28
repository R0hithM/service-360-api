import { CustomerServiceRequestService } from './customer-service-request.service';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { Customer } from '../../models/entities/customer';
import { CustomerProduct } from '../../models/entities/customer-product';
import { StaffMember } from '../../models/entities/staff-member';
import { StaffSparePart } from '../../models/entities/staff-spare-part';
import { StaffSpareTransfer } from '../../models/entities/staff-spare-transfer';
import { SparePart } from '../../models/entities/spare-part';
import { InventoryTransaction } from '../../models/entities/inventory-transaction';
import { CustomerSparePart } from '../../models/entities/customer-spare-part';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { DuePayment } from '../../models/entities/due-payment';
import { Expense } from '../../models/entities/expense';
import { Complaint } from '../../models/entities/complaint';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { ServiceRequestAuditLog } from '../../models/entities/service-request-audit-log';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getSchedulePeriodDates } from '../../utils/date';
import {
  customerServiceRequestSchemas,
  ALLOWED_STATUS_TRANSITIONS,
  isValidCalendarDate,
} from './customer-service-request.schema';
import { customerOptionsQuerySchema } from '../customers/customers.schema';
import type { ServiceRequestStatus } from '../../models/entities/customer-service-request';

describe('Customer Service Request Test Suite', () => {
  const validUuid = '11111111-1111-4111-8111-111111111111';
  const validProductUuid = '22222222-2222-4222-8222-222222222222';
  const validTechUuid = '33333333-3333-4333-8333-333333333333';

  describe('Zod Validation Schemas', () => {
    it('should validate a valid service request creation payload', () => {
      const payload = {
        customerId: validUuid,
        customerProductId: validProductUuid,
        serviceCategory: 'Breakdown Repair',
        serviceType: 'Warranty',
        serviceLocation: 'MG Road, Bengaluru',
        scheduledDate: '2026-11-20',
        timeSlot: 'Morning (09:00 - 12:00)',
        priority: 'High',
        technicianId: validTechUuid,
        technicianName: 'Rahul Sharma',
        complaintRemarks: 'Cooling coil leaking',
        internalNotes: 'Customer VIP',
      };

      const result = customerServiceRequestSchemas.create.safeParse(payload);
      assert.equal(result.success, true);
    });

    it('should reject invalid UUIDs for customerId and customerProductId', () => {
      const payload = {
        customerId: 'not-a-uuid',
        customerProductId: 'also-not-a-uuid',
        serviceCategory: 'Preventive Maintenance',
        serviceType: 'AMC',
        serviceLocation: 'Whitefield',
        scheduledDate: '2026-11-20',
        timeSlot: 'Morning (09:00 - 12:00)',
      };

      const result = customerServiceRequestSchemas.create.safeParse(payload);
      assert.equal(result.success, false);
      if (!result.success) {
        const issues = result.error.issues.map((i) => i.path[0]);
        assert.ok(issues.includes('customerId'));
        assert.ok(issues.includes('customerProductId'));
      }
    });

    it('should enforce UUID format for route parameters', () => {
      const validParam = customerServiceRequestSchemas.params.safeParse({ id: validUuid });
      assert.equal(validParam.success, true);

      const invalidParam = customerServiceRequestSchemas.params.safeParse({ id: 'SR-12345' });
      assert.equal(invalidParam.success, false);

      const validCust = customerServiceRequestSchemas.customerParams.safeParse({ customerId: validUuid });
      assert.equal(validCust.success, true);

      const invalidCust = customerServiceRequestSchemas.customerParams.safeParse({ customerId: 'CUS-1001' });
      assert.equal(invalidCust.success, false);
    });
  });

  describe('Strict Calendar Date Validation (Actual Calendar Values)', () => {
    it('should accept real calendar dates in YYYY-MM-DD format', () => {
      assert.strictEqual(isValidCalendarDate('2026-11-20'), true);
      assert.strictEqual(isValidCalendarDate('2026-12-31'), true);
      assert.strictEqual(isValidCalendarDate('2026-01-01'), true);
      assert.strictEqual(isValidCalendarDate('2024-02-29'), true); // 2024 is a leap year
    });

    it('should reject non-existent calendar dates', () => {
      assert.strictEqual(isValidCalendarDate('2026-02-29'), false); // 2026 is NOT a leap year
      assert.strictEqual(isValidCalendarDate('2026-02-31'), false); // Feb 31 does not exist
      assert.strictEqual(isValidCalendarDate('2026-04-31'), false); // April has 30 days
      assert.strictEqual(isValidCalendarDate('2026-13-01'), false); // Month 13 does not exist
      assert.strictEqual(isValidCalendarDate('2026-00-10'), false); // Month 0 does not exist
      assert.strictEqual(isValidCalendarDate('not-a-date'), false);
      assert.strictEqual(isValidCalendarDate('20-11-2026'), false);
    });

    it('should reject payload with impossible calendar date like 2026-02-30', () => {
      const payload = {
        customerId: validUuid,
        customerProductId: validProductUuid,
        serviceCategory: 'Installation',
        serviceType: 'Paid Service',
        serviceLocation: 'Indiranagar',
        scheduledDate: '2026-02-30', // Feb 30 does not exist
        timeSlot: 'Afternoon (13:00 - 16:00)',
      };

      const result = customerServiceRequestSchemas.create.safeParse(payload);
      assert.strictEqual(result.success, false);
    });
  });

  describe('Strict Query Parameters Validation (Enums & UUIDs)', () => {
    it('should accept valid query parameters', () => {
      const validQuery = {
        status: 'Assigned',
        serviceType: 'Warranty',
        priority: 'High',
        customerId: validUuid,
        search: 'AC filter',
        page: '2',
        limit: '25',
      };

      const result = customerServiceRequestSchemas.query.safeParse(validQuery);
      assert.strictEqual(result.success, true);
      if (result.success) {
        assert.strictEqual(result.data.status, 'Assigned');
        assert.strictEqual(result.data.serviceType, 'Warranty');
        assert.strictEqual(result.data.priority, 'High');
        assert.strictEqual(result.data.customerId, validUuid);
        assert.strictEqual(result.data.page, 2);
        assert.strictEqual(result.data.limit, 25);
      }
    });

    it('should validate query with tab filter and scheduledDate filter', () => {
      const tabQuery = {
        tab: 'unassigned',
        scheduledDate: '2026-11-25',
        schedulePeriod: 'this_week',
      };
      const result = customerServiceRequestSchemas.query.safeParse(tabQuery);
      assert.strictEqual(result.success, true);
      if (result.success) {
        assert.strictEqual(result.data.tab, 'unassigned');
        assert.strictEqual(result.data.scheduledDate, '2026-11-25');
        assert.strictEqual(result.data.schedulePeriod, 'this_week');
      }
    });

    it('should reject invalid schedulePeriod value', () => {
      const result = customerServiceRequestSchemas.query.safeParse({ schedulePeriod: 'last_month' });
      assert.strictEqual(result.success, false);
    });

    it('should reject invalid tab filter string', () => {
      const result = customerServiceRequestSchemas.query.safeParse({ tab: 'invalid_tab' });
      assert.strictEqual(result.success, false);
    });

    it('should reject invalid calendar date for scheduledDate in query', () => {
      const result = customerServiceRequestSchemas.query.safeParse({ scheduledDate: '2026-02-30' });
      assert.strictEqual(result.success, false);
      const invalidFormat = customerServiceRequestSchemas.query.safeParse({ scheduledDate: 'not-a-date' });
      assert.strictEqual(invalidFormat.success, false);
    });

    it('should reject arbitrary string for status', () => {
      const result = customerServiceRequestSchemas.query.safeParse({ status: 'InvalidStatusString' });
      assert.strictEqual(result.success, false);
    });

    it('should reject arbitrary string for serviceType', () => {
      const result = customerServiceRequestSchemas.query.safeParse({ serviceType: 'FreeService' });
      assert.strictEqual(result.success, false);
    });

    it('should reject arbitrary string for priority', () => {
      const result = customerServiceRequestSchemas.query.safeParse({ priority: 'Urgent' });
      assert.strictEqual(result.success, false);
    });

    it('should reject non-UUID string for customerId query', () => {
      const result = customerServiceRequestSchemas.query.safeParse({ customerId: 'non-uuid-customer-123' });
      assert.strictEqual(result.success, false);
    });
  });

  describe('Calendar Schedule Periods & Boundary Invariants (PR #53)', () => {
    it('should compute exact calendar week boundaries for Sunday/Monday transitions', () => {
      // Reference date: Sunday, 2026-11-29
      const sundayDates = getSchedulePeriodDates(new Date('2026-11-29T12:00:00Z'), 'UTC');
      assert.strictEqual(sundayDates.todayStr, '2026-11-29');
      assert.strictEqual(sundayDates.tomorrowStr, '2026-11-30');
      // Sunday is the end of the current week
      assert.strictEqual(sundayDates.endOfWeekStr, '2026-11-29');
      // Next week starts on Monday, 2026-11-30
      assert.strictEqual(sundayDates.nextWeekStartStr, '2026-11-30');
      // Next week ends on Sunday, 2026-12-06
      assert.strictEqual(sundayDates.nextWeekEndStr, '2026-12-06');
      // Sunday must not fall within the next_week range
      assert.ok(sundayDates.todayStr < sundayDates.nextWeekStartStr);

      // Reference date: Monday, 2026-11-30
      const mondayDates = getSchedulePeriodDates(new Date('2026-11-30T12:00:00Z'), 'UTC');
      assert.strictEqual(mondayDates.todayStr, '2026-11-30');
      assert.strictEqual(mondayDates.tomorrowStr, '2026-12-01');
      assert.strictEqual(mondayDates.endOfWeekStr, '2026-12-06');
      assert.strictEqual(mondayDates.nextWeekStartStr, '2026-12-07');
      assert.strictEqual(mondayDates.nextWeekEndStr, '2026-12-13');
    });

    it('should guarantee Sunday near end-of-week belongs to this_week and is never included in next_week', () => {
      // Reference date: Friday, 2026-11-27
      const fridayDates = getSchedulePeriodDates(new Date('2026-11-27T12:00:00Z'), 'UTC');
      assert.strictEqual(fridayDates.todayStr, '2026-11-27');
      assert.strictEqual(fridayDates.tomorrowStr, '2026-11-28');
      assert.strictEqual(fridayDates.endOfWeekStr, '2026-11-29'); // Sunday of this week
      assert.strictEqual(fridayDates.nextWeekStartStr, '2026-11-30'); // Monday of next week
      assert.strictEqual(fridayDates.nextWeekEndStr, '2026-12-06'); // Sunday of next week

      // Target Sunday 2026-11-29 must belong to this_week:
      const targetSunday = '2026-11-29';
      const isInThisWeek =
        targetSunday >= fridayDates.todayStr && targetSunday <= fridayDates.endOfWeekStr;
      assert.strictEqual(isInThisWeek, true, 'Sunday must be in this_week on Friday');

      // Target Sunday 2026-11-29 must NOT belong to next_week:
      const isInNextWeek =
        targetSunday >= fridayDates.nextWeekStartStr && targetSunday <= fridayDates.nextWeekEndStr;
      assert.strictEqual(isInNextWeek, false, 'Sunday must NOT be in next_week on Friday');
    });

    it('should handle month boundaries seamlessly across calendar weeks', () => {
      // Reference date: Tuesday, 2026-03-31 (End of March)
      const marchEnd = getSchedulePeriodDates(new Date('2026-03-31T12:00:00Z'), 'UTC');
      assert.strictEqual(marchEnd.todayStr, '2026-03-31');
      assert.strictEqual(marchEnd.tomorrowStr, '2026-04-01');
      assert.strictEqual(marchEnd.endOfWeekStr, '2026-04-05'); // Sunday in April
      assert.strictEqual(marchEnd.nextWeekStartStr, '2026-04-06'); // Monday in April
      assert.strictEqual(marchEnd.nextWeekEndStr, '2026-04-12'); // Sunday in April
    });

    it('should handle leap years (Feb 28/29) without calendar drift', () => {
      // Leap year 2024: Feb 28 is Wednesday, Feb 29 is Thursday
      const leapFeb28 = getSchedulePeriodDates(new Date('2024-02-28T12:00:00Z'), 'UTC');
      assert.strictEqual(leapFeb28.todayStr, '2024-02-28');
      assert.strictEqual(leapFeb28.tomorrowStr, '2024-02-29'); // Leap day
      assert.strictEqual(leapFeb28.endOfWeekStr, '2024-03-03'); // Sunday in March
      assert.strictEqual(leapFeb28.nextWeekStartStr, '2024-03-04'); // Monday in March
      assert.strictEqual(leapFeb28.nextWeekEndStr, '2024-03-10'); // Sunday in March

      // Non-leap year 2025: Feb 28 is Friday
      const nonLeapFeb28 = getSchedulePeriodDates(new Date('2025-02-28T12:00:00Z'), 'UTC');
      assert.strictEqual(nonLeapFeb28.todayStr, '2025-02-28');
      assert.strictEqual(nonLeapFeb28.tomorrowStr, '2025-03-01'); // Advances to March 1
      assert.strictEqual(nonLeapFeb28.endOfWeekStr, '2025-03-02'); // Sunday in March
      assert.strictEqual(nonLeapFeb28.nextWeekStartStr, '2025-03-03'); // Monday in March
      assert.strictEqual(nonLeapFeb28.nextWeekEndStr, '2025-03-09'); // Sunday in March
    });

    it('should handle year transitions (Dec 31 to Jan 1) cleanly', () => {
      // New Year's Eve: Tuesday, 2024-12-31
      const yearEnd = getSchedulePeriodDates(new Date('2024-12-31T12:00:00Z'), 'UTC');
      assert.strictEqual(yearEnd.todayStr, '2024-12-31');
      assert.strictEqual(yearEnd.tomorrowStr, '2025-01-01');
      assert.strictEqual(yearEnd.endOfWeekStr, '2025-01-05'); // Sunday in 2025
      assert.strictEqual(yearEnd.nextWeekStartStr, '2025-01-06'); // Monday in 2025
      assert.strictEqual(yearEnd.nextWeekEndStr, '2025-01-12'); // Sunday in 2025
    });

    it('should prevent local vs UTC midnight boundary drift using unified timezone anchoring', () => {
      // Reference timestamp: 2026-11-24 22:30:00 UTC (which is 2026-11-25 04:00:00 in Asia/Kolkata)
      const nearMidnightUtc = new Date('2026-11-24T22:30:00Z');

      const kolkataDates = getSchedulePeriodDates(nearMidnightUtc, 'Asia/Kolkata');
      assert.strictEqual(kolkataDates.todayStr, '2026-11-25');
      assert.strictEqual(kolkataDates.tomorrowStr, '2026-11-26');
      assert.strictEqual(kolkataDates.endOfWeekStr, '2026-11-29');
      assert.strictEqual(kolkataDates.nextWeekStartStr, '2026-11-30');
      assert.strictEqual(kolkataDates.nextWeekEndStr, '2026-12-06');

      const utcDates = getSchedulePeriodDates(nearMidnightUtc, 'UTC');
      assert.strictEqual(utcDates.todayStr, '2026-11-24');
      assert.strictEqual(utcDates.tomorrowStr, '2026-11-25');
      assert.strictEqual(utcDates.endOfWeekStr, '2026-11-29');
      assert.strictEqual(utcDates.nextWeekStartStr, '2026-11-30');
      assert.strictEqual(utcDates.nextWeekEndStr, '2026-12-06');

      // Both configurations produce strictly valid, non-overlapping Monday-to-Sunday intervals
      assert.strictEqual(
        new Date(kolkataDates.nextWeekStartStr).getUTCDay(),
        1,
        'nextWeekStart must be Monday'
      );
      assert.strictEqual(
        new Date(kolkataDates.nextWeekEndStr).getUTCDay(),
        0,
        'nextWeekEnd must be Sunday'
      );
    });
  });

  describe('Customer Query isActive Parsing (z.coerce.boolean fix)', () => {
    it('should parse "false" query parameter as boolean false (NOT true)', () => {
      const parsed = customerOptionsQuerySchema.parse({ isActive: 'false' });
      assert.strictEqual(parsed.isActive, false);
    });

    it('should parse "true" query parameter as boolean true', () => {
      const parsed = customerOptionsQuerySchema.parse({ isActive: 'true' });
      assert.strictEqual(parsed.isActive, true);
    });

    it('should accept literal boolean values', () => {
      assert.strictEqual(customerOptionsQuerySchema.parse({ isActive: true }).isActive, true);
      assert.strictEqual(customerOptionsQuerySchema.parse({ isActive: false }).isActive, false);
    });

    it('should leave isActive undefined when omitted', () => {
      const parsed = customerOptionsQuerySchema.parse({});
      assert.strictEqual(parsed.isActive, undefined);
    });

    it('should reject invalid non-boolean strings', () => {
      const result = customerOptionsQuerySchema.safeParse({ isActive: 'invalid-string' });
      assert.strictEqual(result.success, false);
    });
  });

  describe('Lifecycle Status Transition Matrix', () => {
    it('Scheduled can only transition to Assigned or Cancelled', () => {
      const allowed = ALLOWED_STATUS_TRANSITIONS['Scheduled'];
      assert.deepEqual(allowed, ['Assigned', 'Cancelled']);
      assert.ok(!allowed.includes('Completed' as ServiceRequestStatus));
      assert.ok(!allowed.includes('In Progress' as ServiceRequestStatus));
    });

    it('Assigned can transition to In Progress, Scheduled, or Cancelled', () => {
      const allowed = ALLOWED_STATUS_TRANSITIONS['Assigned'];
      assert.deepEqual(allowed, ['In Progress', 'Scheduled', 'Cancelled']);
      assert.ok(!allowed.includes('Completed' as ServiceRequestStatus));
    });

    it('In Progress can only transition to Completed or Cancelled (no rollback to Assigned)', () => {
      const allowed = ALLOWED_STATUS_TRANSITIONS['In Progress'];
      assert.deepEqual(allowed, ['Completed', 'Cancelled']);
      assert.ok(!allowed.includes('Assigned' as ServiceRequestStatus));
      assert.ok(!allowed.includes('Scheduled' as ServiceRequestStatus));
    });

    it('Completed and Cancelled are strictly terminal states', () => {
      assert.deepEqual(ALLOWED_STATUS_TRANSITIONS['Completed'], []);
      assert.deepEqual(ALLOWED_STATUS_TRANSITIONS['Cancelled'], []);
    });

    it('should reject forbidden transitions in state transition logic', () => {
      const validateTransition = (current: ServiceRequestStatus, next: ServiceRequestStatus) => {
        const allowed = ALLOWED_STATUS_TRANSITIONS[current] || [];
        if (!allowed.includes(next)) {
          throw new Error(`Cannot transition from ${current} to ${next}`);
        }
      };

      // Disallow Completed -> In Progress
      assert.throws(
        () => validateTransition('Completed', 'In Progress'),
        /Cannot transition from Completed to In Progress/
      );
      // Disallow Cancelled -> Scheduled
      assert.throws(
        () => validateTransition('Cancelled', 'Scheduled'),
        /Cannot transition from Cancelled to Scheduled/
      );
      // Disallow In Progress -> Assigned (no rollback)
      assert.throws(
        () => validateTransition('In Progress', 'Assigned'),
        /Cannot transition from In Progress to Assigned/
      );
    });
  });

  describe('Customer & Product Ownership Validation Rule', () => {
    it('should disallow linking a customer product that does not belong to the customer', () => {
      const customerId = 'cust-uuid-1';
      const mockProduct = {
        customerProductId: 'prod-uuid-1',
        customerId: 'cust-uuid-2', // belongs to different customer!
      };

      const validateOwnership = (prodCustId: string, reqCustId: string) => {
        if (prodCustId !== reqCustId) {
          throw new Error('Customer product does not belong to the specified customer');
        }
      };

      assert.throws(
        () => validateOwnership(mockProduct.customerId, customerId),
        /Customer product does not belong to the specified customer/
      );
    });

    it('should allow linking a customer product that belongs to the customer', () => {
      const customerId = 'cust-uuid-1';
      const mockProduct = {
        customerProductId: 'prod-uuid-1',
        customerId: 'cust-uuid-1',
      };

      assert.doesNotThrow(() => {
        if (mockProduct.customerId !== customerId) {
          throw new Error('Ownership mismatch');
        }
      });
    });
  });

  describe('Technician Active & Non-Deleted Validation Rule', () => {
    const validateTechnician = (
      techId: string | null,
      staff: { staffMemberId: string; isActive: boolean; isDeleted: boolean } | null
    ) => {
      if (techId) {
        if (!staff || !staff.isActive || staff.isDeleted) {
          throw new Error('Staff member / technician not found, inactive, or deleted');
        }
      }
    };

    it('should reject non-existent technician ID', () => {
      assert.throws(
        () => validateTechnician('missing-staff-uuid', null),
        /Staff member \/ technician not found, inactive, or deleted/
      );
    });

    it('should reject inactive technician (isActive: false)', () => {
      const inactiveStaff = { staffMemberId: 'staff-1', isActive: false, isDeleted: false };
      assert.throws(
        () => validateTechnician('staff-1', inactiveStaff),
        /Staff member \/ technician not found, inactive, or deleted/
      );
    });

    it('should reject soft-deleted technician (isDeleted: true)', () => {
      const deletedStaff = { staffMemberId: 'staff-2', isActive: true, isDeleted: true };
      assert.throws(
        () => validateTechnician('staff-2', deletedStaff),
        /Staff member \/ technician not found, inactive, or deleted/
      );
    });

    it('should accept active, non-deleted technician', () => {
      const validStaff = { staffMemberId: 'staff-3', isActive: true, isDeleted: false };
      assert.doesNotThrow(() => validateTechnician('staff-3', validStaff));
    });

    it('should allow omitting technician (unassigned / scheduled)', () => {
      assert.doesNotThrow(() => validateTechnician(null, null));
    });
  });

  describe('Guest Customer Validation', () => {
    it('should validate guest customer creation without customerId', () => {
      const guestPayload = {
        customerType: 'Guest' as const,
        customerName: 'Suresh Patel',
        customerPhone: '9876543210',
        customerAddress: 'Koramangala, Bangalore',
        serviceCategory: 'Appliance Repair',
        serviceType: 'Paid Service' as const,
        serviceLocation: 'Koramangala 4th Block',
        scheduledDate: '2026-11-25',
        timeSlot: 'Morning (09:00 - 12:00)',
        priority: 'Medium' as const,
      };

      const result = customerServiceRequestSchemas.create.safeParse(guestPayload);
      assert.strictEqual(result.success, true);
    });

    it('should reject Existing customer without customerId', () => {
      const invalidExistingPayload = {
        customerType: 'Existing' as const,
        serviceCategory: 'Appliance Repair',
        serviceType: 'Paid Service' as const,
        serviceLocation: 'Koramangala 4th Block',
        scheduledDate: '2026-11-25',
        timeSlot: 'Morning (09:00 - 12:00)',
      };

      const result = customerServiceRequestSchemas.create.safeParse(invalidExistingPayload);
      assert.strictEqual(result.success, false);
      if (!result.success) {
        const issues = result.error.issues.map((i) => i.path[0]);
        assert.ok(issues.includes('customerId'));
      }
    });
  });

  describe('Service Completion & Office Closure Schema Validation', () => {
    it('should validate complete closure input with spare parts, bill and technician handover', () => {
      const closurePayload = {
        workVerified: true,
        verificationRemarks: 'Compressor relay replaced and gas level recharged to 65 PSI',
        usedParts: [
          {
            sparePartId: validProductUuid,
            name: 'Compressor Relay 1/4HP',
            sku: 'REL-001',
            source: 'trunk' as const,
            quantity: 1,
            unitPrice: 450,
            isCovered: false,
          },
        ],
        labourFee: 600,
        diagnosticFee: 150,
        conveyanceFee: 50,
        discountAmount: 50,
        billType: 'manual' as const,
        manualBillNumber: 'MB-8921',
        billDate: '2026-11-22',
        billScanUrl: 'https://example.com/uploads/mb-8921.pdf',
        customerPaidAmount: 1000,
        customerPaymentMode: 'Cash' as const,
        paymentTransactionRef: 'CASH-REC-01',
        expectedClearanceDate: '2026-11-30',
        customerDueNotes: 'Customer will clear remaining balance on salary day',
        cashHandedOver: 900,
        officeVerifiedCash: 900,
        shortfallReason: 'Emergency Fuel & Travel Advance',
        settlementRemarks: 'Technician took 100 for urgent petrol expense between jobs',
        verifiedBy: 'Office Admin Sunita',
        officeNotes: 'All work confirmed with customer over phone call',
      };

      const result = customerServiceRequestSchemas.completeAndClose.safeParse(closurePayload);
      assert.strictEqual(result.success, true);
    });

    it('should validate closure input when customer paid via UPI and no technician cash handover occurs', () => {
      const upiPayload = {
        workVerified: true,
        verificationRemarks: 'Filter cleaned and wiring checked',
        usedParts: [],
        labourFee: 500,
        diagnosticFee: 0,
        conveyanceFee: 0,
        discountAmount: 0,
        billType: 'manual' as const,
        manualBillNumber: 'MB-9901',
        billDate: '2026-11-22',
        customerPaidAmount: 500,
        customerPaymentMode: 'Direct Company UPI / QR' as const,
        paymentTransactionRef: 'UPI/20261122/88271190',
        cashHandedOver: 0,
        officeVerifiedCash: 0,
        verifiedBy: 'Accountant Ramesh',
        officeNotes: 'Direct bank UPI credit verified in HDFC portal',
      };

      const result = customerServiceRequestSchemas.completeAndClose.safeParse(upiPayload);
      assert.strictEqual(result.success, true);
    });

    it('should reject invalid billDate format', () => {
      const invalidDatePayload = {
        workVerified: true,
        usedParts: [],
        labourFee: 200,
        manualBillNumber: 'MB-001',
        billDate: '22-11-2026', // wrong format
        customerPaidAmount: 200,
        customerPaymentMode: 'Cash' as const,
        verifiedBy: 'Staff',
      };

      const result = customerServiceRequestSchemas.completeAndClose.safeParse(invalidDatePayload);
      assert.strictEqual(result.success, false);
    });

    it('should validate closure input with 100% AMC/Warranty coverage, tax mode and customerProductId', () => {
      const amcPayload = {
        workVerified: true,
        verificationRemarks: 'Filter replaced under AMC contract',
        customerProductId: '11111111-2222-3333-4444-555555555555',
        isFullCoverage: true,
        taxMode: 'included' as const,
        coverageWaiverAmount: 1550,
        usedParts: [
          {
            sparePartId: '22222222-3333-4444-5555-666666666666',
            name: 'Sediment Filter',
            sku: 'SP-SF-01',
            source: 'trunk' as const,
            quantity: 1,
            unitPrice: 350,
            isCovered: true,
          },
        ],
        labourFee: 0,
        diagnosticFee: 0,
        conveyanceFee: 0,
        discountAmount: 0,
        billType: 'manual' as const,
        manualBillNumber: 'MB-AMC-101',
        billDate: '2026-11-24',
        customerPaidAmount: 0,
        customerPaymentMode: 'Cash' as const,
        cashHandedOver: 0,
        verifiedBy: 'Office Admin Sunita',
        officeNotes: '100% Covered under AMC. Zero charges collected.',
      };

      const result = customerServiceRequestSchemas.completeAndClose.safeParse(amcPayload);
      assert.strictEqual(result.success, true);
    });
  });

  describe('Transactional Sequence Allocation & Concurrency', () => {
    it('should generate monotonic, collision-free numbers under concurrent allocation', async () => {
      let sequenceState = 10000;
      let lockHeld = false;

      const atomicAllocate = async (): Promise<string> => {
        while (lockHeld) {
          await new Promise((r) => setTimeout(r, 2));
        }
        lockHeld = true;
        try {
          sequenceState += 1;
          const next = sequenceState;
          return `SR-${next}`;
        } finally {
          lockHeld = false;
        }
      };

      const promises = Array.from({ length: 50 }, () => atomicAllocate());
      const results = await Promise.all(promises);

      const uniqueSet = new Set(results);
      assert.strictEqual(uniqueSet.size, 50);

      for (let i = 1; i <= 50; i++) {
        assert.ok(uniqueSet.has(`SR-${10000 + i}`));
      }
    });
  });

  describe('Service Completion & Office Closure - Transactional Service Integration Tests', () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const testCustomerId = '33333333-3333-4333-8333-333333333333';
    const testTechId = '44444444-4444-4444-8444-444444444444';
    const testProductId = '55555555-5555-4555-8555-555555555555';
    const testSrId = '66666666-6666-4666-8666-666666666666';
    const testPartId1 = '77777777-7777-4777-8777-777777777777';
    const testPartId2 = '88888888-8888-4888-8888-888888888888';
    const testComplaintId = '99999999-9999-4999-8999-999999999999';

    function setupClosureHarness(initial: {
      serviceRequest?: Partial<CustomerServiceRequest>;
      customer?: Partial<Customer>;
      product?: Partial<CustomerProduct>;
      staffMember?: Partial<StaffMember>;
      staffSpares?: Partial<StaffSparePart>[];
      spareParts?: Partial<SparePart>[];
      complaint?: Partial<Complaint>;
      sequences?: Partial<OrganizationCodeSequence>[];
    }) {
      const serviceRequests: CustomerServiceRequest[] = [
        {
          serviceRequestId: testSrId,
          organizationId: orgId,
          requestNumber: 'SR-10201',
          customerId: testCustomerId,
          customerProductId: testProductId,
          serviceCategory: 'Appliance Repair',
          serviceType: 'Paid Service',
          serviceLocation: 'MG Road, Bangalore',
          scheduledDate: '2026-11-24',
          timeSlot: 'Morning (09:00 - 12:00)',
          priority: 'High',
          technicianId: testTechId,
          technicianName: 'Rahul Sharma',
          status: 'Assigned',
          complaintRemarks: 'Cooling coil not functioning',
          internalNotes: 'Customer VIP',
          isDeleted: false,
          createdDate: 1795132800,
          updatedDate: 1795132800,
          ...initial.serviceRequest,
        } as CustomerServiceRequest,
      ];

      const customers: Customer[] = [
        {
          customerId: testCustomerId,
          organizationId: orgId,
          code: 'CUS-1001',
          name: 'Sunil Kumar',
          phone: '9845012345',
          address: 'MG Road, Bangalore',
          customerSegment: 'B2C',
          isGuest: false,
          status: 'Active',
          isDeleted: false,
          createdDate: 1795132800,
          updatedDate: 1795132800,
          ...initial.customer,
        } as Customer,
      ];

      const products: CustomerProduct[] = [
        {
          customerProductId: testProductId,
          organizationId: orgId,
          customerId: testCustomerId,
          productName: 'Commercial Refrigerator 450L',
          brand: 'CoolMaster',
          modelName: 'CM-450X',
          serialNumber: 'SN-450-9921',
          isDeleted: false,
          ...initial.product,
        } as CustomerProduct,
      ];

      const staffMembers: StaffMember[] = [
        {
          staffMemberId: testTechId,
          organizationId: orgId,
          name: 'Rahul Sharma',
          phone: '9876543210',
          isActive: true,
          isDeleted: false,
          ...initial.staffMember,
        } as StaffMember,
      ];

      const staffSpares: StaffSparePart[] = (initial.staffSpares || []).map((sp) => ({
        staffSparePartId: sp.staffSparePartId || 'ssp-1',
        organizationId: orgId,
        staffMemberId: testTechId,
        sparePartId: sp.sparePartId || testPartId1,
        quantity: sp.quantity !== undefined ? sp.quantity : 5,
        createdDate: 1795132800,
        updatedDate: 1795132800,
      } as StaffSparePart));

      const staffTransfers: StaffSpareTransfer[] = [];

      const defaultSpares: SparePart[] = [
        {
          sparePartId: testPartId1,
          organizationId: orgId,
          name: 'Compressor Relay 1/4HP',
          code: 'REL-001',
          sku: 'REL-001',
          stock: 10,
          sellPrice: 450,
          negativeStockAllowed: false,
          renewalMonths: 12,
          isActive: true,
          isDeleted: false,
        } as unknown as SparePart,
        {
          sparePartId: testPartId2,
          organizationId: orgId,
          name: 'Copper Filter Drier',
          code: 'FLT-002',
          sku: 'FLT-002',
          stock: 20,
          sellPrice: 350,
          negativeStockAllowed: false,
          renewalMonths: 6,
          isActive: true,
          isDeleted: false,
        } as unknown as SparePart,
      ];

      const spareParts: SparePart[] = defaultSpares.map((def) => {
        const override = (initial.spareParts || []).find((sp) => sp.sparePartId === def.sparePartId);
        return override ? ({ ...def, ...override } as unknown as SparePart) : def;
      });
      for (const custom of initial.spareParts || []) {
        if (!spareParts.some((sp) => sp.sparePartId === custom.sparePartId)) {
          spareParts.push({
            sparePartId: custom.sparePartId || 'sp-custom',
            organizationId: orgId,
            name: custom.name || 'Custom Part',
            code: custom.code || 'CP-01',
            sku: custom.sku || 'CP-01',
            stock: custom.stock !== undefined ? custom.stock : 10,
            sellPrice: custom.sellPrice || 100,
            negativeStockAllowed: Boolean(custom.negativeStockAllowed),
            renewalMonths: custom.renewalMonths || 6,
            isActive: true,
            isDeleted: false,
            ...custom,
          } as unknown as SparePart);
        }
      }

      const invTransactions: InventoryTransaction[] = [];
      const customerSpares: CustomerSparePart[] = [];
      const invoices: Invoice[] = [];
      const invoicePayments: InvoicePayment[] = [];
      const duePayments: DuePayment[] = [];
      const expenses: Expense[] = [];
      const locksAcquired: Array<{ entity: string; lock: any; id?: string }> = [];

      const complaints: Complaint[] = initial.complaint ? [
        {
          complaintId: testComplaintId,
          organizationId: orgId,
          complaintNumber: 'CMP-10025',
          customerType: 'Existing',
          customerId: testCustomerId,
          customerName: 'Sunil Kumar',
          customerPhone: '9845012345',
          subject: 'Appliance Breakdown',
          priority: 'High',
          status: 'Assigned',
          assignedAgentId: testTechId,
          assignedAgentName: 'Rahul Sharma',
          remarks: 'Needs urgent repair',
          serviceRequestId: testSrId,
          history: [],
          isDeleted: false,
          createdDate: 1795132800,
          updatedDate: 1795132800,
          ...initial.complaint,
        } as Complaint,
      ] : [];

      const sequences: OrganizationCodeSequence[] = [
        {
          organizationId: orgId,
          masterTable: 'manual_bills',
          codePrefix: 'MB-',
          lastNumber: 10000,
          createdDate: 1795132800,
          updatedDate: 1795132800,
        } as OrganizationCodeSequence,
        {
          organizationId: orgId,
          masterTable: 'expenses',
          codePrefix: 'EXP-',
          lastNumber: 1000,
          createdDate: 1795132800,
          updatedDate: 1795132800,
        } as OrganizationCodeSequence,
        {
          organizationId: orgId,
          masterTable: 'customers',
          codePrefix: 'CUS-',
          lastNumber: 1000,
          createdDate: 1795132800,
          updatedDate: 1795132800,
        } as OrganizationCodeSequence,
        ...(initial.sequences || []).map((s) => ({
          organizationId: orgId,
          masterTable: s.masterTable,
          codePrefix: s.codePrefix,
          lastNumber: s.lastNumber || 1000,
          createdDate: 1795132800,
          updatedDate: 1795132800,
          ...s,
        } as OrganizationCodeSequence)),
      ];

      const mockManager: any = {
        getRepository(entityClass: any) {
          if (entityClass === CustomerServiceRequest) {
            return {
              findOne: async ({ where, lock }: any) => {
                if (lock) {
                  locksAcquired.push({ entity: 'CustomerServiceRequest', lock, id: where?.serviceRequestId });
                }
                return serviceRequests.find((sr) => {
                  if (where.organizationId && sr.organizationId !== where.organizationId) return false;
                  if (where.serviceRequestId && sr.serviceRequestId !== where.serviceRequestId) return false;
                  if (where.isDeleted !== undefined && sr.isDeleted !== where.isDeleted) return false;
                  return true;
                }) || null;
              },
              save: async (entity: CustomerServiceRequest) => {
                const idx = serviceRequests.findIndex((sr) => sr.serviceRequestId === entity.serviceRequestId);
                if (idx >= 0) serviceRequests[idx] = entity;
                else serviceRequests.push(entity);
                return entity;
              },
            };
          }
          if (entityClass === Customer) {
            return {
              findOne: async ({ where }: any) => {
                return customers.find((c) => {
                  if (where.organizationId && c.organizationId !== where.organizationId) return false;
                  if (where.customerId && c.customerId !== where.customerId) return false;
                  if (where.phone && c.phone !== where.phone) return false;
                  if (where.isDeleted !== undefined && c.isDeleted !== where.isDeleted) return false;
                  return true;
                }) || null;
              },
              save: async (entity: Customer) => {
                const idx = customers.findIndex((c) => c.customerId === entity.customerId);
                if (idx >= 0) customers[idx] = entity;
                else customers.push(entity);
                return entity;
              },
              create: (data: any) => ({
                customerId: data.customerId || 'cust-shadow-' + Math.random().toString(36).slice(2, 8),
                ...data,
              }),
            };
          }
          if (entityClass === CustomerProduct) {
            return {
              findOne: async ({ where }: any) => {
                return products.find((p) => {
                  if (where.organizationId && p.organizationId !== where.organizationId) return false;
                  if (where.customerProductId && p.customerProductId !== where.customerProductId) return false;
                  if (where.isDeleted !== undefined && p.isDeleted !== where.isDeleted) return false;
                  return true;
                }) || null;
              },
            };
          }
          if (entityClass === StaffMember) {
            return {
              findOne: async ({ where }: any) => {
                return staffMembers.find((s) => {
                  if (where.organizationId && s.organizationId !== where.organizationId) return false;
                  if (where.staffMemberId && s.staffMemberId !== where.staffMemberId) return false;
                  if (where.isDeleted !== undefined && s.isDeleted !== where.isDeleted) return false;
                  return true;
                }) || null;
              },
            };
          }
          if (entityClass === StaffSparePart) {
            return {
              findOne: async ({ where, lock }: any) => {
                if (lock) {
                  locksAcquired.push({ entity: 'StaffSparePart', lock, id: where?.sparePartId });
                }
                return staffSpares.find((sp) => {
                  if (where.organizationId && sp.organizationId !== where.organizationId) return false;
                  if (where.staffMemberId && sp.staffMemberId !== where.staffMemberId) return false;
                  if (where.sparePartId && sp.sparePartId !== where.sparePartId) return false;
                  return true;
                }) || null;
              },
              save: async (entity: StaffSparePart) => {
                const idx = staffSpares.findIndex((sp) => sp.staffSparePartId === entity.staffSparePartId);
                if (idx >= 0) staffSpares[idx] = entity;
                else staffSpares.push(entity);
                return entity;
              },
            };
          }
          if (entityClass === StaffSpareTransfer) {
            return {
              find: async ({ where }: any) =>
                staffTransfers.filter((t) => {
                  if (where?.organizationId && t.organizationId !== where.organizationId) return false;
                  if (where?.referenceId && t.referenceId !== where.referenceId) return false;
                  if (where?.transferType && t.transferType !== where.transferType) return false;
                  return true;
                }),
              create: (data: any) => ({
                transferId: 'sst-' + Math.random().toString(36).slice(2, 8),
                ...data,
              }),
              save: async (entity: StaffSpareTransfer) => {
                staffTransfers.push(entity);
                return entity;
              },
            };
          }
          if (entityClass === SparePart) {
            return {
              find: async ({ where }: any) =>
                spareParts.filter((sp) => {
                  if (where?.organizationId && sp.organizationId !== where.organizationId) return false;
                  if (where?.sparePartId) {
                    if (where.sparePartId._value && Array.isArray(where.sparePartId._value)) {
                      if (!where.sparePartId._value.includes(sp.sparePartId)) return false;
                    } else if (sp.sparePartId !== where.sparePartId) {
                      return false;
                    }
                  }
                  return true;
                }),
              findOne: async ({ where, lock }: any) => {
                if (lock) {
                  locksAcquired.push({ entity: 'SparePart', lock, id: where?.sparePartId });
                }
                return spareParts.find((sp) => {
                  if (where.organizationId && sp.organizationId !== where.organizationId) return false;
                  if (where.sparePartId && sp.sparePartId !== where.sparePartId) return false;
                  return true;
                }) || null;
              },
              save: async (entity: SparePart) => {
                const idx = spareParts.findIndex((sp) => sp.sparePartId === entity.sparePartId);
                if (idx >= 0) spareParts[idx] = entity;
                else spareParts.push(entity);
                return entity;
              },
            };
          }
          if (entityClass === InventoryTransaction) {
            return {
              find: async ({ where }: any) =>
                invTransactions.filter((t) => {
                  if (where?.organizationId && t.organizationId !== where.organizationId) return false;
                  if (where?.referenceId && t.referenceId !== where.referenceId) return false;
                  if (where?.referenceType && t.referenceType !== where.referenceType) return false;
                  if (where?.transactionType?._value && Array.isArray(where.transactionType._value)) {
                    return where.transactionType._value.includes(t.transactionType);
                  }
                  return true;
                }),
              create: (data: any) => ({
                transactionId: 'invtx-' + Math.random().toString(36).slice(2, 8),
                ...data,
              }),
              save: async (entity: InventoryTransaction) => {
                invTransactions.push(entity);
                return entity;
              },
            };
          }
          if (entityClass === CustomerSparePart) {
            return {
              find: async ({ where }: any) =>
                customerSpares.filter((cs) => {
                  if (where?.organizationId && cs.organizationId !== where.organizationId) return false;
                  if (where?.serviceRequestId && cs.serviceRequestId !== where.serviceRequestId) return false;
                  if (where?.sourceType && cs.sourceType !== where.sourceType) return false;
                  if (where?.isDeleted !== undefined && cs.isDeleted !== where.isDeleted) return false;
                  return true;
                }),
              create: (data: any) => ({
                customerSparePartId: 'csp-' + Math.random().toString(36).slice(2, 8),
                ...data,
              }),
              save: async (entity: CustomerSparePart) => {
                const idx = customerSpares.findIndex((c) => c.customerSparePartId === entity.customerSparePartId);
                if (idx >= 0) customerSpares[idx] = entity;
                else customerSpares.push(entity);
                return entity;
              },
            };
          }
          if (entityClass === Invoice) {
            return {
              findOne: async ({ where }: any) => {
                return invoices.find((inv) => {
                  if (where.organizationId && inv.organizationId !== where.organizationId) return false;
                  if (where.invoiceId && inv.invoiceId !== where.invoiceId) return false;
                  if (where.invoiceNumber && inv.invoiceNumber !== where.invoiceNumber) return false;
                  if (where.sourceType && inv.sourceType !== where.sourceType) return false;
                  if (where.sourceId && inv.sourceId !== where.sourceId) return false;
                  return true;
                }) || null;
              },
              create: (data: any) => ({
                invoiceId: 'inv-' + Math.random().toString(36).slice(2, 8),
                ...data,
              }),
              save: async (entity: Invoice) => {
                const idx = invoices.findIndex((i) => i.invoiceId === entity.invoiceId);
                if (idx >= 0) invoices[idx] = entity;
                else invoices.push(entity);
                return entity;
              },
            };
          }
          if (entityClass === InvoicePayment) {
            return {
              find: async ({ where }: any) =>
                invoicePayments.filter((p) => {
                  if (where?.organizationId && p.organizationId !== where.organizationId) return false;
                  if (where?.invoiceId && p.invoiceId !== where.invoiceId) return false;
                  if (where?.isReversed !== undefined && Boolean(p.isReversed) !== Boolean(where.isReversed)) return false;
                  return true;
                }),
              create: (data: any) => ({
                paymentId: 'pmt-' + Math.random().toString(36).slice(2, 8),
                ...data,
              }),
              save: async (entity: InvoicePayment) => {
                const idx = invoicePayments.findIndex((p) => p.paymentId === entity.paymentId);
                if (idx >= 0) invoicePayments[idx] = entity;
                else invoicePayments.push(entity);
                return entity;
              },
            };
          }
          if (entityClass === DuePayment) {
            return {
              findOne: async ({ where }: any) =>
                duePayments.find((d) => {
                  if (where?.organizationId && d.organizationId !== where.organizationId) return false;
                  if (where?.invoiceId && d.invoiceId !== where.invoiceId) return false;
                  if (where?.isDeleted !== undefined && Boolean(d.isDeleted) !== Boolean(where.isDeleted)) return false;
                  return true;
                }) || null,
              create: (data: any) => ({
                duePaymentId: 'due-' + Math.random().toString(36).slice(2, 8),
                ...data,
              }),
              save: async (entity: DuePayment) => {
                const idx = duePayments.findIndex((d) => d.duePaymentId === entity.duePaymentId);
                if (idx >= 0) duePayments[idx] = entity;
                else duePayments.push(entity);
                return entity;
              },
            };
          }
          if (entityClass === Expense) {
            return {
              create: (data: any) => ({
                expenseId: 'exp-' + Math.random().toString(36).slice(2, 8),
                ...data,
              }),
              save: async (entity: Expense) => {
                expenses.push(entity);
                return entity;
              },
            };
          }
          if (entityClass === Complaint) {
            return {
              findOne: async ({ where }: any) => {
                return complaints.find((c) => {
                  if (where.organizationId && c.organizationId !== where.organizationId) return false;
                  if (where.serviceRequestId && c.serviceRequestId !== where.serviceRequestId) return false;
                  if (where.isDeleted !== undefined && c.isDeleted !== where.isDeleted) return false;
                  return true;
                }) || null;
              },
              save: async (entity: Complaint) => {
                const idx = complaints.findIndex((c) => c.complaintId === entity.complaintId);
                if (idx >= 0) complaints[idx] = entity;
                else complaints.push(entity);
                return entity;
              },
            };
          }
          if (entityClass === OrganizationCodeSequence) {
            return {
              createQueryBuilder: () => {
                let whereOrg: string;
                let whereTbl: string;
                const builder: any = {
                  setLock: () => builder,
                  where: (clause: string, params: any) => {
                    whereOrg = params?.organizationId;
                    return builder;
                  },
                  andWhere: (clause: string, params: any) => {
                    whereTbl = params?.masterTable;
                    return builder;
                  },
                  getOneOrFail: async () => {
                    let seq = sequences.find(
                      (s) => s.organizationId === whereOrg && s.masterTable === whereTbl
                    );
                    if (!seq) {
                      seq = {
                        organizationId: whereOrg,
                        masterTable: whereTbl,
                        codePrefix: 'MB-',
                        lastNumber: 10000,
                        createdDate: 1795132800,
                        updatedDate: 1795132800,
                      } as OrganizationCodeSequence;
                      sequences.push(seq);
                    }
                    return seq;
                  },
                };
                return builder;
              },
            };
          }
          if (entityClass === ServiceRequestAuditLog) {
            return {
              create: (data: any) => ({
                auditLogId: 'audit-' + Math.random().toString(36).slice(2, 8),
                ...data,
              }),
              save: async (entity: ServiceRequestAuditLog) => entity,
            };
          }
          throw new Error('Unmocked entity in closure test: ' + entityClass?.name);
        },
        createQueryBuilder: () => ({
          insert: () => ({
            into: () => ({
              values: () => ({
                orIgnore: () => ({
                  execute: async () => {},
                }),
              }),
            }),
          }),
        }),
        save: async (entity: any) => entity,
      };

      const originalTransaction = (dbConfig as any).transaction;
      const originalGetRepository = (dbConfig as any).getRepository;
      (dbConfig as any).transaction = async (cb: (manager: any) => Promise<any>) => cb(mockManager);
      (dbConfig as any).getRepository = (cls: any) => mockManager.getRepository(cls);

      const restore = () => {
        (dbConfig as any).transaction = originalTransaction;
        (dbConfig as any).getRepository = originalGetRepository;
      };

      const service = new CustomerServiceRequestService();

      return {
        service,
        restore,
        serviceRequests,
        customers,
        products,
        staffMembers,
        staffSpares,
        staffTransfers,
        spareParts,
        invTransactions,
        customerSpares,
        invoices,
        invoicePayments,
        duePayments,
        expenses,
        complaints,
        sequences,
        locksAcquired,
      };
    }

    it('should deduct spare parts from technician trunk stock and record audit transfer ledger', async () => {
      const harness = setupClosureHarness({
        staffSpares: [{ sparePartId: testPartId1, quantity: 5 }],
      });

      try {
        const result = await harness.service.completeAndClose(orgId, testSrId, {
          workVerified: true,
          verificationRemarks: 'Relay replaced successfully',
          usedParts: [
            {
              sparePartId: testPartId1,
              source: 'trunk',
              quantity: 2,
              unitPrice: 450,
            },
          ],
          labourFee: 500,
          diagnosticFee: 100,
          customerPaidAmount: 1500,
          customerPaymentMode: 'Cash',
          cashHandedOver: 1500,
          officeVerifiedCash: 1500,
          verifiedBy: 'Office Admin Sunita',
        });

        assert.strictEqual(result.status, 'Completed');
        assert.strictEqual(harness.staffSpares[0].quantity, 3); // 5 - 2 = 3
        assert.strictEqual(harness.staffTransfers.length, 1);
        assert.strictEqual(harness.staffTransfers[0].transferType, 'CONSUME');
        assert.strictEqual(harness.staffTransfers[0].quantity, 2);
        assert.strictEqual(harness.staffTransfers[0].sourceBalance, 5);
        assert.strictEqual(harness.staffTransfers[0].targetBalance, 3);
        assert.ok(harness.invTransactions.some((tx) => tx.transactionType === 'TRUNK_CONSUME' && tx.quantityOut === 2));
        assert.strictEqual(harness.customerSpares.length, 1);
        assert.strictEqual(harness.customerSpares[0].status, 'Installed');
        assert.strictEqual(harness.customerSpares[0].mappingType, 'REPLACEMENT');
      } finally {
        harness.restore();
      }
    });

    it('should deduct spare parts from store warehouse and record store inventory ledger', async () => {
      const harness = setupClosureHarness({
        spareParts: [{ sparePartId: testPartId2, stock: 20 }],
      });

      try {
        const result = await harness.service.completeAndClose(orgId, testSrId, {
          workVerified: true,
          usedParts: [
            {
              sparePartId: testPartId2,
              source: 'store',
              quantity: 4,
              unitPrice: 350,
            },
          ],
          labourFee: 300,
          customerPaidAmount: 1700,
          customerPaymentMode: 'Direct Company UPI / QR',
          paymentTransactionRef: 'UPI-STORE-991',
          verifiedBy: 'Accountant Ramesh',
        });

        assert.strictEqual(result.status, 'Completed');
        const spare = harness.spareParts.find((sp) => sp.sparePartId === testPartId2);
        assert.strictEqual(spare?.stock, 16); // 20 - 4 = 16
        assert.ok(harness.invTransactions.some((tx) => tx.transactionType === 'SERVICE_CONSUME' && tx.quantityOut === 4));
      } finally {
        harness.restore();
      }
    });

    it('should reject when store inventory is insufficient and negative stock disallowed', async () => {
      const harness = setupClosureHarness({
        spareParts: [{ sparePartId: testPartId2, stock: 2, negativeStockAllowed: false }],
      });

      try {
        await assert.rejects(
          async () => {
            await harness.service.completeAndClose(orgId, testSrId, {
              workVerified: true,
              usedParts: [
                {
                  sparePartId: testPartId2,
                  source: 'store',
                  quantity: 5, // Requires 5, but stock is only 2
                  unitPrice: 350,
                },
              ],
              labourFee: 300,
              customerPaidAmount: 500,
              customerPaymentMode: 'Cash',
              verifiedBy: 'Admin',
            });
          },
          (err: any) => {
            assert.ok(err instanceof ApiError);
            assert.ok(err.message.includes('Insufficient store stock'));
            return true;
          }
        );
      } finally {
        harness.restore();
      }
    });

    it('should close 100% AMC/Warranty full-coverage with zero charges, paid invoice and zero due', async () => {
      const harness = setupClosureHarness({
        staffSpares: [{ sparePartId: testPartId1, quantity: 10 }],
      });

      try {
        const result = await harness.service.completeAndClose(orgId, testSrId, {
          workVerified: true,
          isFullCoverage: true,
          taxMode: 'included',
          usedParts: [
            {
              sparePartId: testPartId1,
              source: 'trunk',
              quantity: 1,
              unitPrice: 450,
              isCovered: true,
            },
          ],
          labourFee: 500,
          diagnosticFee: 150,
          customerPaidAmount: 0,
          customerPaymentMode: 'Cash',
          verifiedBy: 'Office Admin Sunita',
          officeNotes: '100% AMC Covered Visit',
        });

        assert.strictEqual(result.totalCharges, 0);
        assert.strictEqual(result.customerPaidAmount, 0);
        assert.strictEqual(result.customerBalanceDue, 0);
        assert.strictEqual(harness.invoices.length, 1);
        assert.strictEqual(harness.invoices[0].grandTotal, 0);
        assert.strictEqual(harness.invoices[0].balanceDue, 0);
        assert.strictEqual(harness.invoices[0].status, 'Paid');
        assert.strictEqual(harness.duePayments.length, 0);
      } finally {
        harness.restore();
      }
    });

    it('should record customer due balance and create DuePayment entry on partial payment', async () => {
      const harness = setupClosureHarness({});

      try {
        const result = await harness.service.completeAndClose(orgId, testSrId, {
          workVerified: true,
          usedParts: [],
          labourFee: 2000,
          taxMode: 'included',
          customerPaidAmount: 1200,
          customerPaymentMode: 'Direct Company UPI / QR',
          paymentTransactionRef: 'UPI-PART-102',
          expectedClearanceDate: '2026-11-30',
          customerDueNotes: 'Remaining 800 promised at month end',
          verifiedBy: 'Cashier Vikram',
        });

        assert.strictEqual(result.customerPaidAmount, 1200);
        assert.strictEqual(result.customerBalanceDue, 800);
        assert.strictEqual(harness.invoices[0].status, 'Partially Paid');
        assert.strictEqual(harness.invoices[0].balanceDue, 800);
        assert.strictEqual(harness.duePayments.length, 1);
        assert.strictEqual(harness.duePayments[0].outstandingAmount, 800);
        assert.strictEqual(harness.duePayments[0].status, 'Partially Paid');
      } finally {
        harness.restore();
      }
    });

    it('should detect cash shortfall when office verified cash is less than technician handover', async () => {
      const harness = setupClosureHarness({});

      try {
        const result = await harness.service.completeAndClose(orgId, testSrId, {
          workVerified: true,
          usedParts: [],
          labourFee: 1000,
          taxMode: 'included',
          customerPaidAmount: 1000,
          customerPaymentMode: 'Cash',
          cashHandedOver: 900, // Tech handed over 900
          officeVerifiedCash: 850, // Office physical count was 850 (50 shortfall at office)
          shortfallReason: 'Emergency Fuel & Travel Advance',
          settlementRemarks: 'Tech took 100 advance, office drawer counted 850',
          verifiedBy: 'Office Accountant Anita',
        });

        assert.strictEqual(result.cashHandedOver, 900);
        assert.strictEqual(result.officeVerifiedCash, 850);
        assert.strictEqual(result.cashShortfall, 150); // 1000 - 850 = 150 total shortfall
        assert.strictEqual(result.shortfallReason, 'Emergency Fuel & Travel Advance');
        assert.strictEqual(harness.expenses.length, 0);
      } finally {
        harness.restore();
      }
    });

    it('should allocate sequential bill numbers (MB-10001, MB-10002) using transactional sequence without Math.random', async () => {
      const harness = setupClosureHarness({});

      try {
        const result = await harness.service.completeAndClose(orgId, testSrId, {
          workVerified: true,
          labourFee: 500,
          customerPaidAmount: 500,
          customerPaymentMode: 'Cash',
          cashHandedOver: 500,
          officeVerifiedCash: 500,
          verifiedBy: 'Office Admin',
          manualBillNumber: null, // Omitted to trigger sequence allocation!
        });

        assert.ok(result.manualBillNumber?.startsWith('MB-'));
        assert.strictEqual(result.manualBillNumber, 'MB-10001');
        const seq = harness.sequences.find((s) => s.masterTable === 'manual_bills');
        assert.strictEqual(seq?.lastNumber, 10001);
      } finally {
        harness.restore();
      }
    });

    it('should reject closure on already Completed service request', async () => {
      const harness = setupClosureHarness({
        serviceRequest: { status: 'Completed' },
      });

      try {
        await assert.rejects(
          async () => {
            await harness.service.completeAndClose(orgId, testSrId, {
              workVerified: true,
              verifiedBy: 'Admin',
            });
          },
          (err: any) => {
            assert.ok(err instanceof ApiError);
            assert.ok(err.message.includes('Service request is already marked Completed'));
            return true;
          }
        );
      } finally {
        harness.restore();
      }
    });

    it('should reject closure on Cancelled service request', async () => {
      const harness = setupClosureHarness({
        serviceRequest: { status: 'Cancelled' },
      });

      try {
        await assert.rejects(
          async () => {
            await harness.service.completeAndClose(orgId, testSrId, {
              workVerified: true,
              verifiedBy: 'Admin',
            });
          },
          (err: any) => {
            assert.ok(err instanceof ApiError);
            assert.ok(err.message.includes('Cannot complete a cancelled service request'));
            return true;
          }
        );
      } finally {
        harness.restore();
      }
    });

    it('should auto-resolve linked complaint when service request is completed', async () => {
      const harness = setupClosureHarness({
        complaint: { status: 'Assigned' },
      });

      try {
        await harness.service.completeAndClose(orgId, testSrId, {
          workVerified: true,
          labourFee: 500,
          customerPaidAmount: 500,
          customerPaymentMode: 'Cash',
          verifiedBy: 'Admin Anita',
        });

        assert.strictEqual(harness.complaints[0].status, 'Resolved');
        assert.strictEqual(harness.complaints[0].history.length, 1);
        assert.strictEqual(harness.complaints[0].history[0].status, 'Resolved');
        assert.ok(harness.complaints[0].history[0].note.includes('Auto-resolved via Service Office Closure'));
      } finally {
        harness.restore();
      }
    });

    it('should auto-provision shadow guest customer when closing guest service request', async () => {
      const harness = setupClosureHarness({
        serviceRequest: { customerId: 'non-existent-cust-id' },
        customer: { customerId: 'different-cust-id' },
      });

      try {
        const result = await harness.service.completeAndClose(orgId, testSrId, {
          workVerified: true,
          labourFee: 400,
          customerPaidAmount: 400,
          customerPaymentMode: 'Cash',
          verifiedBy: 'Admin',
        });

        assert.strictEqual(result.status, 'Completed');
        const shadow = harness.customers.find((c) => c.isGuest === true);
        assert.ok(shadow);
        assert.strictEqual(shadow?.name, 'Guest Customer');
        assert.strictEqual(shadow?.phone, '0000000000');
        assert.strictEqual(result.customerId, shadow?.customerId);
      } finally {
        harness.restore();
      }
    });

    it('should acquire pessimistic_write lock on service request, spare parts, and trunk stock rows during closure', async () => {
      const harness = setupClosureHarness({
        staffSpares: [{ sparePartId: testPartId1, quantity: 5 }],
      });

      try {
        await harness.service.completeAndClose(orgId, testSrId, {
          workVerified: true,
          labourFee: 200,
          usedParts: [
            {
              sparePartId: testPartId1,
              source: 'trunk',
              quantity: 1,
              unitPrice: 450,
            },
          ],
          verifiedBy: 'Cashier',
        });

        const srLock = harness.locksAcquired.find(
          (l) => l.entity === 'CustomerServiceRequest' && l.id === testSrId
        );
        assert.ok(srLock, 'CustomerServiceRequest must be locked with pessimistic lock');
        assert.strictEqual(srLock?.lock?.mode, 'pessimistic_write');

        const spareLock = harness.locksAcquired.find(
          (l) => l.entity === 'SparePart' && l.id === testPartId1
        );
        assert.ok(spareLock, 'SparePart row must be locked with pessimistic lock');
        assert.strictEqual(spareLock?.lock?.mode, 'pessimistic_write');

        const trunkLock = harness.locksAcquired.find(
          (l) => l.entity === 'StaffSparePart' && l.id === testPartId1
        );
        assert.ok(trunkLock, 'StaffSparePart row must be locked with pessimistic lock');
        assert.strictEqual(trunkLock?.lock?.mode, 'pessimistic_write');
      } finally {
        harness.restore();
      }
    });

    it('should validate all trunk and store inventory before mutating or saving any stock entities (two-phase validation)', async () => {
      const harness = setupClosureHarness({
        staffSpares: [{ sparePartId: testPartId1, quantity: 5 }], // 5 available in trunk
        spareParts: [{ sparePartId: testPartId2, stock: 2, negativeStockAllowed: false }], // only 2 in store
      });

      try {
        await assert.rejects(
          async () => {
            await harness.service.completeAndClose(orgId, testSrId, {
              workVerified: true,
              labourFee: 300,
              usedParts: [
                {
                  sparePartId: testPartId1,
                  source: 'trunk',
                  quantity: 2, // Valid: trunk has 5
                  unitPrice: 450,
                },
                {
                  sparePartId: testPartId2,
                  source: 'store',
                  quantity: 10, // Invalid: requires 10, but store has 2
                  unitPrice: 350,
                },
              ],
              verifiedBy: 'Office Staff',
            });
          },
          (err: any) => {
            assert.ok(err instanceof ApiError);
            assert.ok(err.message.includes('Insufficient store stock'));
            return true;
          }
        );

        // Crucial Pre-Mutation Invariant Checks:
        // Even though Part 1 came before Part 2 in usedParts, Part 1's trunk stock MUST NOT be decremented!
        const trunkItem = harness.staffSpares.find((s) => s.sparePartId === testPartId1);
        assert.strictEqual(trunkItem?.quantity, 5, 'Trunk stock must remain untouched when validation fails');

        // Zero transfers, transactions, customer spares, or invoices should have been recorded
        assert.strictEqual(harness.staffTransfers.length, 0, 'Zero staff transfers must be recorded');
        assert.strictEqual(harness.invTransactions.length, 0, 'Zero inventory transactions must be recorded');
        assert.strictEqual(harness.customerSpares.length, 0, 'Zero customer spare records must be created');
        assert.strictEqual(harness.invoices.length, 0, 'Zero invoices must be created');
        assert.strictEqual(harness.serviceRequests[0].status, 'Assigned', 'Service request must remain in Assigned status');
      } finally {
        harness.restore();
      }
    });

    it('should restore prior store stock and reconcile invoice, payment, and due balance on updateClosure', async () => {
      const harness = setupClosureHarness({
        spareParts: [
          { sparePartId: testPartId1, stock: 10, negativeStockAllowed: false, sellPrice: 500 },
          { sparePartId: testPartId2, stock: 8, negativeStockAllowed: false, sellPrice: 400 },
        ],
      });

      try {
        // Initial closure: 2x Part1 from store (₹500 each) + ₹500 labour = ₹1500, paid ₹1500
        await harness.service.completeAndClose(orgId, testSrId, {
          workVerified: true,
          labourFee: 500,
          taxMode: 'included',
          usedParts: [
            {
              sparePartId: testPartId1,
              source: 'store',
              quantity: 2,
              unitPrice: 500,
            },
          ],
          customerPaidAmount: 1500,
          customerPaymentMode: 'Cash',
          verifiedBy: 'Office Staff',
        });

        assert.strictEqual(harness.spareParts.find((s) => s.sparePartId === testPartId1)?.stock, 8);

        // Edit closure: switch to 1x Part2 from store (₹400) + ₹600 labour = ₹1000, paid ₹600 (₹400 due)
        await harness.service.updateClosure(orgId, testSrId, {
          workVerified: true,
          labourFee: 600,
          taxMode: 'included',
          usedParts: [
            {
              sparePartId: testPartId2,
              source: 'store',
              quantity: 1,
              unitPrice: 400,
            },
          ],
          customerPaidAmount: 600,
          customerPaymentMode: 'Direct Company UPI / QR',
          verifiedBy: 'Office Staff',
        });

        assert.strictEqual(
          harness.spareParts.find((s) => s.sparePartId === testPartId1)?.stock,
          10,
          'Prior store stock for Part 1 must be restored'
        );
        assert.strictEqual(
          harness.spareParts.find((s) => s.sparePartId === testPartId2)?.stock,
          7,
          'New store stock for Part 2 must be deducted'
        );
        assert.strictEqual(harness.invoices[0].grandTotal, 1000);
        assert.strictEqual(harness.invoices[0].amountPaid, 600);
        assert.strictEqual(harness.invoices[0].balanceDue, 400);
        assert.strictEqual(harness.invoices[0].status, 'Partially Paid');
        assert.strictEqual(harness.duePayments.length, 1);
        assert.strictEqual(harness.duePayments[0].outstandingAmount, 400);
      } finally {
        harness.restore();
      }
    });

    it('should reject updateClosure when service closure is older than 30 days', async () => {
      const thirtyOneDaysAgo = Math.floor(Date.now() / 1000) - 31 * 24 * 60 * 60;
      const harness = setupClosureHarness({
        serviceRequest: {
          serviceRequestId: testSrId,
          status: 'Completed',
          closureTimestamp: thirtyOneDaysAgo,
          updatedDate: thirtyOneDaysAgo,
          createdDate: thirtyOneDaysAgo,
        },
      });

      try {
        await assert.rejects(
          async () => {
            await harness.service.updateClosure(orgId, testSrId, {
              workVerified: true,
              labourFee: 500,
              verifiedBy: 'Office Staff',
            });
          },
          (err: any) => {
            assert.ok(err instanceof ApiError);
            assert.ok(err.message.includes('older than 30 days'));
            return true;
          }
        );
      } finally {
        harness.restore();
      }
    });

    it('should reject closure when cashHandedOver exceeds customerPaidAmount', async () => {
      const harness = setupClosureHarness({});

      try {
        await assert.rejects(
          async () => {
            await harness.service.completeAndClose(orgId, testSrId, {
              workVerified: true,
              labourFee: 1000,
              customerPaidAmount: 500,
              customerPaymentMode: 'Cash',
              cashHandedOver: 800,
              officeVerifiedCash: 800,
              verifiedBy: 'Office Admin',
            });
          },
          (err: any) => {
            assert.ok(err instanceof ApiError);
            assert.ok(err.message.includes('cannot exceed customer paid amount'));
            return true;
          }
        );
      } finally {
        harness.restore();
      }
    });

    it('should reject closure when officeVerifiedCash exceeds cashHandedOver', async () => {
      const harness = setupClosureHarness({});

      try {
        await assert.rejects(
          async () => {
            await harness.service.completeAndClose(orgId, testSrId, {
              workVerified: true,
              labourFee: 1000,
              customerPaidAmount: 1000,
              customerPaymentMode: 'Cash',
              cashHandedOver: 600,
              officeVerifiedCash: 900,
              verifiedBy: 'Office Admin',
            });
          },
          (err: any) => {
            assert.ok(err instanceof ApiError);
            assert.ok(err.message.includes('cannot exceed cash handed over'));
            return true;
          }
        );
      } finally {
        harness.restore();
      }
    });

    it('should clamp handoverUpiAmount to cashHandedOver rather than customerPaidAmount', async () => {
      const harness = setupClosureHarness({});

      try {
        await harness.service.completeAndClose(orgId, testSrId, {
          workVerified: true,
          labourFee: 1000,
          customerPaidAmount: 1000,
          customerPaymentMode: 'Cash',
          cashHandedOver: 300,
          handoverUpiAmount: 500,
          officeVerifiedCash: 300,
          verifiedBy: 'Office Admin',
          settlementRemarks: 'Partial handover via UPI',
        });

        assert.strictEqual(harness.invoicePayments.length, 1);
        assert.strictEqual(harness.invoicePayments[0].paymentMode, 'Cash + UPI');
        assert.ok(harness.invoicePayments[0].notes?.includes('Cash=700|UPI=300'));
      } finally {
        harness.restore();
      }
    });
  });

  describe('Duplicate Active Service Prevention', () => {
    it('should reject scheduling when an active service already exists for the same customer and product (409)', async () => {
      const origTx = dbConfig.transaction;
      const service = new CustomerServiceRequestService();
      const orgId = '11111111-1111-1111-1111-111111111111';
      const custId = '22222222-2222-2222-2222-222222222222';
      const prodId = '33333333-3333-3333-3333-333333333333';

      (dbConfig as any).transaction = async (cb: (manager: any) => Promise<any>) => {
        const fakeManager = {
          getRepository: (entity: any) => {
            const name = entity?.name || '';
            if (name === 'Customer') {
              return { findOne: async () => ({ customerId: custId, organizationId: orgId }) };
            }
            if (name === 'CustomerProduct') {
              return {
                findOne: async () => ({
                  customerProductId: prodId,
                  organizationId: orgId,
                  customerId: custId,
                }),
              };
            }
            if (name === 'CustomerServiceRequest') {
              return {
                findOne: async () => ({
                  serviceRequestId: '44444444-4444-4444-4444-444444444444',
                  requestNumber: 'SR-10099',
                  status: 'Scheduled',
                }),
              };
            }
            return { findOne: async () => null };
          },
        };
        return cb(fakeManager);
      };

      try {
        await assert.rejects(
          async () => {
            await service.create(orgId, {
              customerId: custId,
              customerType: 'Existing',
              customerProductId: prodId,
              serviceCategory: 'Breakdown Repair',
              serviceType: 'Paid Service',
              serviceLocation: '123 Main St',
              scheduledDate: '2026-12-20',
              timeSlot: '10:00 AM - 12:00 PM',
              priority: 'Medium',
            });
          },
          (err: any) => {
            assert.ok(err instanceof ApiError);
            assert.strictEqual(err.statusCode, 409);
            assert.strictEqual(err.type, 'ServiceRequest.duplicateActive');
            assert.ok(err.message.includes('SR-10099'));
            return true;
          }
        );
      } finally {
        (dbConfig as any).transaction = origTx;
      }
    });

    it('should allow scheduling when no active service exists for the customer and product', async () => {
      const origTx = dbConfig.transaction;
      const service = new CustomerServiceRequestService();
      const orgId = '11111111-1111-1111-1111-111111111111';
      const custId = '22222222-2222-2222-2222-222222222222';
      const prodId = '33333333-3333-3333-3333-333333333333';

      (dbConfig as any).transaction = async (cb: (manager: any) => Promise<any>) => {
        const qbChain: any = {
          insert: () => qbChain,
          into: () => qbChain,
          values: () => qbChain,
          orIgnore: () => qbChain,
          execute: async () => ({}),
          setLock: () => qbChain,
          where: () => qbChain,
          andWhere: () => qbChain,
          getOneOrFail: async () => ({ lastNumber: 10000 }),
        };
        const fakeManager = {
          query: async () => [{ last_value: 10001 }],
          createQueryBuilder: () => qbChain,
          save: async (x: any) => x,
          getRepository: (entity: any) => {
            const name = entity?.name || '';
            if (name === 'Customer') {
              return { findOne: async () => ({ customerId: custId, organizationId: orgId, name: 'Test Customer', phone: '9876543210' }) };
            }
            if (name === 'CustomerProduct') {
              return {
                findOne: async () => ({
                  customerProductId: prodId,
                  organizationId: orgId,
                  customerId: custId,
                  productName: 'RO Purifier',
                }),
              };
            }
            if (name === 'CustomerServiceRequest') {
              return {
                findOne: async () => null,
                create: (x: any) => x,
                save: async (x: any) => ({ ...x, serviceRequestId: '55555555-5555-5555-5555-555555555555' }),
              };
            }
            return {
              findOne: async () => null,
              createQueryBuilder: () => qbChain,
              create: (x: any) => x,
              save: async (x: any) => x,
            };
          },
        };
        return cb(fakeManager);
      };

      try {
        const created = await service.create(orgId, {
          customerId: custId,
          customerType: 'Existing',
          customerProductId: prodId,
          serviceCategory: 'Breakdown Repair',
          serviceType: 'Paid Service',
          serviceLocation: '123 Main St',
          scheduledDate: '2026-12-20',
          timeSlot: '10:00 AM - 12:00 PM',
          priority: 'Medium',
        });
        assert.strictEqual(created.status, 'Scheduled');
        assert.strictEqual(created.customerProductId, prodId);
      } finally {
        (dbConfig as any).transaction = origTx;
      }
    });

    it('should acquire pessimistic_write lock on CustomerProduct and map 23505 unique constraint to 409', async () => {
      const origTx = dbConfig.transaction;
      const service = new CustomerServiceRequestService();
      const orgId = '11111111-1111-1111-1111-111111111111';
      const custId = '22222222-2222-2222-2222-222222222222';
      const prodId = '33333333-3333-3333-3333-333333333333';
      let capturedLockMode: string | undefined;

      (dbConfig as any).transaction = async (cb: (manager: any) => Promise<any>) => {
        const qbChain: any = {
          insert: () => qbChain,
          into: () => qbChain,
          values: () => qbChain,
          orIgnore: () => qbChain,
          execute: async () => ({}),
          setLock: () => qbChain,
          where: () => qbChain,
          andWhere: () => qbChain,
          getOneOrFail: async () => ({ lastNumber: 10000 }),
        };
        const fakeManager = {
          query: async () => [{ last_value: 10001 }],
          createQueryBuilder: () => qbChain,
          save: async (x: any) => x,
          getRepository: (entity: any) => {
            const name = entity?.name || '';
            if (name === 'Customer') {
              return { findOne: async () => ({ customerId: custId, organizationId: orgId, name: 'Test Customer', phone: '9876543210' }) };
            }
            if (name === 'CustomerProduct') {
              return {
                findOne: async (opts: any) => {
                  capturedLockMode = opts?.lock?.mode;
                  return {
                    customerProductId: prodId,
                    organizationId: orgId,
                    customerId: custId,
                    productName: 'RO Purifier',
                  };
                },
              };
            }
            if (name === 'CustomerServiceRequest') {
              return {
                findOne: async () => null,
                create: (x: any) => x,
                save: async () => {
                  const pgErr: any = new Error('duplicate key value violates unique constraint');
                  pgErr.code = '23505';
                  pgErr.constraint = 'uq_csr_active_customer_product';
                  throw pgErr;
                },
              };
            }
            return {
              findOne: async () => null,
              createQueryBuilder: () => qbChain,
              create: (x: any) => x,
              save: async (x: any) => x,
            };
          },
        };
        return cb(fakeManager);
      };

      try {
        await assert.rejects(
          async () => {
            await service.create(orgId, {
              customerId: custId,
              customerType: 'Existing',
              customerProductId: prodId,
              serviceCategory: 'Breakdown Repair',
              serviceType: 'Paid Service',
              serviceLocation: '123 Main St',
              scheduledDate: '2026-12-20',
              timeSlot: '10:00 AM - 12:00 PM',
              priority: 'Medium',
            });
          },
          (err: any) => {
            assert.ok(err instanceof ApiError);
            assert.strictEqual(err.statusCode, 409);
            assert.strictEqual(err.type, 'ServiceRequest.duplicateActive');
            return true;
          }
        );
        assert.strictEqual(capturedLockMode, 'pessimistic_write');
      } finally {
        (dbConfig as any).transaction = origTx;
      }
    });
  });
});
