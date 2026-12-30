import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  complaintSchemas,
  normalizePhoneNumber,
  isValidPhoneNumber,
  isValidComplaintIdentifier,
} from './complaint.schema';
import {
  parseComplaintIdentifier,
  VALID_STATUS_TRANSITIONS,
  ComplaintService,
  computeDaysBetweenIso,
} from './complaint.service';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { Complaint, ComplaintStatus } from '../../models/entities/complaint';
import { StaffMember } from '../../models/entities/staff-member';
import { Customer } from '../../models/entities/customer';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';

describe('Complaints Module Test Suite (PR #48 Review)', () => {
  const validOrgId = '11111111-1111-4111-8111-111111111111';
  const otherOrgId = '22222222-2222-4222-8222-222222222222';
  const validCustomerId = '33333333-3333-4333-8333-333333333333';
  const validAgentId = '44444444-4444-4444-8444-444444444444';
  const validAgentId2 = '55555555-5555-4555-8555-555555555555';
  const crossOrgAgentId = '99999999-9999-4999-8999-999999999999';
  const validComplaintId = '66666666-6666-4666-8666-666666666666';
  const validSrId = '77777777-7777-4777-8777-777777777777';

  function createMockManager(initialData: {
    complaints?: Partial<Complaint>[];
    staffMembers?: Partial<StaffMember>[];
    serviceRequests?: Partial<CustomerServiceRequest>[];
    customers?: Partial<Customer>[];
  }) {
    const complaints: Complaint[] = (initialData.complaints || []).map((c) => ({
      complaintId: c.complaintId || validComplaintId,
      organizationId: c.organizationId || validOrgId,
      complaintNumber: c.complaintNumber || 'CMP-10001',
      customerType: c.customerType || 'Existing',
      customerId: c.customerId !== undefined ? c.customerId : validCustomerId,
      customerName: c.customerName || 'Test Customer',
      customerPhone: c.customerPhone || '9845012345',
      customerEmail: c.customerEmail || null,
      customerAddress: c.customerAddress || null,
      subject: c.subject || 'Test Subject',
      priority: c.priority || 'Medium',
      status: c.status || 'Open',
      assignedAgentId: c.assignedAgentId !== undefined ? c.assignedAgentId : null,
      assignedAgentName: c.assignedAgentName !== undefined ? c.assignedAgentName : null,
      scheduledDate: c.scheduledDate || null,
      timeSlot: c.timeSlot || null,
      remarks: c.remarks || 'Test Remarks',
      serviceRequestId: c.serviceRequestId || null,
      history: c.history || [],
      isDeleted: c.isDeleted !== undefined ? c.isDeleted : false,
      createdBy: null,
      updatedBy: null,
      createdDate: 1795132800,
      updatedDate: 1795132800,
    } as Complaint));

    const staffMembers: StaffMember[] = (initialData.staffMembers || []).map((s) => ({
      staffMemberId: s.staffMemberId || validAgentId,
      organizationId: s.organizationId || validOrgId,
      name: s.name || 'Rahul Sharma',
      isDeleted: s.isDeleted !== undefined ? s.isDeleted : false,
      isActive: s.isActive !== undefined ? s.isActive : true,
    } as StaffMember));

    const serviceRequests: CustomerServiceRequest[] = (initialData.serviceRequests || []).map((sr) => ({
      serviceRequestId: sr.serviceRequestId || validSrId,
      organizationId: sr.organizationId || validOrgId,
      requestNumber: sr.requestNumber || 'SR-10001',
      customerId: sr.customerId || validCustomerId,
      customerProductId: null,
      serviceCategory: 'Customer Complaint',
      serviceType: 'Paid Service',
      serviceLocation: 'Customer Site',
      scheduledDate: sr.scheduledDate || '2026-11-25',
      timeSlot: sr.timeSlot || 'Morning (09:00 - 12:00)',
      priority: sr.priority || 'Medium',
      technicianId: sr.technicianId !== undefined ? sr.technicianId : validAgentId,
      technicianName: sr.technicianName !== undefined ? sr.technicianName : 'Rahul Sharma',
      status: sr.status || 'Assigned',
      complaintRemarks: 'Remarks',
      internalNotes: sr.internalNotes !== undefined ? sr.internalNotes : '',
      isDeleted: sr.isDeleted !== undefined ? sr.isDeleted : false,
      createdBy: null,
      updatedBy: null,
      createdDate: 1795132800,
      updatedDate: 1795132800,
    } as CustomerServiceRequest));

    const customers: Customer[] = (initialData.customers || []).map((cust) => ({
      customerId: cust.customerId || validCustomerId,
      organizationId: cust.organizationId || validOrgId,
      name: cust.name || 'Test Customer',
      phone: cust.phone || '9845012345',
      isDeleted: cust.isDeleted !== undefined ? cust.isDeleted : false,
    } as Customer));

    const manager = {
      getRepository(entityClass: any) {
        if (entityClass === Complaint) {
          return {
            findOne: async ({ where }: any) => {
              return complaints.find((c) => {
                if (where.organizationId && c.organizationId !== where.organizationId) return false;
                if (where.complaintId && c.complaintId !== where.complaintId) return false;
                if (where.complaintNumber && c.complaintNumber !== where.complaintNumber) return false;
                if (where.isDeleted !== undefined && c.isDeleted !== where.isDeleted) return false;
                return true;
              }) || null;
            },
            save: async (entity: Complaint) => {
              const idx = complaints.findIndex((c) => c.complaintId === entity.complaintId);
              if (idx >= 0) {
                complaints[idx] = entity;
              } else {
                complaints.push(entity);
              }
              return entity;
            },
            create: (data: any) => ({ ...data, complaintId: data.complaintId || validComplaintId }),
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
        if (entityClass === CustomerServiceRequest) {
          return {
            findOne: async ({ where }: any) => {
              return serviceRequests.find((sr) => {
                if (where.organizationId && sr.organizationId !== where.organizationId) return false;
                if (where.serviceRequestId && sr.serviceRequestId !== where.serviceRequestId) return false;
                if (where.isDeleted !== undefined && sr.isDeleted !== where.isDeleted) return false;
                return true;
              }) || null;
            },
            save: async (entity: CustomerServiceRequest) => {
              const idx = serviceRequests.findIndex((sr) => sr.serviceRequestId === entity.serviceRequestId);
              if (idx >= 0) {
                serviceRequests[idx] = entity;
              } else {
                serviceRequests.push(entity);
              }
              return entity;
            },
            create: (data: any) => ({ ...data, serviceRequestId: data.serviceRequestId || validSrId }),
          };
        }
        if (entityClass === Customer) {
          return {
            findOne: async ({ where }: any) => {
              return customers.find((cust) => {
                if (where.organizationId && cust.organizationId !== where.organizationId) return false;
                if (where.customerId && cust.customerId !== where.customerId) return false;
                if (where.phone && cust.phone !== where.phone) return false;
                if (where.isDeleted !== undefined && cust.isDeleted !== where.isDeleted) return false;
                return true;
              }) || null;
            },
            save: async (entity: Customer) => {
              const idx = customers.findIndex((c) => c.customerId === entity.customerId);
              if (idx >= 0) customers[idx] = entity;
              else customers.push(entity);
              return entity;
            },
            create: (data: any) => ({ ...data, customerId: data.customerId || 'cust-shadow-guest-1' }),
          };
        }
        throw new Error(`Unmocked entity class: ${entityClass?.name}`);
      },
      save: async (entity: any) => {
        if (entity.requestNumber || entity.serviceCategory) {
          const idx = serviceRequests.findIndex((sr) => sr.serviceRequestId === entity.serviceRequestId);
          if (idx >= 0) serviceRequests[idx] = entity;
          else serviceRequests.push(entity);
        } else if (entity.code || entity.customerSegment || entity.isGuest !== undefined) {
          const idx = customers.findIndex((c) => c.customerId === entity.customerId);
          if (idx >= 0) customers[idx] = entity;
          else customers.push(entity);
        } else if (entity.complaintNumber || entity.customerType) {
          const idx = complaints.findIndex((c) => c.complaintId === entity.complaintId);
          if (idx >= 0) complaints[idx] = entity;
          else complaints.push(entity);
        }
        return entity;
      },
    };

    return { manager, complaints, staffMembers, serviceRequests, customers };
  }

  describe('1. Zod Validation Schemas', () => {
    it('should validate a valid existing customer complaint creation payload', () => {
      const payload = {
        customerType: 'Existing' as const,
        customerId: validCustomerId,
        customerName: 'John Doe',
        customerPhone: '9876543210',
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
      if (result.success) {
        assert.strictEqual(result.data.customerPhone, '9876543210'); // Normalized!
      }
    });

    it('should validate a guest customer complaint without customerId', () => {
      const payload = {
        customerType: 'Guest' as const,
        customerName: 'Walk-in Guest',
        customerPhone: '9998887776',
        subject: 'Inquiry regarding broken seal',
        priority: 'Low' as const,
        remarks: 'Guest visited service desk in person',
      };

      const result = complaintSchemas.create.safeParse(payload);
      assert.strictEqual(result.success, true);
      if (result.success) {
        assert.strictEqual(result.data.customerType, 'Guest');
        assert.strictEqual(result.data.customerId, undefined);
        assert.strictEqual(result.data.customerPhone, '9998887776');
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
        customerPhone: '9845012345',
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
      const payload = {
        assignedAgentId: null,
        assignedAgentName: null,
        status: 'Open' as const,
        remarks: 'Removing assigned technician and setting to Open queue',
      };

      const result = complaintSchemas.update.safeParse(payload);
      assert.strictEqual(result.success, true);
      if (result.success) {
        assert.strictEqual(result.data.assignedAgentId, null);
        assert.strictEqual(result.data.status, 'Open');
      }
    });

    it('should validate route params schema rejecting malformed identifier', () => {
      assert.strictEqual(
        complaintSchemas.params.safeParse({ id: validComplaintId }).success,
        true
      );
      assert.strictEqual(
        complaintSchemas.params.safeParse({ id: 'CMP-10005' }).success,
        true
      );
      assert.strictEqual(
        complaintSchemas.params.safeParse({ id: 'cmp-99999' }).success,
        true
      );
      assert.strictEqual(
        complaintSchemas.params.safeParse({ id: 'xyz123' }).success,
        false
      );
      assert.strictEqual(
        complaintSchemas.params.safeParse({ id: 'CMP-' }).success,
        false
      );
      assert.strictEqual(
        complaintSchemas.params.safeParse({ id: '' }).success,
        false
      );
    });

    it('should validate query schema with pagination defaults and filters', () => {
      const result = complaintSchemas.query.safeParse({
        page: '2',
        limit: '25',
        status: 'Open',
        priority: 'High',
        customerId: validCustomerId,
      });

      assert.strictEqual(result.success, true);
      if (result.success) {
        assert.strictEqual(result.data.page, 2);
        assert.strictEqual(result.data.limit, 25);
        assert.strictEqual(result.data.status, 'Open');
        assert.strictEqual(result.data.priority, 'High');
        assert.strictEqual(result.data.customerId, validCustomerId);
      }
    });
  });

  describe('2. Identifier Validation (UUID & Ticket Number Parsing)', () => {
    it('should correctly parse a standard lowercase and uppercase UUID', () => {
      const parsed = parseComplaintIdentifier(validComplaintId);
      assert.strictEqual(parsed.isUuid, true);
      assert.strictEqual(parsed.value, validComplaintId);

      const upperParsed = parseComplaintIdentifier(validComplaintId.toUpperCase());
      assert.strictEqual(upperParsed.isUuid, true);
    });

    it('should correctly parse a CMP ticket number and normalize to uppercase', () => {
      const parsed = parseComplaintIdentifier('cmp-10023');
      assert.strictEqual(parsed.isUuid, false);
      assert.strictEqual(parsed.value, 'CMP-10023');
    });

    it('should reject malformed identifiers with ApiError instead of fallback lookup', () => {
      assert.throws(
        () => parseComplaintIdentifier('xyz123'),
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.strictEqual(err.type, 'Complaint.identifier');
          assert.ok(err.message.includes("Invalid complaint identifier 'xyz123'"));
          return true;
        }
      );

      assert.throws(
        () => parseComplaintIdentifier('CMP-'),
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.strictEqual(err.type, 'Complaint.identifier');
          return true;
        }
      );

      assert.throws(
        () => parseComplaintIdentifier(''),
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.strictEqual(err.type, 'Complaint.identifier');
          return true;
        }
      );
    });

    it('should test isValidComplaintIdentifier boolean utility', () => {
      assert.strictEqual(isValidComplaintIdentifier(validComplaintId), true);
      assert.strictEqual(isValidComplaintIdentifier('CMP-99999'), true);
      assert.strictEqual(isValidComplaintIdentifier('invalid-random-string'), false);
    });
  });

  describe('3. Phone Normalization and Validation Edge Cases', () => {
    it('should strip formatting characters and accept 10-digit numbers', () => {
      assert.strictEqual(normalizePhoneNumber('98450-12345'), '9845012345');
      assert.strictEqual(normalizePhoneNumber('98450 12345'), '9845012345');
      assert.strictEqual(isValidPhoneNumber('98450 12345'), true);
    });

    it('should reject 11-digit, 12-digit, and >10-digit phone numbers', () => {
      assert.strictEqual(isValidPhoneNumber('09845012345'), false);
      assert.strictEqual(isValidPhoneNumber('+91 98450 12345'), false);
      assert.strictEqual(isValidPhoneNumber('080-2345678901'), false);
    });

    it('should reject phone numbers with fewer than 10 digits or more than 10 digits', () => {
      assert.strictEqual(isValidPhoneNumber('98450123'), false); // 8 digits
      assert.strictEqual(isValidPhoneNumber('123456789012'), false); // 12 digits
      assert.strictEqual(isValidPhoneNumber('9845012345'), true); // 10 digits
    });
  });

  describe('4. ComplaintService.update — Service-Level Integration Tests', () => {
    it('should execute unassignment: clears agent, reverts Assigned to Open, and unassigns linked SR', async () => {
      const mock = createMockManager({
        complaints: [
          {
            complaintId: validComplaintId,
            complaintNumber: 'CMP-10001',
            status: 'Assigned',
            assignedAgentId: validAgentId,
            assignedAgentName: 'Rahul Sharma',
            serviceRequestId: validSrId,
          },
        ],
        serviceRequests: [
          {
            serviceRequestId: validSrId,
            requestNumber: 'SR-10001',
            status: 'Assigned',
            technicianId: validAgentId,
            technicianName: 'Rahul Sharma',
          },
        ],
      });

      (dbConfig as any).transaction = async (cb: any) => cb(mock.manager);

      const service = new ComplaintService();
      const result = await service.update(validOrgId, validComplaintId, {
        assignedAgentId: null,
      });

      assert.strictEqual(result.assignedAgentId, null);
      assert.strictEqual(result.assignedAgentName, null);
      assert.strictEqual(result.status, 'Open');

      // Verify linked service request in DB
      const updatedSr = mock.serviceRequests[0];
      assert.strictEqual(updatedSr.technicianId, null);
      assert.strictEqual(updatedSr.technicianName, null);
      assert.strictEqual(updatedSr.status, 'Scheduled');

      // Verify history entry
      const lastHistory = result.history[result.history.length - 1];
      assert.ok(lastHistory.note.includes('Assigned agent removed'));
    });

    it('should prevent cross-organization agent assignment', async () => {
      const mock = createMockManager({
        complaints: [
          {
            complaintId: validComplaintId,
            status: 'Open',
            assignedAgentId: null,
          },
        ],
        staffMembers: [
          {
            staffMemberId: crossOrgAgentId,
            organizationId: otherOrgId, // Belongs to different organization!
            name: 'Cross Org Tech',
            isDeleted: false,
          },
        ],
      });

      (dbConfig as any).transaction = async (cb: any) => cb(mock.manager);

      const service = new ComplaintService();
      await assert.rejects(
        async () => {
          await service.update(validOrgId, validComplaintId, {
            assignedAgentId: crossOrgAgentId,
          });
        },
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.strictEqual(err.type, 'Complaint.update');
          assert.ok(err.message.includes('Assigned staff member not found in this organization'));
          return true;
        }
      );
    });

    it('should resolve conflicts: reject setting Assigned status when agent is unassigned', async () => {
      const mock = createMockManager({
        complaints: [
          {
            complaintId: validComplaintId,
            status: 'Open',
            assignedAgentId: null,
          },
        ],
      });

      (dbConfig as any).transaction = async (cb: any) => cb(mock.manager);

      const service = new ComplaintService();
      await assert.rejects(
        async () => {
          await service.update(validOrgId, validComplaintId, {
            status: 'Assigned',
            assignedAgentId: null,
          });
        },
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.strictEqual(err.type, 'Complaint.update');
          assert.ok(err.message.includes('Complaint cannot have Assigned status without an assigned agent'));
          return true;
        }
      );
    });

    it('should preserve In Progress or Resolved status when agent is assigned/reassigned', async () => {
      const mock = createMockManager({
        complaints: [
          {
            complaintId: validComplaintId,
            status: 'In Progress',
            assignedAgentId: validAgentId,
            assignedAgentName: 'Rahul Sharma',
            serviceRequestId: validSrId,
          },
        ],
        staffMembers: [
          {
            staffMemberId: validAgentId2,
            organizationId: validOrgId,
            name: 'Pooja Tech',
            isDeleted: false,
          },
        ],
        serviceRequests: [
          {
            serviceRequestId: validSrId,
            status: 'Assigned',
            technicianId: validAgentId,
            technicianName: 'Rahul Sharma',
          },
        ],
      });

      (dbConfig as any).transaction = async (cb: any) => cb(mock.manager);

      const service = new ComplaintService();
      const result = await service.update(validOrgId, validComplaintId, {
        assignedAgentId: validAgentId2,
      });

      // Asserts that status remains 'In Progress', NOT regressed to 'Assigned'!
      assert.strictEqual(result.status, 'In Progress');
      assert.strictEqual(result.assignedAgentId, validAgentId2);
      assert.strictEqual(result.assignedAgentName, 'Pooja Tech');

      // Verify linked service request updated technician
      assert.strictEqual(mock.serviceRequests[0].technicianId, validAgentId2);
    });

    it('should reject invalid status transition from Resolved to Assigned', async () => {
      const mock = createMockManager({
        complaints: [
          {
            complaintId: validComplaintId,
            status: 'Resolved',
            assignedAgentId: validAgentId,
          },
        ],
      });

      (dbConfig as any).transaction = async (cb: any) => cb(mock.manager);

      const service = new ComplaintService();
      await assert.rejects(
        async () => {
          await service.update(validOrgId, validComplaintId, {
            status: 'Assigned',
          });
        },
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.strictEqual(err.type, 'Complaint.update');
          assert.ok(err.message.includes('Invalid status transition from Resolved to Assigned'));
          return true;
        }
      );
    });

    it('should unassign technician on active linked service request when complaint status is updated to Cancelled', async () => {
      const mock = createMockManager({
        complaints: [
          {
            complaintId: validComplaintId,
            complaintNumber: 'CMP-10001',
            status: 'Assigned',
            assignedAgentId: validAgentId,
            serviceRequestId: validSrId,
          },
        ],
        serviceRequests: [
          {
            serviceRequestId: validSrId,
            requestNumber: 'SR-10001',
            status: 'Assigned',
            technicianId: validAgentId,
            technicianName: 'Rahul Sharma',
            internalNotes: 'Original SR notes',
          },
        ],
      });

      (dbConfig as any).transaction = async (cb: any) => cb(mock.manager);

      const service = new ComplaintService();
      const result = await service.update(validOrgId, validComplaintId, {
        status: 'Cancelled',
      });

      assert.strictEqual(result.status, 'Cancelled');
      assert.strictEqual(result.assignedAgentId, null);
      assert.strictEqual(result.assignedAgentName, null);
      assert.strictEqual(mock.serviceRequests[0].status, 'Scheduled');
      assert.strictEqual(mock.serviceRequests[0].technicianId, null);
      assert.strictEqual(mock.serviceRequests[0].technicianName, null);
      assert.strictEqual(mock.serviceRequests[0].internalNotes, 'Original SR notes');
    });
  });

  describe('5. ComplaintService.delete & Soft-Delete Semantics', () => {
    it('should soft-delete complaint, set status to Cancelled, and cancel active linked SR', async () => {
      const mock = createMockManager({
        complaints: [
          {
            complaintId: validComplaintId,
            complaintNumber: 'CMP-10001',
            status: 'Assigned',
            assignedAgentId: validAgentId,
            serviceRequestId: validSrId,
            isDeleted: false,
          },
        ],
        serviceRequests: [
          {
            serviceRequestId: validSrId,
            requestNumber: 'SR-10001',
            status: 'Assigned',
            technicianId: validAgentId,
          },
        ],
      });

      (dbConfig as any).transaction = async (cb: any) => cb(mock.manager);

      const service = new ComplaintService();
      await service.delete(validOrgId, validComplaintId);

      const deletedComplaint = mock.complaints[0];
      assert.strictEqual(deletedComplaint.isDeleted, true);
      assert.strictEqual(deletedComplaint.status, 'Cancelled');

      const cancelledSr = mock.serviceRequests[0];
      assert.strictEqual(cancelledSr.status, 'Cancelled');
      assert.ok((cancelledSr.internalNotes || '').includes('Cancelled due to deletion of linked complaint ticket'));
    });

    it('should preserve completed or closed linked service requests when complaint is deleted', async () => {
      const mock = createMockManager({
        complaints: [
          {
            complaintId: validComplaintId,
            complaintNumber: 'CMP-10001',
            status: 'Resolved',
            serviceRequestId: validSrId,
            isDeleted: false,
          },
        ],
        serviceRequests: [
          {
            serviceRequestId: validSrId,
            requestNumber: 'SR-10001',
            status: 'Completed',
            internalNotes: 'Customer signature captured on field visit',
          },
        ],
      });

      (dbConfig as any).transaction = async (cb: any) => cb(mock.manager);

      const service = new ComplaintService();
      await service.delete(validOrgId, validComplaintId);

      // Completed request must remain Completed!
      assert.strictEqual(mock.serviceRequests[0].status, 'Completed');
      assert.strictEqual(mock.serviceRequests[0].internalNotes, 'Customer signature captured on field visit');
    });
  });

  describe('6. ComplaintService.restore — Restoration Semantics', () => {
    it('should restore soft-deleted complaint and reactivate cancelled linked SR', async () => {
      const mock = createMockManager({
        complaints: [
          {
            complaintId: validComplaintId,
            complaintNumber: 'CMP-10001',
            status: 'Cancelled',
            assignedAgentId: validAgentId,
            assignedAgentName: 'Rahul Sharma',
            serviceRequestId: validSrId,
            isDeleted: true,
          },
        ],
        serviceRequests: [
          {
            serviceRequestId: validSrId,
            requestNumber: 'SR-10001',
            status: 'Cancelled',
            technicianId: validAgentId,
          },
        ],
      });

      (dbConfig as any).transaction = async (cb: any) => cb(mock.manager);

      const service = new ComplaintService();
      const restored = await service.restore(validOrgId, validComplaintId);

      assert.strictEqual(restored.status, 'Assigned');
      assert.strictEqual(mock.complaints[0].isDeleted, false);

      // Reactivated linked service request
      assert.strictEqual(mock.serviceRequests[0].status, 'Assigned');
      assert.ok((mock.serviceRequests[0].internalNotes || '').includes('Restored alongside complaint ticket'));
    });
  });

  describe('7. ComplaintService.create — Guest vs Existing Semantics', () => {
    it('should create a guest complaint with customerId null and no linked SR', async () => {
      const mock = createMockManager({
        complaints: [],
      });

      (dbConfig as any).transaction = async (cb: any) => cb(mock.manager);

      const service = new ComplaintService();
      service['allocateNextComplaintNumber'] = async () => 'CMP-10015';

      const result = await service.create(validOrgId, {
        customerType: 'Guest',
        customerName: 'Walk-in Visitor',
        customerPhone: '9845012345',
        subject: 'Inquiry on broken seal',
        remarks: 'Direct visit to desk',
      });

      assert.strictEqual(result.customerType, 'Guest');
      assert.strictEqual(result.customerId, null);
      assert.strictEqual(result.serviceRequestId, null);
      assert.strictEqual(result.serviceRequestNumber, null);
      assert.strictEqual(result.status, 'Open');
    });

    it('should create an existing customer complaint with agent and atomically create linked SR', async () => {
      const mock = createMockManager({
        complaints: [],
        customers: [
          {
            customerId: validCustomerId,
            organizationId: validOrgId,
            name: 'Priya Verma',
          },
        ],
        staffMembers: [
          {
            staffMemberId: validAgentId,
            organizationId: validOrgId,
            name: 'Rahul Sharma',
          },
        ],
      });

      (dbConfig as any).transaction = async (cb: any) => cb(mock.manager);

      const service = new ComplaintService();
      service['allocateNextComplaintNumber'] = async () => 'CMP-10016';
      service['allocateNextServiceRequestNumber'] = async () => 'SR-10016';

      const result = await service.create(validOrgId, {
        customerType: 'Existing',
        customerId: validCustomerId,
        customerName: 'Priya Verma',
        customerPhone: '9845012345',
        assignedAgentId: validAgentId,
        assignedAgentName: 'Rahul Sharma',
        scheduledDate: '2026-11-28',
        timeSlot: 'Morning (09:00 - 12:00)',
        subject: 'Purifier leaking',
        remarks: 'Water pooling on floor',
      });

      assert.strictEqual(result.customerType, 'Existing');
      assert.strictEqual(result.customerId, validCustomerId);
      assert.strictEqual(result.assignedAgentId, validAgentId);
      assert.strictEqual(result.status, 'Assigned');
      assert.strictEqual(result.serviceRequestNumber, 'SR-10016');
      assert.strictEqual(mock.serviceRequests.length, 1);
      assert.strictEqual(mock.serviceRequests[0].status, 'Assigned');
    });

    it('should create a guest customer complaint with agent and atomically create linked SR with shadow customer', async () => {
      const mock = createMockManager({
        complaints: [],
        customers: [],
        staffMembers: [
          {
            staffMemberId: validAgentId,
            organizationId: validOrgId,
            name: 'Rahul Sharma',
          },
        ],
      });

      (dbConfig as any).transaction = async (cb: any) => cb(mock.manager);

      const service = new ComplaintService();
      service['allocateNextComplaintNumber'] = async () => 'CMP-10020';
      service['allocateNextServiceRequestNumber'] = async () => 'SR-10020';
      service['allocateNextSequence'] = async () => 'CUS-1020';

      const result = await service.create(validOrgId, {
        customerType: 'Guest',
        customerName: 'Sunil Kumar',
        customerPhone: '9876543210',
        customerAddress: 'Madhapur, Hyderabad',
        assignedAgentId: validAgentId,
        assignedAgentName: 'Rahul Sharma',
        scheduledDate: '2026-11-28',
        timeSlot: 'Morning (09:00 - 12:00)',
        subject: 'No water output from RO',
        remarks: 'Sudden stoppage',
      });

      assert.strictEqual(result.customerType, 'Guest');
      assert.ok(result.customerId);
      assert.strictEqual(result.assignedAgentId, validAgentId);
      assert.strictEqual(result.status, 'Assigned');
      assert.strictEqual(result.serviceRequestNumber, 'SR-10020');
      assert.strictEqual(mock.serviceRequests.length, 1);
      assert.strictEqual(mock.serviceRequests[0].status, 'Assigned');
      assert.strictEqual(mock.serviceRequests[0].customerType, 'Guest');
      assert.strictEqual(mock.serviceRequests[0].serviceCategory, 'Customer Complaint');
      assert.strictEqual(mock.serviceRequests[0].serviceType, 'Paid Service');
    });

    it('should update an unassigned guest complaint to assign agent and create linked SR with shadow customer', async () => {
      const mock = createMockManager({
        complaints: [
          {
            complaintId: validComplaintId,
            complaintNumber: 'CMP-10021',
            customerType: 'Guest',
            customerId: null,
            customerName: 'Kavita Reddy',
            customerPhone: '9845012345',
            customerAddress: 'Jubilee Hills, Hyderabad',
            status: 'Open',
            assignedAgentId: null,
            assignedAgentName: null,
            serviceRequestId: null,
          },
        ],
        customers: [],
        staffMembers: [
          {
            staffMemberId: validAgentId,
            organizationId: validOrgId,
            name: 'Rahul Sharma',
          },
        ],
      });

      (dbConfig as any).transaction = async (cb: any) => cb(mock.manager);

      const service = new ComplaintService();
      service['allocateNextServiceRequestNumber'] = async () => 'SR-10021';
      service['allocateNextSequence'] = async () => 'CUS-1021';

      const result = await service.update(validOrgId, validComplaintId, {
        assignedAgentId: validAgentId,
        assignedAgentName: 'Rahul Sharma',
        scheduledDate: '2026-11-29',
        timeSlot: 'Afternoon (12:00 - 15:00)',
      });

      assert.strictEqual(result.assignedAgentId, validAgentId);
      assert.strictEqual(result.status, 'Assigned');
      assert.strictEqual(result.serviceRequestNumber, 'SR-10021');
      assert.ok(result.serviceRequestId);
      assert.strictEqual(mock.serviceRequests.length, 1);
      assert.strictEqual(mock.serviceRequests[0].requestNumber, 'SR-10021');
      assert.strictEqual(mock.serviceRequests[0].technicianId, validAgentId);
      assert.strictEqual(mock.serviceRequests[0].status, 'Assigned');
      assert.strictEqual(mock.serviceRequests[0].customerType, 'Guest');
    });
  });

  describe('8. ComplaintService.getById — Malformed Identifier Guard', () => {
    it('should reject malformed identifiers before database query execution', async () => {
      const service = new ComplaintService();

      await assert.rejects(
        async () => {
          await service.getById(validOrgId, 'invalid-non-uuid-and-non-cmp');
        },
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.strictEqual(err.type, 'Complaint.identifier');
          assert.ok(err.message.includes('Invalid complaint identifier'));
          return true;
        }
      );
    });
  });

  describe('9. Phase 2 Ten-Day Remarks — Recall Detection & Zod Validation', () => {
    it('should compute exact calendar-day gaps for 10-day remark window (days 0, 10, 11)', () => {
      assert.strictEqual(computeDaysBetweenIso('2026-12-20', '2026-12-20'), 0);
      assert.strictEqual(computeDaysBetweenIso('2026-12-20', '2026-12-30'), 10);
      assert.strictEqual(computeDaysBetweenIso('2026-12-20', '2026-12-31'), 11);
      const day10 = computeDaysBetweenIso('2026-12-20', '2026-12-30');
      const day11 = computeDaysBetweenIso('2026-12-20', '2026-12-31');
      assert.ok(day10 !== null && day10 <= 10);
      assert.ok(day11 !== null && day11 > 10);
    });

    it('should validate closeRemark schema resolution types and reject invalid values', () => {
      assert.strictEqual(
        complaintSchemas.closeRemark.safeParse({ remarkResolutionType: 'general_inquiry', remarkNotes: 'Customer asked about usage' }).success,
        true
      );
      assert.strictEqual(
        complaintSchemas.closeRemark.safeParse({ remarkResolutionType: 'general_problem' }).success,
        true
      );
      assert.strictEqual(
        complaintSchemas.closeRemark.safeParse({ remarkResolutionType: 'previous_agent_work_fault', remarkNotes: 'Leak not sealed' }).success,
        true
      );
      assert.strictEqual(
        complaintSchemas.closeRemark.safeParse({ remarkResolutionType: 'invalid_reason' }).success,
        false
      );
    });

    it('should validate dynamic remarkRecycleDays setting bounds (1..365)', () => {
      assert.strictEqual(complaintSchemas.updateRemarkSettings.safeParse({ remarkRecycleDays: 1 }).success, true);
      assert.strictEqual(complaintSchemas.updateRemarkSettings.safeParse({ remarkRecycleDays: 10 }).success, true);
      assert.strictEqual(complaintSchemas.updateRemarkSettings.safeParse({ remarkRecycleDays: '30' }).success, true);
      assert.strictEqual(complaintSchemas.updateRemarkSettings.safeParse({ remarkRecycleDays: 365 }).success, true);
      assert.strictEqual(complaintSchemas.updateRemarkSettings.safeParse({ remarkRecycleDays: 0 }).success, false);
      assert.strictEqual(complaintSchemas.updateRemarkSettings.safeParse({ remarkRecycleDays: -5 }).success, false);
      assert.strictEqual(complaintSchemas.updateRemarkSettings.safeParse({ remarkRecycleDays: 366 }).success, false);
      assert.strictEqual(complaintSchemas.updateRemarkSettings.safeParse({ remarkRecycleDays: 10.5 }).success, false);
    });

    it('should reject non-UUID staffId in getStaffRemarks before hitting the database', async () => {
      const service = new ComplaintService();
      await assert.rejects(
        async () => {
          await service.getStaffRemarks(validOrgId, 'not-a-uuid', 'all');
        },
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.strictEqual(err.statusCode, 400);
          return true;
        }
      );
    });
  });
});
