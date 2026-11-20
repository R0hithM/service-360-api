import { Service } from 'typedi';
import { EntityManager, Repository } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { Complaint, ComplaintPriority, ComplaintStatus } from '../../models/entities/complaint';
import { Customer } from '../../models/entities/customer';
import { CustomerProduct } from '../../models/entities/customer-product';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { StaffMember } from '../../models/entities/staff-member';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { unixSeconds } from '../../utils/unix-time';
import {
  CreateComplaintInput,
  ComplaintDto,
  ListComplaintsQuery,
  ListComplaintsResponseDto,
  UpdateComplaintInput,
} from './complaint.schema';

@Service()
export class ComplaintService {
  private get complaintRepo(): Repository<Complaint> {
    return dbConfig.getRepository(Complaint);
  }

  private async allocateNextComplaintNumber(
    manager: EntityManager,
    organizationId: string,
    now: number
  ): Promise<string> {
    await manager
      .createQueryBuilder()
      .insert()
      .into(OrganizationCodeSequence)
      .values({
        organizationId,
        masterTable: 'complaints',
        codePrefix: 'CMP-',
        lastNumber: 10000,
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
      .andWhere('s.masterTable = :masterTable', { masterTable: 'complaints' })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.updatedDate = now;
    await manager.save(seq);

    return `CMP-${nextNumber}`;
  }

  private async allocateNextServiceRequestNumber(
    manager: EntityManager,
    organizationId: string,
    now: number
  ): Promise<string> {
    await manager
      .createQueryBuilder()
      .insert()
      .into(OrganizationCodeSequence)
      .values({
        organizationId,
        masterTable: 'customer_service_requests',
        codePrefix: 'SR-',
        lastNumber: 10000,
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
      .andWhere('s.masterTable = :masterTable', { masterTable: 'customer_service_requests' })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.updatedDate = now;
    await manager.save(seq);

    return `SR-${nextNumber}`;
  }

  async create(
    organizationId: string,
    input: CreateComplaintInput,
    userId?: string | null
  ): Promise<ComplaintDto> {
    return dbConfig.transaction(async (manager: EntityManager) => {
      const now = unixSeconds();
      const nowDisplay = new Date().toISOString().replace('T', ' ').substring(0, 16);

      // 1. Validate Existing Customer if customerType === 'Existing'
      let customer: Customer | null = null;
      const effectiveCustomerType = input.customerType || 'Existing';
      if (effectiveCustomerType === 'Existing') {
        if (!input.customerId) {
          throw new ApiError('Complaint.create', 'Customer not found or not in this organization');
        }
        customer = await manager.getRepository(Customer).findOne({
          where: { organizationId, customerId: input.customerId, isDeleted: false },
        });
        if (!customer) {
          throw new ApiError('Complaint.create', 'Customer not found or not in this organization');
        }
      }

      // 2. Validate Assigned Staff Agent if specified
      if (input.assignedAgentId) {
        const staff = await manager.getRepository(StaffMember).findOne({
          where: { organizationId, staffMemberId: input.assignedAgentId, isDeleted: false },
        });
        if (!staff) {
          throw new ApiError('Complaint.create', 'Assigned staff member not found');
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
      // RULE: Only when an agent is assigned AND customerType is Existing
      let serviceRequestId: string | null = null;
      let serviceRequestNumber: string | null = null;

      const hasAgent = Boolean(input.assignedAgentId && input.assignedAgentId.trim() !== '');
      if (hasAgent && input.customerType === 'Existing' && input.customerId) {
        serviceRequestNumber = await this.allocateNextServiceRequestNumber(manager, organizationId, now);
        const todayStr = new Date().toISOString().split('T')[0];
        const scheduledDate = input.scheduledDate?.trim() || todayStr;
        const timeSlot = input.timeSlot?.trim() || 'Morning (09:00 - 12:00)';

        let sr = manager.getRepository(CustomerServiceRequest).create({
          organizationId,
          requestNumber: serviceRequestNumber,
          customerId: input.customerId,
          customerProductId: null,
          serviceCategory: 'Customer Complaint',
          serviceType: 'Paid Service',
          serviceLocation: input.customerAddress || customer?.address || 'Customer Site',
          scheduledDate,
          timeSlot,
          priority: input.priority || 'Medium',
          technicianId: input.assignedAgentId,
          technicianName: input.assignedAgentName || null,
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

      // 6. Create Complaint Record
      const complaintStatus: ComplaintStatus = hasAgent ? 'Assigned' : 'Open';
      const complaint = manager.getRepository(Complaint).create({
        organizationId,
        complaintNumber,
        customerType: input.customerType || 'Existing',
        customerId: input.customerType === 'Guest' ? null : (input.customerId || null),
        customerName: input.customerName.trim(),
        customerPhone: input.customerPhone.trim(),
        customerEmail: input.customerEmail?.trim() || null,
        customerAddress: input.customerAddress?.trim() || null,
        subject: input.subject.trim(),
        priority: input.priority || 'Medium',
        status: complaintStatus,
        assignedAgentId: input.assignedAgentId || null,
        assignedAgentName: input.assignedAgentName || null,
        scheduledDate: input.scheduledDate || null,
        timeSlot: input.timeSlot || null,
        remarks: input.remarks.trim(),
        serviceRequestId,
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
    complaintId: string,
    input: UpdateComplaintInput,
    userId?: string | null
  ): Promise<ComplaintDto> {
    return dbConfig.transaction(async (manager: EntityManager) => {
      const now = unixSeconds();
      const nowDisplay = new Date().toISOString().replace('T', ' ').substring(0, 16);

      const complaint = await manager.getRepository(Complaint).findOne({
        where: { organizationId, complaintId, isDeleted: false },
      });

      if (!complaint) {
        throw new ApiError('Complaint.update', 'Complaint ticket not found');
      }

      const changes: string[] = [];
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

      // Handle Agent Assignment & Service Request Sync
      const isAgentChanging = input.assignedAgentId !== undefined;
      const newAgentId = isAgentChanging ? input.assignedAgentId : complaint.assignedAgentId;
      const newScheduledDate = input.scheduledDate !== undefined ? input.scheduledDate : complaint.scheduledDate;
      const newTimeSlot = input.timeSlot !== undefined ? input.timeSlot : complaint.timeSlot;

      let serviceRequestNumber: string | null = null;

      // 1. Agent Removal: assignedAgentId explicitly set to null or empty
      if (isAgentChanging && (!newAgentId || newAgentId.trim() === '')) {
        complaint.assignedAgentId = null;
        complaint.assignedAgentName = null;
        changes.push('Assigned agent removed');

        // Update linked service request if one exists
        if (complaint.serviceRequestId) {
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
          }
        }
      } else if (isAgentChanging && newAgentId && newAgentId.trim() !== '') {
        // 2. Agent Assignment / Reassignment / Same-agent update:
        // Always validate staff member exists in this organization and is not deleted
        const staff = await manager.getRepository(StaffMember).findOne({
          where: { organizationId, staffMemberId: newAgentId.trim(), isDeleted: false },
        });

        if (!staff) {
          throw new ApiError('Complaint.update', 'Assigned staff member not found');
        }

        const isDifferentAgent = complaint.assignedAgentId !== newAgentId.trim();
        complaint.assignedAgentId = newAgentId.trim();
        complaint.assignedAgentName = input.assignedAgentName?.trim() || staff.name.trim();

        if (isDifferentAgent) {
          changes.push(`Assigned agent set to ${complaint.assignedAgentName || 'Agent'}`);
        } else {
          changes.push(`Verified assigned agent ${complaint.assignedAgentName || 'Agent'}`);
        }
      }

      // Schedule updates
      if (newScheduledDate !== complaint.scheduledDate) {
        complaint.scheduledDate = newScheduledDate;
        if (newScheduledDate) changes.push(`Scheduled date set to ${newScheduledDate}`);
      }
      if (newTimeSlot !== complaint.timeSlot) {
        complaint.timeSlot = newTimeSlot;
        if (newTimeSlot) changes.push(`Time slot set to ${newTimeSlot}`);
      }

      // 3. Sync or Provision Linked Service Request for Existing Customer
      if (complaint.customerType === 'Existing' && complaint.customerId && complaint.assignedAgentId) {
        if (complaint.serviceRequestId) {
          // Service request already exists: UPDATE EXISTING without creating duplicate
          const existingSr = await manager.getRepository(CustomerServiceRequest).findOne({
            where: { organizationId, serviceRequestId: complaint.serviceRequestId, isDeleted: false },
          });

          if (existingSr) {
            serviceRequestNumber = existingSr.requestNumber;
            existingSr.technicianId = complaint.assignedAgentId;
            existingSr.technicianName = complaint.assignedAgentName;
            if (complaint.scheduledDate) existingSr.scheduledDate = complaint.scheduledDate;
            if (complaint.timeSlot) existingSr.timeSlot = complaint.timeSlot;
            if (complaint.priority) existingSr.priority = complaint.priority;
            if (existingSr.status === 'Scheduled') existingSr.status = 'Assigned';
            existingSr.updatedDate = now;
            existingSr.updatedBy = userId || null;
            await manager.save(existingSr);
            changes.push(`Updated linked Service Request ${existingSr.requestNumber}`);
          }
        } else {
          // First time agent is assigned: CREATE LINKED SERVICE REQUEST (Customer Complaint wise - no product attached)
          serviceRequestNumber = await this.allocateNextServiceRequestNumber(manager, organizationId, now);
          const todayStr = new Date().toISOString().split('T')[0];
          const scheduledDate = complaint.scheduledDate || todayStr;
          const timeSlot = complaint.timeSlot || 'Morning (09:00 - 12:00)';

          let sr = manager.getRepository(CustomerServiceRequest).create({
            organizationId,
            requestNumber: serviceRequestNumber,
            customerId: complaint.customerId,
            customerProductId: null,
            serviceCategory: 'Customer Complaint',
            serviceType: 'Paid Service',
            serviceLocation: complaint.customerAddress || 'Customer Site',
            scheduledDate,
            timeSlot,
            priority: complaint.priority || 'Medium',
            technicianId: complaint.assignedAgentId,
            technicianName: complaint.assignedAgentName || null,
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

      // Status updates
      if (input.status && input.status !== complaint.status) {
        changes.push(`Status changed from ${complaint.status} to ${input.status}`);
        complaint.status = input.status;
      } else if (!complaint.assignedAgentId && complaint.status === 'Assigned') {
        complaint.status = 'Open';
        changes.push('Status automatically shifted back to Open');
      } else if (complaint.status === 'Open' && complaint.assignedAgentId) {
        complaint.status = 'Assigned';
        changes.push('Status automatically shifted to Assigned');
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

    const items: ComplaintDto[] = rawAndEntities.entities.map((entity, index) => {
      const raw = rawAndEntities.raw[index];
      return this.toDto(entity, raw?.serviceRequestNumber || null);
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

  async getById(organizationId: string, complaintId: string): Promise<ComplaintDto> {
    const qb = this.complaintRepo
      .createQueryBuilder('c')
      .leftJoin(CustomerServiceRequest, 'sr', 'sr.service_request_id = c.service_request_id')
      .addSelect('sr.request_number', 'serviceRequestNumber')
      .where('c.organization_id = :organizationId', { organizationId })
      .andWhere('c.complaint_id = :complaintId', { complaintId })
      .andWhere('c.is_deleted = false');

    const rawAndEntities = await qb.getRawAndEntities();
    if (!rawAndEntities.entities[0]) {
      throw new ApiError('Complaint.getById', 'Complaint not found');
    }

    return this.toDto(rawAndEntities.entities[0], rawAndEntities.raw[0]?.serviceRequestNumber || null);
  }

  async delete(organizationId: string, complaintId: string, userId?: string | null): Promise<void> {
    const complaint = await this.complaintRepo.findOne({
      where: { organizationId, complaintId, isDeleted: false },
    });
    if (!complaint) {
      throw new ApiError('Complaint.delete', 'Complaint not found');
    }
    complaint.isDeleted = true;
    complaint.updatedDate = unixSeconds();
    complaint.updatedBy = userId || null;
    await this.complaintRepo.save(complaint);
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
      history: c.history || [],
      createdDate: Number(c.createdDate),
      updatedDate: Number(c.updatedDate),
    };
  }
}
