import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { customerServiceRequestSchemas } from './customer-service-request.schema';
import { ALLOWED_STATUS_TRANSITIONS } from './customer-service-request.service';
import { customerOptionsQuerySchema } from '../customers/customers.schema';
import type { ServiceRequestStatus } from '../../models/entities/customer-service-request';

describe('Customer Service Request Test Suite', () => {
  describe('Zod Validation Schemas', () => {
    const validUuid = '11111111-1111-4111-8111-111111111111';
    const validProductUuid = '22222222-2222-4222-8222-222222222222';
    const validTechUuid = '33333333-3333-4333-8333-333333333333';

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

    it('should reject invalid scheduledDate format', () => {
      const payload = {
        customerId: validUuid,
        customerProductId: validProductUuid,
        serviceCategory: 'Installation',
        serviceType: 'Paid Service',
        serviceLocation: 'Indiranagar',
        scheduledDate: '20-11-2026', // invalid DD-MM-YYYY format
        timeSlot: 'Afternoon (13:00 - 16:00)',
      };

      const result = customerServiceRequestSchemas.create.safeParse(payload);
      assert.equal(result.success, false);
      if (!result.success) {
        assert.ok(result.error.issues.some((i) => i.path[0] === 'scheduledDate'));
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

  describe('Transactional Sequence Allocation & Concurrency', () => {
    it('should generate monotonic, collision-free numbers under concurrent allocation', async () => {
      // Simulate atomic pessimistic row locking on organization_code_sequences
      let sequenceState = 10000;
      let lockHeld = false;

      const atomicAllocate = async (): Promise<string> => {
        // Spin-wait simulation of pessimistic write lock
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

      // 50 concurrent requests
      const promises = Array.from({ length: 50 }, () => atomicAllocate());
      const results = await Promise.all(promises);

      // Verify all 50 generated numbers are completely unique
      const uniqueSet = new Set(results);
      assert.strictEqual(uniqueSet.size, 50);

      // Verify format and range
      for (let i = 1; i <= 50; i++) {
        assert.ok(uniqueSet.has(`SR-${10000 + i}`));
      }
    });
  });
});
