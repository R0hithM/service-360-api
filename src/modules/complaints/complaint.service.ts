import { Service } from 'typedi';
import { EntityManager, Repository } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { Complaint, ComplaintPriority, ComplaintStatus } from '../../models/entities/complaint';
import { Customer } from '../../models/entities/customer';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { StaffMember } from '../../models/entities/staff-member';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { unixSeconds } from '../../utils/unix-time';
import {
  CloseRemarkInput,
  CreateComplaintInput,
  ComplaintDto,
  ListComplaintsQuery,
  ListComplaintsResponseDto,
  ListRemarksQuery,
  ListRemarksResponseDto,
  RemarkSettingsDto,
  RemarksSummaryDto,
  UpdateComplaintInput,
  normalizePhoneNumber,
  isValidPhoneNumber,
} from './complaint.schema';

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const TICKET_NUMBER_REGEX = /^CMP-\d+$/i;

/**
 * Validates and parses complaint identifier.
 * Accepts only UUID or CMP-xxxxx ticket number.
 * Rejects any malformed strings with an ApiError.
 */
export function parseComplaintIdentifier(id: string): { isUuid: boolean; value: string } {
  if (!id || typeof id !== 'string') {
    throw new ApiError('Complaint.identifier', 'Complaint identifier is required');
  }
  const trimmed = id.trim();
  if (UUID_REGEX.test(trimmed)) {
    return { isUuid: true, value: trimmed };
  }
  if (TICKET_NUMBER_REGEX.test(trimmed)) {
    return { isUuid: false, value: trimmed.toUpperCase() };
  }
  throw new ApiError(
    'Complaint.identifier',
    `Invalid complaint identifier '${trimmed}'. Must be a valid UUID or ticket number in CMP-xxxxx format.`
  );
}

/**
 * Valid state transitions for Complaint lifecycle:
 * - Open: Newly raised. Can transition to Assigned (agent assigned) or Cancelled.
 * - Assigned: Agent assigned. Can transition back to Open (agent unassigned), In Progress, Resolved, or Cancelled.
 * - In Progress: Work underway. Can transition to Assigned, Resolved, or Cancelled.
 * - Resolved: Completed. Can transition to In Progress (reopened) or Cancelled.
 * - Cancelled: Terminal state, or can be reopened to Open via restore.
 */
export const VALID_STATUS_TRANSITIONS: Record<ComplaintStatus, ComplaintStatus[]> = {
  Open: ['Open', 'Assigned', 'Resolved', 'Cancelled'],
  Assigned: ['Assigned', 'Open', 'In Progress', 'Resolved', 'Cancelled'],
  'In Progress': ['In Progress', 'Assigned', 'Resolved', 'Cancelled'],
  Resolved: ['Resolved', 'In Progress', 'Cancelled'],
  Cancelled: ['Cancelled', 'Open'],
};

@Service()
export class ComplaintService {
  private get complaintRepo(): Repository<Complaint> {
    return dbConfig.getRepository(Complaint);
  }

  private async allocateNextSequence(
    manager: EntityManager,
    organizationId: string,
    masterTable: string,
    codePrefix: string,
    lastNumber: number,
    now: number
  ): Promise<string> {
    await manager
      .createQueryBuilder()
      .insert()
      .into(OrganizationCodeSequence)
      .values({
        organizationId,
        masterTable,
        codePrefix,
        lastNumber,
        createdDate: now,
        updatedDate: now,
      })
      .orIgnore()
      .execute();

    const seq = await manager
      .getRepository(OrganizationCodeSequence)
      .createQueryBuilder('s')
      .setLock('pessimistic_write')
      .where('s.organizationId = :organizationId', { organizationId })
      .andWhere('s.masterTable = :masterTable', { masterTable })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.updatedDate = now;
    await manager.save(seq);

    return `${codePrefix}${nextNumber}`;
  }

  private async allocateNextComplaintNumber(
    manager: EntityManager,
    organizationId: string,
    now: number
  ): Promise<string> {
    return this.allocateNextSequence(manager, organizationId, 'complaints', 'CMP-', 10000, now);
  }

  private async allocateNextServiceRequestNumber(
    manager: EntityManager,
    organizationId: string,
    now: number
  ): Promise<string> {
    return this.allocateNextSequence(manager, organizationId, 'customer_service_requests', 'SR-', 10000, now);
  }

  async create(
    organizationId: string,
    input: CreateComplaintInput,
    userId?: string | null
  ): Promise<ComplaintDto> {
    return dbConfig.transaction(async (manager: EntityManager) => {
      const now = unixSeconds();
      const nowDisplay = new Date().toISOString().replace('T', ' ').substring(0, 16);

      // 1. Validate customer phone number (10-15 digits normalized)
      if (!isValidPhoneNumber(input.customerPhone)) {
        throw new ApiError(
          'Complaint.create',
          'Customer phone must contain a valid 10-digit mobile or landline number'
        );
      }
      const normalizedPhone = normalizePhoneNumber(input.customerPhone);

      const effectiveCustomerType = input.customerType || 'Existing';
      let customer: Customer | null = null;

      if (effectiveCustomerType === 'Existing') {
        if (!input.customerId || !input.customerId.trim()) {
          throw new ApiError('Complaint.create', 'Customer ID is required for existing customer complaints');
        }
        customer = await manager.getRepository(Customer).findOne({
          where: { organizationId, customerId: input.customerId.trim(), isDeleted: false },
        });
        if (!customer) {
          throw new ApiError('Complaint.create', 'Customer not found or not in this organization');
        }
      }

      // 2. Validate Assigned Staff Agent if specified (prevent cross-organization assignment)
      if (input.assignedAgentId && input.assignedAgentId.trim() !== '') {
        const staff = await manager.getRepository(StaffMember).findOne({
          where: { organizationId, staffMemberId: input.assignedAgentId.trim(), isDeleted: false },
        });
        if (!staff) {
          throw new ApiError('Complaint.create', 'Assigned staff member not found in this organization');
        }
        if (!input.assignedAgentName) {
          input.assignedAgentName = staff.name.trim();
        }
      }

      // 3. Allocate unique complaint ticket number
      const complaintNumber = await this.allocateNextComplaintNumber(manager, organizationId, now);

      // 4. Initial history log
      const initialHistory = [
        {
          status: 'Open' as ComplaintStatus,
          note: `Complaint registered: ${input.subject.trim()}`,
          date: nowDisplay,
        },
      ];

      // 5. Check if we must create a linked Service Request
      // Any complaint with an assigned agent (Existing or Guest) generates an active Service Request
      let serviceRequestId: string | null = null;
      let serviceRequestNumber: string | null = null;
      let effectiveCustomerId: string | null = input.customerId?.trim() || null;

      const hasAgent = Boolean(input.assignedAgentId && input.assignedAgentId.trim() !== '');
      if (hasAgent) {
        if (!effectiveCustomerId) {
          // Find or provision shadow guest customer profile
          let guestCust: Customer | null = null;
          if (normalizedPhone) {
            guestCust = await manager.getRepository(Customer).findOne({
              where: { organizationId, phone: normalizedPhone, isDeleted: false },
            });
          }
          if (!guestCust) {
            const custCode = await this.allocateNextSequence(manager, organizationId, 'customers', 'CUS', 1000, now);
            guestCust = manager.getRepository(Customer).create({
              organizationId,
              code: custCode,
              name: input.customerName.trim() || 'Guest Customer',
              phone: normalizedPhone,
              address: input.customerAddress?.trim() || 'Customer Site',
              customerSegment: 'B2C',
              isGuest: true,
              status: 'Active',
              notes: 'Shadow Guest profile auto-created for Guest Complaint',
              createdDate: now,
              updatedDate: now,
              createdBy: userId || null,
              updatedBy: userId || null,
            });
            guestCust = await manager.save(guestCust);
          }
          effectiveCustomerId = guestCust.customerId;
        }

        serviceRequestNumber = await this.allocateNextServiceRequestNumber(manager, organizationId, now);
        const todayStr = new Date().toISOString().split('T')[0];
        const scheduledDate = input.scheduledDate?.trim() || todayStr;
        const timeSlot = input.timeSlot?.trim() || 'Morning (09:00 - 12:00)';

        let sr = manager.getRepository(CustomerServiceRequest).create({
          organizationId,
          requestNumber: serviceRequestNumber,
          customerId: effectiveCustomerId!,
          customerProductId:
            effectiveCustomerType === 'Existing' && input.customerProductId
              ? input.customerProductId.trim()
              : null,
          customerType: effectiveCustomerType,
          serviceCategory: 'Customer Complaint',
          serviceType: 'Paid Service',
          serviceLocation: input.customerAddress?.trim() || customer?.address || 'Customer Site',
          scheduledDate,
          timeSlot,
          priority: input.priority || 'Medium',
          technicianId: input.assignedAgentId!.trim(),
          technicianName: input.assignedAgentName?.trim() || null,
          status: 'Assigned',
          complaintRemarks: `${input.subject.trim()}\n\n${input.remarks.trim()}`,
          internalNotes: `Linked from Complaint ticket ${complaintNumber}`,
          isDeleted: false,
          createdBy: userId || null,
          updatedBy: userId || null,
          createdDate: now,
          updatedDate: now,
        });

        sr = await manager.save(sr);
        serviceRequestId = sr.serviceRequestId;

        initialHistory.push({
          status: 'Assigned' as ComplaintStatus,
          note: `Assigned to ${input.assignedAgentName || 'Agent'} (Linked Service Request: ${serviceRequestNumber})`,
          date: nowDisplay,
        });
      }

      // 5b. 10-Day Remark / Recall Auto-Detection
      let isRemark = false;
      let previousServiceRequestId: string | null = null;
      let previousAgentId: string | null = null;
      let previousAgentName: string | null = null;
      let daysSinceLastService: number | null = null;

      if (effectiveCustomerId && dbConfig.isInitialized) {
        const prevRows = (await manager
          .query(
            `SELECT service_request_id AS "serviceRequestId",
                    technician_id AS "technicianId",
                    technician_name AS "technicianName",
                    completed_date AS "completedDate",
                    scheduled_date AS "scheduledDate",
                    request_number AS "requestNumber"
             FROM customer_service_requests
             WHERE organization_id = $1
               AND customer_id = $2
               AND is_deleted = FALSE
               AND status = 'Completed'
               AND COALESCE(approval_status, 'approved') = 'approved'
               AND ($3::uuid IS NULL OR customer_product_id = $3::uuid)
               AND COALESCE(completed_date, scheduled_date) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
             ORDER BY LEFT(COALESCE(completed_date, scheduled_date), 10) DESC, created_date DESC
             LIMIT 1`,
            [
              organizationId,
              effectiveCustomerId,
              input.customerProductId?.trim() || null,
            ],
          )
          .catch(() => [])) as Array<{
          serviceRequestId: string;
          technicianId: string | null;
          technicianName: string | null;
          completedDate: string | null;
          scheduledDate: string | null;
          requestNumber: string;
        }>;

        const prev = prevRows[0];
        if (prev) {
          const prevDateStr = (prev.completedDate || prev.scheduledDate || '').slice(0, 10);
          const todayIso = new Date().toISOString().slice(0, 10);
          const diffDays = computeDaysBetweenIso(prevDateStr, todayIso);
          const recycleDays = await this.getRemarkRecycleDays(organizationId, manager);
          if (diffDays !== null && diffDays >= 0 && diffDays <= recycleDays) {
            isRemark = true;
            previousServiceRequestId = prev.serviceRequestId;
            previousAgentId = prev.technicianId ?? null;
            previousAgentName = prev.technicianName ?? null;
            daysSinceLastService = diffDays;
            initialHistory.push({
              status: hasAgent ? ('Assigned' as ComplaintStatus) : ('Open' as ComplaintStatus),
              note: `Flagged as ${recycleDays}-Day Remark (${diffDays}d after ${prev.requestNumber}, prev agent: ${prev.technicianName || 'Unknown'})`,
              date: nowDisplay,
            });
          }
        }
      }

      // 6. Create Complaint Record
      const complaintStatus: ComplaintStatus = hasAgent ? 'Assigned' : 'Open';
      const complaint = manager.getRepository(Complaint).create({
        organizationId,
        complaintNumber,
        customerType: effectiveCustomerType,
        customerId: effectiveCustomerId,
        customerName: input.customerName.trim(),
        customerPhone: normalizedPhone,
        customerEmail: input.customerEmail?.trim() || null,
        customerAddress: input.customerAddress?.trim() || null,
        subject: input.subject.trim(),
        priority: input.priority || 'Medium',
        status: complaintStatus,
        assignedAgentId: input.assignedAgentId?.trim() || null,
        assignedAgentName: input.assignedAgentName?.trim() || null,
        scheduledDate: input.scheduledDate?.trim() || null,
        timeSlot: input.timeSlot?.trim() || null,
        remarks: input.remarks.trim(),
        serviceRequestId,
        isRemark,
        previousServiceRequestId,
        previousAgentId,
        previousAgentName,
        daysSinceLastService,
        history: initialHistory,
        isDeleted: false,
        createdBy: userId || null,
        updatedBy: userId || null,
        createdDate: now,
        updatedDate: now,
      });

      const saved = await manager.save(complaint);
      return this.toDto(saved, serviceRequestNumber);
    });
  }

  async update(
    organizationId: string,
    complaintIdOrNumber: string,
    input: UpdateComplaintInput,
    userId?: string | null
  ): Promise<ComplaintDto> {
    return dbConfig.transaction(async (manager: EntityManager) => {
      const now = unixSeconds();
      const nowDisplay = new Date().toISOString().replace('T', ' ').substring(0, 16);

      // Support lookup by UUID or CMP-xxxx ticket number with strict validation
      const ident = parseComplaintIdentifier(complaintIdOrNumber);
      const complaint = await manager.getRepository(Complaint).findOne({
        where: ident.isUuid
          ? { organizationId, complaintId: ident.value, isDeleted: false }
          : { organizationId, complaintNumber: ident.value, isDeleted: false },
      });

      if (!complaint) {
        throw new ApiError('Complaint.update', 'Complaint ticket not found');
      }

      const changes: string[] = [];

      // 1. Resolve agent assignment & validate staff
      const isAgentChanging = input.assignedAgentId !== undefined;
      let effectiveAgentId: string | null = complaint.assignedAgentId;
      let effectiveAgentName: string | null = complaint.assignedAgentName;

      if (isAgentChanging) {
        if (!input.assignedAgentId || input.assignedAgentId.trim() === '') {
          effectiveAgentId = null;
          effectiveAgentName = null;
          changes.push('Assigned agent removed');
        } else {
          const trimmedAgentId = input.assignedAgentId.trim();
          const staff = await manager.getRepository(StaffMember).findOne({
            where: { organizationId, staffMemberId: trimmedAgentId, isDeleted: false },
          });
          if (!staff) {
            throw new ApiError('Complaint.update', 'Assigned staff member not found in this organization');
          }
          const isDifferentAgent = complaint.assignedAgentId !== trimmedAgentId;
          effectiveAgentId = trimmedAgentId;
          effectiveAgentName = input.assignedAgentName?.trim() || staff.name.trim();

          if (isDifferentAgent) {
            changes.push(`Assigned agent set to ${effectiveAgentName}`);
          } else {
            changes.push(`Verified assigned agent ${effectiveAgentName}`);
          }
        }
      }

      // 2. Resolve Status Consistency & Transition Invariants
      // Automatic transitions when status is not explicitly provided:
      // - If agent removed from Assigned -> revert to Open (preserve In Progress / Resolved)
      // - If agent added to Open -> advance to Assigned (preserve In Progress / Resolved)
      let targetStatus: ComplaintStatus = complaint.status;

      if (input.status) {
        targetStatus = input.status;
        if (targetStatus === 'Assigned' && !effectiveAgentId) {
          throw new ApiError(
            'Complaint.update',
            'Complaint cannot have Assigned status without an assigned agent'
          );
        }
        if (targetStatus === 'Open' && effectiveAgentId) {
          targetStatus = 'Assigned';
        }
      } else if (isAgentChanging) {
        if (!effectiveAgentId && complaint.status === 'Assigned') {
          targetStatus = 'Open';
        } else if (effectiveAgentId && complaint.status === 'Open') {
          targetStatus = 'Assigned';
        }
      }

      // INVARIANT: An unassigned complaint cannot be in Assigned status
      if (targetStatus === 'Assigned' && !effectiveAgentId) {
        throw new ApiError(
          'Complaint.update',
          'Complaint cannot have Assigned status without an assigned agent'
        );
      }

      // Enforce status transition state machine ONCE after resolving conflict
      if (targetStatus !== complaint.status) {
        const allowedTransitions = VALID_STATUS_TRANSITIONS[complaint.status] || [];
        if (!allowedTransitions.includes(targetStatus)) {
          throw new ApiError(
            'Complaint.update',
            `Invalid status transition from ${complaint.status} to ${targetStatus}. Allowed transitions: ${allowedTransitions.join(', ') || 'None'}`
          );
        }
        changes.push(`Status changed from ${complaint.status} to ${targetStatus}`);
        complaint.status = targetStatus;
      }

      // Apply resolved agent fields
      complaint.assignedAgentId = effectiveAgentId;
      complaint.assignedAgentName = effectiveAgentName;

      // 3. Handle scalar field updates
      if (input.subject && input.subject.trim() !== complaint.subject) {
        complaint.subject = input.subject.trim();
        changes.push('Subject updated');
      }
      if (input.priority && input.priority !== complaint.priority) {
        complaint.priority = input.priority;
        changes.push(`Priority changed to ${input.priority}`);
      }
      if (input.remarks && input.remarks.trim() !== complaint.remarks) {
        complaint.remarks = input.remarks.trim();
        changes.push('Remarks updated');
      }

      const newScheduledDate = input.scheduledDate !== undefined ? input.scheduledDate : complaint.scheduledDate;
      const newTimeSlot = input.timeSlot !== undefined ? input.timeSlot : complaint.timeSlot;

      if (newScheduledDate !== complaint.scheduledDate) {
        complaint.scheduledDate = newScheduledDate;
        if (newScheduledDate) changes.push(`Scheduled date set to ${newScheduledDate}`);
      }
      if (newTimeSlot !== complaint.timeSlot) {
        complaint.timeSlot = newTimeSlot;
        if (newTimeSlot) changes.push(`Time slot set to ${newTimeSlot}`);
      }

      // 4. Linked Service Request Synchronization (Existing and Guest Complaints)
      let serviceRequestNumber: string | null = null;

      if ((complaint.status === 'Cancelled' || complaint.status === 'Resolved') && complaint.serviceRequestId) {
        // Manual Resolved/Cancelled: unassign technician from any linked non-completed service request
        // and keep feedback strictly on the complaint record.
        const existingSr = await manager.getRepository(CustomerServiceRequest).findOne({
          where: { organizationId, serviceRequestId: complaint.serviceRequestId, isDeleted: false },
        });
        if (existingSr && existingSr.status !== 'Completed' && existingSr.status !== 'Cancelled') {
          if (existingSr.technicianId || existingSr.technicianName || existingSr.status === 'Assigned') {
            existingSr.technicianId = null;
            existingSr.technicianName = null;
            if (existingSr.status === 'Assigned') {
              existingSr.status = 'Scheduled';
            }
            existingSr.updatedDate = now;
            existingSr.updatedBy = userId || null;
            await manager.save(existingSr);
            changes.push(`Unassigned technician from linked Service Request ${existingSr.requestNumber}`);
          }
          serviceRequestNumber = existingSr.requestNumber;
        }
        complaint.assignedAgentId = null;
        complaint.assignedAgentName = null;
      } else if (!effectiveAgentId && complaint.serviceRequestId) {
        // Agent was removed: unassign linked service request
        const existingSr = await manager.getRepository(CustomerServiceRequest).findOne({
          where: { organizationId, serviceRequestId: complaint.serviceRequestId, isDeleted: false },
        });
        if (existingSr) {
          existingSr.technicianId = null;
          existingSr.technicianName = null;
          if (existingSr.status === 'Assigned') {
            existingSr.status = 'Scheduled';
          }
          existingSr.updatedDate = now;
          existingSr.updatedBy = userId || null;
          await manager.save(existingSr);
          changes.push(`Updated linked Service Request ${existingSr.requestNumber}: unassigned technician`);
          serviceRequestNumber = existingSr.requestNumber;
        }
      } else if (effectiveAgentId) {
        if (complaint.serviceRequestId) {
          // Service request already exists: UPDATE EXISTING without creating duplicate
          const existingSr = await manager.getRepository(CustomerServiceRequest).findOne({
            where: { organizationId, serviceRequestId: complaint.serviceRequestId, isDeleted: false },
          });

          if (existingSr) {
            serviceRequestNumber = existingSr.requestNumber;
            existingSr.technicianId = effectiveAgentId;
            existingSr.technicianName = effectiveAgentName;
            if (complaint.scheduledDate) existingSr.scheduledDate = complaint.scheduledDate;
            if (complaint.timeSlot) existingSr.timeSlot = complaint.timeSlot;
            if (complaint.priority) existingSr.priority = complaint.priority;
            if (existingSr.status === 'Scheduled' || existingSr.status === 'Cancelled') {
              existingSr.status = 'Assigned';
            }
            existingSr.updatedDate = now;
            existingSr.updatedBy = userId || null;
            await manager.save(existingSr);
            changes.push(`Updated linked Service Request ${existingSr.requestNumber}`);
          }
        } else {
          // First time agent is assigned: CREATE LINKED SERVICE REQUEST atomically
          let effectiveCustomerId = complaint.customerId;
          if (!effectiveCustomerId) {
            let guestCust: Customer | null = null;
            if (complaint.customerPhone) {
              guestCust = await manager.getRepository(Customer).findOne({
                where: { organizationId, phone: complaint.customerPhone, isDeleted: false },
              });
            }
            if (!guestCust) {
              const custCode = await this.allocateNextSequence(manager, organizationId, 'customers', 'CUS', 1000, now);
              guestCust = manager.getRepository(Customer).create({
                organizationId,
                code: custCode,
                name: complaint.customerName || 'Guest Customer',
                phone: complaint.customerPhone,
                address: complaint.customerAddress || 'Customer Site',
                customerSegment: 'B2C',
                isGuest: true,
                status: 'Active',
                notes: 'Shadow Guest profile auto-created for Guest Complaint',
                createdDate: now,
                updatedDate: now,
                createdBy: userId || null,
                updatedBy: userId || null,
              });
              guestCust = await manager.save(guestCust);
            }
            effectiveCustomerId = guestCust.customerId;
            complaint.customerId = effectiveCustomerId;
          }

          serviceRequestNumber = await this.allocateNextServiceRequestNumber(manager, organizationId, now);
          const todayStr = new Date().toISOString().split('T')[0];
          const scheduledDate = complaint.scheduledDate || todayStr;
          const timeSlot = complaint.timeSlot || 'Morning (09:00 - 12:00)';

          let sr = manager.getRepository(CustomerServiceRequest).create({
            organizationId,
            requestNumber: serviceRequestNumber,
            customerId: effectiveCustomerId,
            customerProductId: null,
            customerType: complaint.customerType || 'Guest',
            serviceCategory: 'Customer Complaint',
            serviceType: 'Paid Service',
            serviceLocation: complaint.customerAddress || 'Customer Site',
            scheduledDate,
            timeSlot,
            priority: complaint.priority || 'Medium',
            technicianId: effectiveAgentId,
            technicianName: effectiveAgentName || null,
            status: 'Assigned',
            complaintRemarks: `${complaint.subject}\n\n${complaint.remarks}`,
            internalNotes: `Linked from Complaint ticket ${complaint.complaintNumber}`,
            isDeleted: false,
            createdBy: userId || null,
            updatedBy: userId || null,
            createdDate: now,
            updatedDate: now,
          });

          sr = await manager.save(sr);
          complaint.serviceRequestId = sr.serviceRequestId;
          changes.push(`Created linked Service Request ${serviceRequestNumber}`);
        }
      }

      // Append to history log
      const logNote =
        input.logNote ||
        (changes.length > 0 ? changes.join('; ') : 'Complaint details refreshed');

      complaint.history = [
        ...(complaint.history || []),
        {
          status: complaint.status,
          note: logNote,
          date: nowDisplay,
        },
      ];

      complaint.updatedDate = now;
      complaint.updatedBy = userId || null;

      const saved = await manager.save(complaint);

      if (!serviceRequestNumber && saved.serviceRequestId) {
        const sr = await manager.getRepository(CustomerServiceRequest).findOne({
          where: { serviceRequestId: saved.serviceRequestId },
        });
        serviceRequestNumber = sr?.requestNumber || null;
      }

      return this.toDto(saved, serviceRequestNumber);
    });
  }

  async list(organizationId: string, query: ListComplaintsQuery): Promise<ListComplaintsResponseDto> {
    if (!organizationId || !UUID_REGEX.test(organizationId)) {
      throw new ApiError('Complaint.list', 'Valid organization ID is required');
    }

    if (query.customerId) {
      const customer = await dbConfig.getRepository(Customer).findOne({
        where: { organizationId, customerId: query.customerId, isDeleted: false },
      });
      if (!customer) {
        throw new ApiError('Complaint.list', 'Customer not found in this organization');
      }
    }

    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 50));
    const skip = (page - 1) * limit;

    const qb = this.complaintRepo
      .createQueryBuilder('c')
      .leftJoin(CustomerServiceRequest, 'sr', 'sr.service_request_id = c.service_request_id')
      .addSelect('sr.request_number', 'serviceRequestNumber')
      .where('c.organization_id = :organizationId', { organizationId })
      .andWhere('c.is_deleted = false');

    if (query.customerId) {
      qb.andWhere('c.customer_id = :customerId', { customerId: query.customerId });
    }

    if (query.customerType && query.customerType !== 'all') {
      qb.andWhere('c.customer_type = :customerType', { customerType: query.customerType });
    }

    if (query.status && query.status !== 'all') {
      qb.andWhere('c.status = :status', { status: query.status });
    }

    if (query.priority && query.priority !== 'all') {
      qb.andWhere('c.priority = :priority', { priority: query.priority });
    }

    if (query.search?.trim()) {
      const term = `%${query.search.trim().toLowerCase()}%`;
      qb.andWhere(
        '(LOWER(c.complaint_number) LIKE :term OR LOWER(c.subject) LIKE :term OR LOWER(c.customer_name) LIKE :term OR c.customer_phone LIKE :term OR LOWER(c.remarks) LIKE :term)',
        { term }
      );
    }

    const sortCol = query.sortBy === 'complaintNumber' ? 'c.complaint_number'
      : query.sortBy === 'priority' ? 'c.priority'
      : query.sortBy === 'status' ? 'c.status'
      : 'c.created_date';

    qb.orderBy(sortCol, query.sortOrder || 'DESC');

    const totalCount = await qb.getCount();
    const rawAndEntities = await qb.offset(skip).limit(limit).getRawAndEntities();

    const srIds = Array.from(
      new Set(
        rawAndEntities.entities
          .map((e) => e.serviceRequestId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const catBySrId = new Map<string, string>();
    if (srIds.length > 0 && dbConfig.isInitialized) {
      const catRows = (await dbConfig
        .query(
          `SELECT csr.service_request_id AS "serviceRequestId", pc.name AS "categoryName"
           FROM customer_service_requests csr
           LEFT JOIN customer_products cp ON cp.customer_product_id = csr.customer_product_id
           LEFT JOIN products p ON p.product_id = cp.product_id
           INNER JOIN product_categories pc ON pc.product_category_id = COALESCE(csr.product_category_id, cp.category_id, p.category_id)
           WHERE csr.organization_id = $1 AND csr.service_request_id = ANY($2::uuid[])`,
          [organizationId, srIds],
        )
        .catch(() => [])) as Array<{ serviceRequestId: string; categoryName: string }>;
      for (const r of catRows) {
        if (r.serviceRequestId && r.categoryName) {
          catBySrId.set(r.serviceRequestId, r.categoryName);
        }
      }
    }

    const extractRemarkCategory = (remarks?: string | null): string | null => {
      if (!remarks) return null;
      const match = remarks.match(/Product Category:\s*([^\r\n]+)/i);
      return match ? match[1].trim() || null : null;
    };

    const items: ComplaintDto[] = rawAndEntities.entities.map((entity, index) => {
      const raw = rawAndEntities.raw[index];
      const resolvedCat =
        (entity.serviceRequestId ? catBySrId.get(entity.serviceRequestId) : undefined) ||
        extractRemarkCategory(entity.remarks) ||
        null;
      return {
        ...this.toDto(entity, raw?.serviceRequestNumber || null),
        productCategoryName: resolvedCat,
      };
    });

    return {
      items,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages: Math.ceil(totalCount / limit) || 1,
      },
    };
  }

  async listByCustomer(organizationId: string, customerId: string): Promise<ComplaintDto[]> {
    if (!organizationId || !UUID_REGEX.test(organizationId)) {
      throw new ApiError('Complaint.listByCustomer', 'Valid organization ID is required');
    }
    if (!customerId || !UUID_REGEX.test(customerId)) {
      throw new ApiError('Complaint.listByCustomer', 'Valid customer ID is required');
    }

    // Validate customer belongs to organization
    const customer = await dbConfig.getRepository(Customer).findOne({
      where: { organizationId, customerId, isDeleted: false },
    });
    if (!customer) {
      throw new ApiError('Complaint.listByCustomer', 'Customer not found or not in this organization');
    }

    const qb = this.complaintRepo
      .createQueryBuilder('c')
      .leftJoin(CustomerServiceRequest, 'sr', 'sr.service_request_id = c.service_request_id')
      .addSelect('sr.request_number', 'serviceRequestNumber')
      .where('c.organization_id = :organizationId', { organizationId })
      .andWhere('c.customer_id = :customerId', { customerId })
      .andWhere('c.is_deleted = false')
      .orderBy('c.created_date', 'DESC');

    const rawAndEntities = await qb.getRawAndEntities();
    return rawAndEntities.entities.map((entity, index) => {
      const raw = rawAndEntities.raw[index];
      return this.toDto(entity, raw?.serviceRequestNumber || null);
    });
  }

  async getById(organizationId: string, complaintIdOrNumber: string): Promise<ComplaintDto> {
    const ident = parseComplaintIdentifier(complaintIdOrNumber);

    const qb = this.complaintRepo
      .createQueryBuilder('c')
      .leftJoin(CustomerServiceRequest, 'sr', 'sr.service_request_id = c.service_request_id')
      .addSelect('sr.request_number', 'serviceRequestNumber')
      .where('c.organization_id = :organizationId', { organizationId })
      .andWhere('c.is_deleted = false');

    if (ident.isUuid) {
      qb.andWhere('c.complaint_id = :val', { val: ident.value });
    } else {
      qb.andWhere('c.complaint_number = :val', { val: ident.value });
    }

    const rawAndEntities = await qb.getRawAndEntities();
    if (!rawAndEntities.entities[0]) {
      throw new ApiError('Complaint.getById', 'Complaint not found');
    }

    return this.toDto(rawAndEntities.entities[0], rawAndEntities.raw[0]?.serviceRequestNumber || null);
  }

  async delete(organizationId: string, complaintIdOrNumber: string, userId?: string | null): Promise<void> {
    return dbConfig.transaction(async (manager: EntityManager) => {
      const now = unixSeconds();
      const nowDisplay = new Date().toISOString().replace('T', ' ').substring(0, 16);

      const ident = parseComplaintIdentifier(complaintIdOrNumber);
      const complaint = await manager.getRepository(Complaint).findOne({
        where: ident.isUuid
          ? { organizationId, complaintId: ident.value, isDeleted: false }
          : { organizationId, complaintNumber: ident.value, isDeleted: false },
      });

      if (!complaint) {
        throw new ApiError('Complaint.delete', 'Complaint ticket not found');
      }

      complaint.isDeleted = true;
      complaint.status = 'Cancelled';
      complaint.history = [
        ...(complaint.history || []),
        {
          status: 'Cancelled',
          note: 'Complaint ticket soft-deleted and closed',
          date: nowDisplay,
        },
      ];
      complaint.updatedDate = now;
      complaint.updatedBy = userId || null;
      await manager.save(complaint);

      // Soft-delete semantics for linked service request:
      // Cancel active/in-flight SR (Scheduled or Assigned), but PRESERVE completed/closed requests
      if (complaint.serviceRequestId) {
        const sr = await manager.getRepository(CustomerServiceRequest).findOne({
          where: { organizationId, serviceRequestId: complaint.serviceRequestId, isDeleted: false },
        });
        if (sr && (sr.status === 'Scheduled' || sr.status === 'Assigned')) {
          sr.status = 'Cancelled';
          sr.internalNotes = `${sr.internalNotes || ''}\nCancelled due to deletion of linked complaint ticket ${complaint.complaintNumber}`.trim();
          sr.updatedDate = now;
          sr.updatedBy = userId || null;
          await manager.save(sr);
        }
      }
    });
  }

  async restore(
    organizationId: string,
    complaintIdOrNumber: string,
    userId?: string | null
  ): Promise<ComplaintDto> {
    return dbConfig.transaction(async (manager: EntityManager) => {
      const now = unixSeconds();
      const nowDisplay = new Date().toISOString().replace('T', ' ').substring(0, 16);

      const ident = parseComplaintIdentifier(complaintIdOrNumber);
      const complaint = await manager.getRepository(Complaint).findOne({
        where: ident.isUuid
          ? { organizationId, complaintId: ident.value, isDeleted: true }
          : { organizationId, complaintNumber: ident.value, isDeleted: true },
      });

      if (!complaint) {
        throw new ApiError('Complaint.restore', 'Soft-deleted complaint ticket not found');
      }

      complaint.isDeleted = false;
      const restoredStatus: ComplaintStatus = complaint.assignedAgentId ? 'Assigned' : 'Open';
      complaint.status = restoredStatus;
      complaint.history = [
        ...(complaint.history || []),
        {
          status: restoredStatus,
          note: 'Complaint ticket restored from deletion',
          date: nowDisplay,
        },
      ];
      complaint.updatedDate = now;
      complaint.updatedBy = userId || null;
      const saved = await manager.save(complaint);

      // Restore linked service request if it was cancelled
      let serviceRequestNumber: string | null = null;
      if (complaint.serviceRequestId) {
        const sr = await manager.getRepository(CustomerServiceRequest).findOne({
          where: { organizationId, serviceRequestId: complaint.serviceRequestId },
        });
        if (sr) {
          serviceRequestNumber = sr.requestNumber;
          if (sr.status === 'Cancelled') {
            sr.status = complaint.assignedAgentId ? 'Assigned' : 'Scheduled';
            sr.internalNotes = `${sr.internalNotes || ''}\nRestored alongside complaint ticket ${complaint.complaintNumber}`.trim();
            sr.updatedDate = now;
            sr.updatedBy = userId || null;
            await manager.save(sr);
          }
        }
      }

      return this.toDto(saved, serviceRequestNumber);
    });
  }

  private async getRemarkRecycleDays(
    organizationId: string,
    manager?: EntityManager,
  ): Promise<number> {
    if (!dbConfig.isInitialized && !manager) return 10;
    const runner = manager ?? dbConfig;
    const rows = (await runner
      .query(
        `SELECT remark_recycle_days AS "remarkRecycleDays"
         FROM organizations
         WHERE organization_id = $1
         LIMIT 1`,
        [organizationId],
      )
      .catch(() => [])) as Array<{ remarkRecycleDays: number | string | null }>;
    const val = Number(rows[0]?.remarkRecycleDays);
    if (Number.isInteger(val) && val >= 1 && val <= 365) {
      return val;
    }
    return 10;
  }

  async getRemarkSettings(organizationId: string): Promise<RemarkSettingsDto> {
    const remarkRecycleDays = await this.getRemarkRecycleDays(organizationId);
    return { remarkRecycleDays };
  }

  async updateRemarkSettings(
    organizationId: string,
    remarkRecycleDays: number,
  ): Promise<RemarkSettingsDto> {
    const days = Math.trunc(Number(remarkRecycleDays));
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      throw new ApiError(
        'Complaints.updateRemarkSettings',
        'Remark recycle days must be an integer between 1 and 365',
        400,
      );
    }
    await dbConfig.query(
      `UPDATE organizations
       SET remark_recycle_days = $1,
           updated_date = $2
       WHERE organization_id = $3`,
      [days, unixSeconds(), organizationId],
    );
    return { remarkRecycleDays: days };
  }

  async listRemarks(
    organizationId: string,
    query: ListRemarksQuery,
  ): Promise<ListRemarksResponseDto> {
    const repo = dbConfig.getRepository(Complaint);
    const qb = repo
      .createQueryBuilder('c')
      .where('c.organizationId = :organizationId', { organizationId })
      .andWhere('c.isDeleted = FALSE')
      .andWhere('c.isRemark = TRUE');

    if (query.agentId) {
      qb.andWhere('c.previousAgentId = :agentId', {
        agentId: query.agentId,
      });
    }
    if (query.resolutionType && query.resolutionType !== 'all') {
      if (query.resolutionType === 'pending') {
        qb.andWhere('c.remarkResolutionType IS NULL');
      } else {
        qb.andWhere('c.remarkResolutionType = :resolutionType', {
          resolutionType: query.resolutionType,
        });
      }
    }
    if (query.status && query.status !== 'all') {
      qb.andWhere('c.status = :status', { status: query.status });
    }
    if (query.search?.trim()) {
      const q = `%${query.search.trim()}%`;
      qb.andWhere(
        "(c.complaintNumber ILIKE :q OR c.customerName ILIKE :q OR c.customerPhone ILIKE :q OR c.subject ILIKE :q OR COALESCE(c.previousAgentName, '') ILIKE :q OR COALESCE(c.assignedAgentName, '') ILIKE :q)",
        { q },
      );
    }

    const now = unixSeconds();
    const dayStart = startOfIstPeriodSec(now, 'day');
    const weekStart = startOfIstPeriodSec(now, 'week');
    const monthStart = startOfIstPeriodSec(now, 'month');

    if (query.period === 'day') {
      qb.andWhere('c.createdDate >= :periodStart', { periodStart: dayStart });
    } else if (query.period === 'week') {
      qb.andWhere('c.createdDate >= :periodStart', { periodStart: weekStart });
    } else if (query.period === 'month') {
      qb.andWhere('c.createdDate >= :periodStart', { periodStart: monthStart });
    }

    const page = query.page || 1;
    const limit = query.limit || 50;
    const [entities, totalCount] = await qb
      .orderBy('c.createdDate', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const summary = await this.computeRemarksSummary(
      organizationId,
      query.agentId,
      now,
    );

    const srIds = entities
      .map((e) => e.serviceRequestId)
      .filter((id): id is string => Boolean(id));
    const srMap = new Map<string, string>();
    if (srIds.length > 0 && dbConfig.isInitialized) {
      const srRows = (await dbConfig
        .query(
          `SELECT service_request_id AS "serviceRequestId", request_number AS "requestNumber"
           FROM customer_service_requests
           WHERE organization_id = $1 AND service_request_id = ANY($2::uuid[])`,
          [organizationId, srIds],
        )
        .catch(() => [])) as Array<{ serviceRequestId: string; requestNumber: string }>;
      for (const r of srRows) {
        srMap.set(r.serviceRequestId, r.requestNumber);
      }
    }

    const remarkRecycleDays = await this.getRemarkRecycleDays(organizationId);

    return {
      items: entities.map((e) =>
        this.toDto(e, e.serviceRequestId ? (srMap.get(e.serviceRequestId) ?? null) : null),
      ),
      summary,
      remarkRecycleDays,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages: Math.ceil(totalCount / limit) || 1,
      },
    };
  }

  async getStaffRemarks(
    organizationId: string,
    staffId: string,
    period: 'day' | 'week' | 'month' | 'all' = 'all',
  ): Promise<ListRemarksResponseDto> {
    if (!staffId || !UUID_REGEX.test(staffId.trim())) {
      throw new ApiError('Complaints.getStaffRemarks', 'Valid staff member UUID is required', 400);
    }
    return this.listRemarks(organizationId, {
      period,
      agentId: staffId.trim(),
      page: 1,
      limit: 100,
    });
  }

  async closeRemark(
    organizationId: string,
    complaintId: string,
    input: CloseRemarkInput,
    userId?: string | null,
    actorName?: string | null,
  ): Promise<ComplaintDto> {
    return dbConfig.transaction(async (manager) => {
      const repo = manager.getRepository(Complaint);
      const ident = parseComplaintIdentifier(complaintId);
      const complaint = await repo.findOne({
        where: ident.isUuid
          ? { organizationId, complaintId: ident.value, isDeleted: false }
          : { organizationId, complaintNumber: ident.value, isDeleted: false },
      });
      if (!complaint) {
        throw new ApiError('Complaints.closeRemark', 'Complaint / Remark not found', 404);
      }
      const now = unixSeconds();
      const labelMap: Record<string, string> = {
        general_inquiry: 'General Inquiry',
        general_problem: 'General Problem',
        previous_agent_work_fault: 'Previous Agent Work Fault',
      };
      complaint.remarkResolutionType = input.remarkResolutionType;
      complaint.remarkNotes = input.remarkNotes?.trim() || null;
      complaint.remarkClosedAt = now;
      complaint.remarkClosedBy = actorName || 'Office Admin';
      complaint.status = 'Resolved';
      complaint.updatedBy = userId || null;
      complaint.updatedDate = now;
      const history = Array.isArray(complaint.history) ? complaint.history : [];
      complaint.history = [
        ...history,
        {
          status: 'Resolved',
          note: `Remark closed as ${labelMap[input.remarkResolutionType] || input.remarkResolutionType}${input.remarkNotes?.trim() ? ` — ${input.remarkNotes.trim()}` : ''}`,
          date: new Date().toISOString(),
        },
      ];
      const saved = await repo.save(complaint);
      return this.toDto(saved, null);
    });
  }

  private async computeRemarksSummary(
    organizationId: string,
    agentId: string | undefined,
    now: number,
  ): Promise<RemarksSummaryDto> {
    const dayStart = startOfIstPeriodSec(now, 'day');
    const weekStart = startOfIstPeriodSec(now, 'week');
    const monthStart = startOfIstPeriodSec(now, 'month');
    const rows = (await dbConfig.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE remark_resolution_type IS NULL AND status NOT IN ('Cancelled'))::int AS "openCount",
         COUNT(*) FILTER (WHERE remark_resolution_type = 'previous_agent_work_fault')::int AS "workFaults",
         COUNT(*) FILTER (WHERE remark_resolution_type = 'general_inquiry')::int AS "generalInquiry",
         COUNT(*) FILTER (WHERE remark_resolution_type = 'general_problem')::int AS "generalProblem",
         COUNT(*) FILTER (WHERE created_date >= $2)::int AS "dayCount",
         COUNT(*) FILTER (WHERE created_date >= $3)::int AS "weekCount",
         COUNT(*) FILTER (WHERE created_date >= $4)::int AS "monthCount"
       FROM complaints
       WHERE organization_id = $1
         AND is_deleted = FALSE
         AND is_remark = TRUE
         AND ($5::uuid IS NULL OR previous_agent_id = $5::uuid)`,
      [organizationId, dayStart, weekStart, monthStart, agentId || null],
    )) as RemarksSummaryDto[];
    return (
      rows[0] ?? {
        total: 0,
        openCount: 0,
        workFaults: 0,
        generalInquiry: 0,
        generalProblem: 0,
        dayCount: 0,
        weekCount: 0,
        monthCount: 0,
      }
    );
  }

  private toDto(c: Complaint, serviceRequestNumber?: string | null): ComplaintDto {
    return {
      complaintId: c.complaintId,
      organizationId: c.organizationId,
      complaintNumber: c.complaintNumber,
      customerType: c.customerType,
      customerId: c.customerId,
      customerName: c.customerName,
      customerPhone: c.customerPhone,
      customerEmail: c.customerEmail,
      customerAddress: c.customerAddress,
      subject: c.subject,
      priority: c.priority,
      status: c.status,
      assignedAgentId: c.assignedAgentId,
      assignedAgentName: c.assignedAgentName,
      scheduledDate: c.scheduledDate,
      timeSlot: c.timeSlot,
      remarks: c.remarks,
      serviceRequestId: c.serviceRequestId,
      serviceRequestNumber: serviceRequestNumber || null,
      isRemark: Boolean(c.isRemark),
      previousServiceRequestId: c.previousServiceRequestId ?? null,
      previousAgentId: c.previousAgentId ?? null,
      previousAgentName: c.previousAgentName ?? null,
      daysSinceLastService: c.daysSinceLastService ?? null,
      remarkResolutionType: c.remarkResolutionType ?? null,
      remarkClosedAt: c.remarkClosedAt !== null && c.remarkClosedAt !== undefined ? Number(c.remarkClosedAt) : null,
      remarkClosedBy: c.remarkClosedBy ?? null,
      remarkNotes: c.remarkNotes ?? null,
      history: c.history || [],
      createdDate: Number(c.createdDate),
      updatedDate: Number(c.updatedDate),
    };
  }
}

export function computeDaysBetweenIso(fromIso: string, toIso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromIso) || !/^\d{4}-\d{2}-\d{2}$/.test(toIso)) {
    return null;
  }
  const fromMs = Date.parse(`${fromIso}T00:00:00Z`);
  const toMs = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;
  return Math.round((toMs - fromMs) / 86_400_000);
}

function startOfIstPeriodSec(nowSec: number, period: 'day' | 'week' | 'month'): number {
  const istOffsetMs = 5.5 * 3600 * 1000;
  const istDate = new Date(nowSec * 1000 + istOffsetMs);
  const y = istDate.getUTCFullYear();
  const m = istDate.getUTCMonth();
  const d = istDate.getUTCDate();
  if (period === 'day') {
    return Math.floor((Date.UTC(y, m, d) - istOffsetMs) / 1000);
  }
  if (period === 'week') {
    const dow = istDate.getUTCDay();
    const diffToMon = (dow + 6) % 7;
    return Math.floor((Date.UTC(y, m, d - diffToMon) - istOffsetMs) / 1000);
  }
  return Math.floor((Date.UTC(y, m, 1) - istOffsetMs) / 1000);
}
