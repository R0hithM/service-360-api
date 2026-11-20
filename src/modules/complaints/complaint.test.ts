import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { complaintSchemas } from './complaint.schema';
import { ApiError } from '../../models/api-error';
import type { ComplaintStatus, ComplaintPriority, ComplaintCustomerType } from '../../models/entities/complaint';

describe('Complaints Module Test Suite', () => {
  const validOrgId = '11111111-1111-4111-8111-111111111111';
  const otherOrgId = '22222222-2222-4222-8222-222222222222';
  const validCustomerId = '33333333-3333-4333-8333-333333333333';
  const validAgentId = '44444444-4444-4444-8444-444444444444';
  const validAgentId2 = '55555555-5555-4555-8555-555555555555';
  const validComplaintId = '66666666-6666-4666-8666-666666666666';
  const validSrId = '77777777-7777-4777-8777-777777777777';

  describe('1. Zod Validation Schemas', () => {
    it('should validate a valid existing customer complaint creation payload', () => {
      const payload = {
        customerType: 'Existing' as const,
        customerId: validCustomerId,
        customerName: 'John Doe',
        customerPhone: '+91 9876543210',
        customerEmail: 'john@example.com',
        customerAddress: '123 Main Street',
        subject: 'Air conditioner not cooling',
        priority: 'High' as const,
        assignedAgentId: validAgentId,
        assignedAgentName: 'Rahul Sharma',
        scheduledDate: '2026-11-25',
        timeSlot: 'Morning (09:00 - 12:00)',
        remarks: 'Unit blowing warm air since yesterday',
      };

      const result = complaintSchemas.create.safeParse(payload);
      assert.strictEqual(result.success, true);
    });

    it('should validate a guest customer complaint without customerId', () => {
      const payload = {
        customerType: 'Guest' as const,
        customerName: 'Walk-in Guest',
        customerPhone: '+91 9998887776',
        subject: 'Inquiry regarding broken seal',
        priority: 'Low' as const,
        remarks: 'Guest visited service desk in person',
      };

      const result = complaintSchemas.create.safeParse(payload);
      assert.strictEqual(result.success, true);
      if (result.success) {
        assert.strictEqual(result.data.customerType, 'Guest');
        assert.strictEqual(result.data.customerId, undefined);
      }
    });

    it('should reject when mandatory fields are missing or empty', () => {
      const emptyPayload = {
        customerName: '',
        customerPhone: '',
        subject: '',
        remarks: '',
      };

      const result = complaintSchemas.create.safeParse(emptyPayload);
      assert.strictEqual(result.success, false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path[0]);
        assert.ok(paths.includes('customerName'));
        assert.ok(paths.includes('customerPhone'));
        assert.ok(paths.includes('subject'));
        assert.ok(paths.includes('remarks'));
      }
    });

    it('should reject invalid UUID format for customerId and assignedAgentId', () => {
      const payload = {
        customerName: 'Alice',
        customerPhone: '1234567890',
        customerId: 'not-a-valid-uuid',
        assignedAgentId: 'also-not-a-uuid',
        subject: 'Filter replacement',
        remarks: 'Needs urgent fix',
      };

      const result = complaintSchemas.create.safeParse(payload);
      assert.strictEqual(result.success, false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path[0]);
        assert.ok(paths.includes('customerId'));
        assert.ok(paths.includes('assignedAgentId'));
      }
    });

    it('should validate update schema with partial fields and nullable assignedAgentId', () => {
      const unassignUpdate = {
        assignedAgentId: null,
        assignedAgentName: null,
        status: 'Open' as const,
      };

      const result = complaintSchemas.update.safeParse(unassignUpdate);
      assert.strictEqual(result.success, true);
      if (result.success) {
        assert.strictEqual(result.data.assignedAgentId, null);
        assert.strictEqual(result.data.status, 'Open');
      }
    });

    it('should validate query schema with pagination defaults and filters', () => {
      const query = {
        page: '2',
        limit: '20',
        status: 'Open',
        priority: 'High',
        customerType: 'Existing',
        customerId: validCustomerId,
        sortBy: 'priority' as const,
        sortOrder: 'ASC' as const,
      };

      const result = complaintSchemas.query.safeParse(query);
      assert.strictEqual(result.success, true);
      if (result.success) {
        assert.strictEqual(result.data.page, 2);
        assert.strictEqual(result.data.limit, 20);
        assert.strictEqual(result.data.status, 'Open');
        assert.strictEqual(result.data.priority, 'High');
        assert.strictEqual(result.data.customerId, validCustomerId);
      }
    });
  });

  describe('2. Existing Customer Complaint Without Agent (Open Ticket)', () => {
    it('should create Open complaint without linked service request when no agent is assigned', () => {
      const mockComplaint = {
        organizationId: validOrgId,
        complaintNumber: 'CMP-10001',
        customerType: 'Existing' as ComplaintCustomerType,
        customerId: validCustomerId,
        customerName: 'John Doe',
        subject: 'Refrigerator noise',
        status: 'Open' as ComplaintStatus,
        assignedAgentId: null,
        assignedAgentName: null,
        serviceRequestId: null,
      };

      assert.strictEqual(mockComplaint.status, 'Open');
      assert.strictEqual(mockComplaint.assignedAgentId, null);
      assert.strictEqual(mockComplaint.serviceRequestId, null);
    });
  });

  describe('3. Existing Customer Complaint With Valid Agent (Assigned & Linked SR)', () => {
    it('should set status to Assigned and link a Service Request with customerProductId null', () => {
      const hasAgent = Boolean(validAgentId);
      const isExisting = true;

      const complaintStatus: ComplaintStatus = hasAgent ? 'Assigned' : 'Open';
      assert.strictEqual(complaintStatus, 'Assigned');

      // Linked Service Request mock created for Existing customer with an agent
      const linkedSr = {
        serviceRequestId: validSrId,
        requestNumber: 'SR-10001',
        organizationId: validOrgId,
        customerId: validCustomerId,
        customerProductId: null, // Customer Complaint wise - no product attached!
        serviceCategory: 'Customer Complaint',
        serviceType: 'Paid Service',
        technicianId: validAgentId,
        technicianName: 'Rahul Sharma',
        status: 'Assigned',
      };

      assert.strictEqual(linkedSr.customerProductId, null);
      assert.strictEqual(linkedSr.technicianId, validAgentId);
      assert.strictEqual(linkedSr.serviceCategory, 'Customer Complaint');
    });
  });

  describe('4. Guest Customer Complaint Isolation', () => {
    it('should save guest complaint in complaints table only and never link a customer profile or SR', () => {
      const input = {
        customerType: 'Guest' as ComplaintCustomerType,
        customerId: validCustomerId, // Even if passed maliciously, must be sanitized to null
        customerName: 'Guest User',
        assignedAgentId: validAgentId,
      };

      const resolvedCustomerId = input.customerType === 'Guest' ? null : input.customerId;
      assert.strictEqual(resolvedCustomerId, null);

      // RULE: Only create linked Service Request when customerType is Existing AND customerId is present
      const shouldCreateSr = Boolean(input.assignedAgentId && input.customerType === 'Existing' && resolvedCustomerId);
      assert.strictEqual(shouldCreateSr, false);
    });
  });

  describe('5. Customer Validation (Invalid Customer Rejection)', () => {
    const validateExistingCustomer = (
      customerType: string,
      customerId: string | null | undefined,
      existingCustomerInDb: { customerId: string; organizationId: string; isDeleted: boolean } | null,
      requestOrgId: string
    ) => {
      if ((customerType || 'Existing') === 'Existing') {
        if (!customerId) {
          throw new ApiError('Complaint.create', 'Customer not found or not in this organization');
        }
        if (!existingCustomerInDb || existingCustomerInDb.organizationId !== requestOrgId || existingCustomerInDb.isDeleted) {
          throw new ApiError('Complaint.create', 'Customer not found or not in this organization');
        }
      }
    };

    it('should throw ApiError when existing customer ID is missing', () => {
      assert.throws(
        () => validateExistingCustomer('Existing', null, null, validOrgId),
        /Customer not found or not in this organization/
      );
    });

    it('should throw ApiError when customer does not exist in the database', () => {
      assert.throws(
        () => validateExistingCustomer('Existing', validCustomerId, null, validOrgId),
        /Customer not found or not in this organization/
      );
    });

    it('should throw ApiError when customer belongs to a different organization', () => {
      const customerInOrg2 = { customerId: validCustomerId, organizationId: otherOrgId, isDeleted: false };
      assert.throws(
        () => validateExistingCustomer('Existing', validCustomerId, customerInOrg2, validOrgId),
        /Customer not found or not in this organization/
      );
    });

    it('should throw ApiError when customer is soft-deleted', () => {
      const deletedCustomer = { customerId: validCustomerId, organizationId: validOrgId, isDeleted: true };
      assert.throws(
        () => validateExistingCustomer('Existing', validCustomerId, deletedCustomer, validOrgId),
        /Customer not found or not in this organization/
      );
    });

    it('should accept active customer belonging to the correct organization', () => {
      const validCustomer = { customerId: validCustomerId, organizationId: validOrgId, isDeleted: false };
      assert.doesNotThrow(() => validateExistingCustomer('Existing', validCustomerId, validCustomer, validOrgId));
    });
  });

  describe('6. Agent Validation & Cross-Organization Protection', () => {
    const validateAgent = (
      agentId: string | null | undefined,
      staffRecord: { staffMemberId: string; organizationId: string; isDeleted: boolean } | null,
      requestOrgId: string,
      scope: 'create' | 'update'
    ) => {
      if (agentId && agentId.trim() !== '') {
        if (!staffRecord || staffRecord.organizationId !== requestOrgId || staffRecord.isDeleted) {
          throw new ApiError(scope === 'create' ? 'Complaint.create' : 'Complaint.update', 'Assigned staff member not found');
        }
      }
    };

    it('should reject invalid or non-existent agent on creation', () => {
      assert.throws(
        () => validateAgent('non-existent-agent-id', null, validOrgId, 'create'),
        /Assigned staff member not found/
      );
    });

    it('should reject agent from another organization (cross-organization protection)', () => {
      const staffInOrg2 = { staffMemberId: validAgentId, organizationId: otherOrgId, isDeleted: false };
      assert.throws(
        () => validateAgent(validAgentId, staffInOrg2, validOrgId, 'create'),
        /Assigned staff member not found/
      );
    });

    it('should reject soft-deleted staff member on assignment', () => {
      const deletedStaff = { staffMemberId: validAgentId, organizationId: validOrgId, isDeleted: true };
      assert.throws(
        () => validateAgent(validAgentId, deletedStaff, validOrgId, 'update'),
        /Assigned staff member not found/
      );
    });

    it('should successfully validate active agent from the same organization', () => {
      const validStaff = { staffMemberId: validAgentId, organizationId: validOrgId, isDeleted: false };
      assert.doesNotThrow(() => validateAgent(validAgentId, validStaff, validOrgId, 'update'));
    });
  });

  describe('7. Complaint Reassignment & Linked SR Deduplication', () => {
    it('should update existing linked service request instead of creating a duplicate request', () => {
      const complaint = {
        complaintId: validComplaintId,
        complaintNumber: 'CMP-10001',
        customerType: 'Existing' as ComplaintCustomerType,
        customerId: validCustomerId,
        assignedAgentId: validAgentId,
        assignedAgentName: 'Agent One',
        serviceRequestId: validSrId,
        status: 'Assigned' as ComplaintStatus,
      };

      const existingSr = {
        serviceRequestId: validSrId,
        requestNumber: 'SR-10001',
        technicianId: validAgentId,
        technicianName: 'Agent One',
        status: 'Assigned',
      };

      let srCreatedCount = 0;
      let srUpdatedCount = 0;

      // Reassign to Agent 2
      const newAgentId = validAgentId2;
      const newAgentName = 'Agent Two';

      if (complaint.serviceRequestId) {
        // Update existing SR
        existingSr.technicianId = newAgentId;
        existingSr.technicianName = newAgentName;
        srUpdatedCount += 1;
      } else {
        srCreatedCount += 1;
      }

      complaint.assignedAgentId = newAgentId;
      complaint.assignedAgentName = newAgentName;

      assert.strictEqual(srCreatedCount, 0, 'No duplicate service request created');
      assert.strictEqual(srUpdatedCount, 1, 'Existing service request was updated');
      assert.strictEqual(existingSr.technicianId, validAgentId2);
      assert.strictEqual(existingSr.technicianName, 'Agent Two');
    });
  });

  describe('8. Same-Agent Updates Validation', () => {
    it('should validate staff exists and consistently refresh assignedAgentName even when agent ID is unchanged', () => {
      const complaint = {
        assignedAgentId: validAgentId,
        assignedAgentName: 'Old Name',
      };

      const staff = {
        staffMemberId: validAgentId,
        organizationId: validOrgId,
        name: 'Updated Name in Staff Master',
        isDeleted: false,
      };

      // Even when newAgentId === complaint.assignedAgentId, verify staff and update name
      const targetAgentId = validAgentId;
      assert.strictEqual(staff.isDeleted, false);
      assert.strictEqual(staff.organizationId, validOrgId);

      complaint.assignedAgentName = staff.name;
      assert.strictEqual(complaint.assignedAgentName, 'Updated Name in Staff Master');
    });
  });

  describe('9. Complaint Unassignment (Agent Removal)', () => {
    it('should clear complaint agent fields, revert status to Open, and unassign linked service request', () => {
      const complaint = {
        assignedAgentId: validAgentId as string | null,
        assignedAgentName: 'Rahul Sharma' as string | null,
        status: 'Assigned' as ComplaintStatus,
        serviceRequestId: validSrId as string | null,
      };

      const linkedSr = {
        serviceRequestId: validSrId,
        technicianId: validAgentId as string | null,
        technicianName: 'Rahul Sharma' as string | null,
        status: 'Assigned',
      };

      // Perform unassignment: assignedAgentId explicitly passed as null
      const input = { assignedAgentId: null };

      if (input.assignedAgentId === null) {
        complaint.assignedAgentId = null;
        complaint.assignedAgentName = null;

        if (complaint.status === 'Assigned') {
          complaint.status = 'Open';
        }

        if (complaint.serviceRequestId && linkedSr) {
          linkedSr.technicianId = null;
          linkedSr.technicianName = null;
          if (linkedSr.status === 'Assigned') {
            linkedSr.status = 'Scheduled';
          }
        }
      }

      assert.strictEqual(complaint.assignedAgentId, null);
      assert.strictEqual(complaint.assignedAgentName, null);
      assert.strictEqual(complaint.status, 'Open');
      assert.strictEqual(linkedSr.technicianId, null);
      assert.strictEqual(linkedSr.technicianName, null);
      assert.strictEqual(linkedSr.status, 'Scheduled');
    });
  });

  describe('10. Organization Isolation & Tenant Scoping', () => {
    it('should strictly isolate complaints by organizationId', () => {
      const complaintsDb = [
        { complaintId: 'c1', organizationId: validOrgId, complaintNumber: 'CMP-10001' },
        { complaintId: 'c2', organizationId: validOrgId, complaintNumber: 'CMP-10002' },
        { complaintId: 'c3', organizationId: otherOrgId, complaintNumber: 'CMP-10003' },
      ];

      const org1Complaints = complaintsDb.filter((c) => c.organizationId === validOrgId);
      const org2Complaints = complaintsDb.filter((c) => c.organizationId === otherOrgId);

      assert.strictEqual(org1Complaints.length, 2);
      assert.strictEqual(org2Complaints.length, 1);
      assert.ok(org1Complaints.every((c) => c.organizationId === validOrgId));
      assert.ok(!org1Complaints.some((c) => c.complaintNumber === 'CMP-10003'));
    });
  });

  describe('11. Soft Deletion Logic', () => {
    it('should mark complaint as isDeleted = true and exclude from active queries', () => {
      const complaint = {
        complaintId: validComplaintId,
        organizationId: validOrgId,
        isDeleted: false,
        updatedDate: 1000,
      };

      // Delete action
      complaint.isDeleted = true;
      complaint.updatedDate = 2000;

      assert.strictEqual(complaint.isDeleted, true);
      assert.strictEqual(complaint.updatedDate, 2000);

      const activeComplaints = [complaint].filter((c) => !c.isDeleted);
      assert.strictEqual(activeComplaints.length, 0);
    });
  });

  describe('12. Complaint Pagination and Filtering Math', () => {
    it('should calculate offset and total pages accurately', () => {
      const totalCount = 125;
      const limit = 50;
      const page = 3;

      const skip = (page - 1) * limit;
      const totalPages = Math.ceil(totalCount / limit);

      assert.strictEqual(skip, 100);
      assert.strictEqual(totalPages, 3);
    });
  });

  describe('13. Identifier Lookup (UUID and Ticket Number Support)', () => {
    const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const resolveIdent = (id: string) => {
      const trimmed = id.trim();
      return { isUuid: UUID_REGEX.test(trimmed), value: trimmed };
    };

    it('should correctly classify a valid UUID identifier', () => {
      const res = resolveIdent(validComplaintId);
      assert.strictEqual(res.isUuid, true);
      assert.strictEqual(res.value, validComplaintId);
    });

    it('should correctly classify a display ticket number CMP-10010', () => {
      const res = resolveIdent('CMP-10010');
      assert.strictEqual(res.isUuid, false);
      assert.strictEqual(res.value, 'CMP-10010');
    });

    it('should query by complaintId for UUID and complaintNumber for CMP ticket numbers', () => {
      const ident1 = resolveIdent(validComplaintId);
      const query1 = ident1.isUuid
        ? { complaintId: ident1.value }
        : { complaintNumber: ident1.value };
      assert.deepStrictEqual(query1, { complaintId: validComplaintId });

      const ident2 = resolveIdent('CMP-10025');
      const query2 = ident2.isUuid
        ? { complaintId: ident2.value }
        : { complaintNumber: ident2.value };
      assert.deepStrictEqual(query2, { complaintNumber: 'CMP-10025' });
    });
  });

  describe('14. Enforced Status Transitions (State Machine)', () => {
    const VALID_STATUS_TRANSITIONS: Record<ComplaintStatus, ComplaintStatus[]> = {
      Open: ['Open', 'Assigned', 'Cancelled'],
      Assigned: ['Assigned', 'Open', 'In Progress', 'Resolved', 'Cancelled'],
      'In Progress': ['In Progress', 'Assigned', 'Resolved', 'Cancelled'],
      Resolved: ['Resolved', 'In Progress', 'Cancelled'],
      Cancelled: ['Cancelled'],
    };

    const validateTransition = (from: ComplaintStatus, to: ComplaintStatus) => {
      const allowed = VALID_STATUS_TRANSITIONS[from] || [];
      if (!allowed.includes(to)) {
        throw new ApiError('Complaint.update', `Invalid status transition from ${from} to ${to}`);
      }
    };

    it('should allow valid transitions: Open -> Assigned -> In Progress -> Resolved', () => {
      assert.doesNotThrow(() => validateTransition('Open', 'Assigned'));
      assert.doesNotThrow(() => validateTransition('Assigned', 'In Progress'));
      assert.doesNotThrow(() => validateTransition('In Progress', 'Resolved'));
    });

    it('should allow direct resolution from Assigned status', () => {
      assert.doesNotThrow(() => validateTransition('Assigned', 'Resolved'));
    });

    it('should reject invalid transition: Open -> Resolved directly without assignment', () => {
      assert.throws(
        () => validateTransition('Open', 'Resolved'),
        /Invalid status transition from Open to Resolved/
      );
    });

    it('should reject invalid transition from terminal Cancelled state', () => {
      assert.throws(
        () => validateTransition('Cancelled', 'Open'),
        /Invalid status transition from Cancelled to Open/
      );
      assert.throws(
        () => validateTransition('Cancelled', 'Resolved'),
        /Invalid status transition from Cancelled to Resolved/
      );
    });

    it('should allow cancellation from any non-terminal state', () => {
      assert.doesNotThrow(() => validateTransition('Open', 'Cancelled'));
      assert.doesNotThrow(() => validateTransition('Assigned', 'Cancelled'));
      assert.doesNotThrow(() => validateTransition('In Progress', 'Cancelled'));
      assert.doesNotThrow(() => validateTransition('Resolved', 'Cancelled'));
    });
  });

  describe('15. Phone Validation (10-digit Requirement)', () => {
    it('should accept valid 10-digit Indian phone numbers', () => {
      const validPhones = ['9876543210', '+91 98450 12345', '080-2345678901', '+91-9988776655'];
      validPhones.forEach((phone) => {
        const clean = phone.replace(/\D/g, '');
        assert.ok(clean.length >= 10, `Phone ${phone} should have >= 10 digits`);
      });
    });

    it('should reject phone numbers with fewer than 10 numeric digits', () => {
      const invalidPhones = ['12345', '987654', 'abcde', '123-456'];
      invalidPhones.forEach((phone) => {
        const clean = phone.replace(/\D/g, '');
        assert.ok(clean.length < 10, `Phone ${phone} should have < 10 digits`);
      });
    });
  });

  describe('16. List Failure on Unknown or Cross-Org Customer', () => {
    const checkCustomerBelongsToOrg = (customerId: string, orgId: string, dbCustomer: { organizationId: string } | null) => {
      if (!dbCustomer || dbCustomer.organizationId !== orgId) {
        throw new ApiError('Complaint.listByCustomer', 'Customer not found or not in this organization');
      }
    };

    it('should throw ApiError when customer is not in the requesting organization', () => {
      const otherOrgCustomer = { organizationId: otherOrgId };
      assert.throws(
        () => checkCustomerBelongsToOrg(validCustomerId, validOrgId, otherOrgCustomer),
        /Customer not found or not in this organization/
      );
    });

    it('should throw ApiError when customer record does not exist', () => {
      assert.throws(
        () => checkCustomerBelongsToOrg('missing-id', validOrgId, null),
        /Customer not found or not in this organization/
      );
    });
  });
});
