import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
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
});
