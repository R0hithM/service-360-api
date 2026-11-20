import { Service } from 'typedi';
import { EntityManager, In, Repository } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import {
  CustomerServiceRequest,
  ServiceRequestStatus,
} from '../../models/entities/customer-service-request';
import { Customer } from '../../models/entities/customer';
import { CustomerProduct } from '../../models/entities/customer-product';
import { StaffMember } from '../../models/entities/staff-member';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { unixSeconds } from '../../utils/unix-time';
import {
  AssignTechnicianInput,
  CreateServiceRequestInput,
  CustomerServiceRequestDto,
  ListCustomerServiceRequestsResponseDto,
  UpdateServiceRequestInput,
  UpdateStatusInput,
  ALLOWED_STATUS_TRANSITIONS,
} from './customer-service-request.schema';

export { ALLOWED_STATUS_TRANSITIONS };

@Service()
export class CustomerServiceRequestService {
  private get reqRepo(): Repository<CustomerServiceRequest> {
    return dbConfig.getRepository(CustomerServiceRequest);
  }

  private get customerRepo(): Repository<Customer> {
    return dbConfig.getRepository(Customer);
  }

  private get productRepo(): Repository<CustomerProduct> {
    return dbConfig.getRepository(CustomerProduct);
  }

  private get staffRepo(): Repository<StaffMember> {
    return dbConfig.getRepository(StaffMember);
  }

  private async allocateNextRequestNumber(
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
    input: CreateServiceRequestInput,
    userId?: string | null
  ): Promise<CustomerServiceRequestDto> {
    return dbConfig.transaction(async (manager: EntityManager) => {
      // 1. Validate Customer
      const customer = await manager.getRepository(Customer).findOne({
        where: { organizationId, customerId: input.customerId, isDeleted: false },
      });
      if (!customer) {
        throw new ApiError('ServiceRequest.create', 'Customer not found or not in this organization');
      }

      // 2. Validate Customer Product & Verify Ownership Relationship if provided
      let product: CustomerProduct | null = null;
      if (input.customerProductId) {
        product = await manager.getRepository(CustomerProduct).findOne({
          where: { organizationId, customerProductId: input.customerProductId, isDeleted: false },
        });
        if (!product) {
          throw new ApiError('ServiceRequest.create', 'Customer product not found');
        }
        if (product.customerId !== input.customerId) {
          throw new ApiError(
            'ServiceRequest.create',
            'Customer product does not belong to the specified customer'
          );
        }
      }

      // 3. Validate Technician & Resolve Name if technicianId provided
      let techName: string | null = null;
      if (input.technicianId) {
        const staff = await manager.getRepository(StaffMember).findOne({
          where: {
            organizationId,
            staffMemberId: input.technicianId,
            isActive: true,
            isDeleted: false,
          },
        });
        if (!staff) {
          throw new ApiError(
            'ServiceRequest.create',
            'Staff member / technician not found, inactive, or deleted'
          );
        }
        techName = staff.name;
      }

      // 4. Allocate atomic sequence number inside the active transaction with pessimistic lock
      const now = unixSeconds();
      const requestNumber = await this.allocateNextRequestNumber(manager, organizationId, now);

      const initialStatus = input.technicianId ? 'Assigned' : 'Scheduled';

      const entity = manager.getRepository(CustomerServiceRequest).create({
        organizationId,
        requestNumber,
        customerId: input.customerId,
        customerProductId: input.customerProductId,
        serviceCategory: input.serviceCategory,
        serviceType: input.serviceType,
        serviceLocation: input.serviceLocation,
        scheduledDate: input.scheduledDate,
        timeSlot: input.timeSlot,
        priority: input.priority || 'Medium',
        technicianId: input.technicianId || null,
        technicianName: techName,
        status: initialStatus,
        complaintRemarks: input.complaintRemarks || null,
        internalNotes: input.internalNotes || null,
        isDeleted: false,
        createdBy: userId || null,
        updatedBy: userId || null,
        createdDate: now,
        updatedDate: now,
      });

      const saved = await manager.getRepository(CustomerServiceRequest).save(entity);

      return this.toDto(saved, customer, product || undefined);
    });
  }

  async list(
    organizationId: string,
    opts: {
      status?: string;
      serviceType?: string;
      priority?: string;
      customerId?: string;
      search?: string;
      page: number;
      limit: number;
    }
  ): Promise<ListCustomerServiceRequestsResponseDto> {
    const qb = this.reqRepo.createQueryBuilder('csr')
      .where('csr.organization_id = :organizationId', { organizationId })
      .andWhere('csr.is_deleted = false');

    if (opts.customerId) {
      qb.andWhere('csr.customer_id = :customerId', { customerId: opts.customerId });
    }

    if (opts.status && opts.status !== 'All') {
      qb.andWhere('csr.status = :status', { status: opts.status });
    }

    if (opts.serviceType && opts.serviceType !== 'All') {
      qb.andWhere('csr.service_type = :serviceType', { serviceType: opts.serviceType });
    }

    if (opts.priority && opts.priority !== 'All') {
      qb.andWhere('csr.priority = :priority', { priority: opts.priority });
    }

    if (opts.search?.trim()) {
      qb.andWhere(
        '(csr.request_number ILIKE :search OR csr.service_category ILIKE :search OR csr.technician_name ILIKE :search OR csr.complaint_remarks ILIKE :search OR csr.priority ILIKE :search)',
        { search: `%${opts.search.trim()}%` }
      );
    }

    qb.orderBy('csr.created_date', 'DESC');
    qb.skip((opts.page - 1) * opts.limit).take(opts.limit);

    const [items, totalCount] = await qb.getManyAndCount();

    if (items.length === 0) {
      return {
        items: [],
        pagination: {
          page: opts.page,
          limit: opts.limit,
          totalCount: 0,
          totalPages: 1,
        },
      };
    }

    // Hydrate customer & product details
    const customerIds = Array.from(new Set(items.map((i) => i.customerId)));
    const productIds = Array.from(new Set(items.map((i) => i.customerProductId).filter((id): id is string => Boolean(id))));

    const [customers, products] = await Promise.all([
      this.customerRepo.find({ where: { organizationId, customerId: In(customerIds) } }),
      productIds.length > 0
        ? this.productRepo.find({ where: { organizationId, customerProductId: In(productIds) } })
        : [],
    ]);

    const custMap = new Map(customers.map((c) => [c.customerId, c]));
    const prodMap = new Map(products.map((p) => [p.customerProductId, p]));

    const dtos = items.map((item) =>
      this.toDto(item, custMap.get(item.customerId), item.customerProductId ? prodMap.get(item.customerProductId) : undefined)
    );

    return {
      items: dtos,
      pagination: {
        page: opts.page,
        limit: opts.limit,
        totalCount,
        totalPages: Math.ceil(totalCount / opts.limit) || 1,
      },
    };
  }

  async listByCustomer(
    organizationId: string,
    customerId: string
  ): Promise<CustomerServiceRequestDto[]> {
    const items = await this.reqRepo.find({
      where: { organizationId, customerId, isDeleted: false },
      order: { createdDate: 'DESC' },
    });

    if (items.length === 0) return [];

    const productIds = Array.from(new Set(items.map((i) => i.customerProductId).filter((id): id is string => Boolean(id))));
    const [customer, products] = await Promise.all([
      this.customerRepo.findOne({ where: { organizationId, customerId } }),
      productIds.length > 0
        ? this.productRepo.find({ where: { organizationId, customerProductId: In(productIds) } })
        : [],
    ]);

    const prodMap = new Map(products.map((p) => [p.customerProductId, p]));

    return items.map((item) => this.toDto(item, customer || undefined, item.customerProductId ? prodMap.get(item.customerProductId) : undefined));
  }

  async getById(
    organizationId: string,
    serviceRequestId: string
  ): Promise<CustomerServiceRequestDto> {
    const item = await this.reqRepo.findOne({
      where: { organizationId, serviceRequestId, isDeleted: false },
    });
    if (!item) {
      throw new ApiError('ServiceRequest.getById', 'Service request not found');
    }

    const [customer, product] = await Promise.all([
      this.customerRepo.findOne({ where: { organizationId, customerId: item.customerId } }),
      item.customerProductId
        ? this.productRepo.findOne({ where: { organizationId, customerProductId: item.customerProductId } })
        : Promise.resolve(null),
    ]);

    return this.toDto(item, customer || undefined, product || undefined);
  }

  async update(
    organizationId: string,
    serviceRequestId: string,
    input: UpdateServiceRequestInput,
    userId?: string | null
  ): Promise<CustomerServiceRequestDto> {
    const item = await this.reqRepo.findOne({
      where: { organizationId, serviceRequestId, isDeleted: false },
    });
    if (!item) {
      throw new ApiError('ServiceRequest.update', 'Service request not found');
    }

    if (input.serviceCategory !== undefined) item.serviceCategory = input.serviceCategory;
    if (input.serviceType !== undefined) item.serviceType = input.serviceType;
    if (input.serviceLocation !== undefined) item.serviceLocation = input.serviceLocation;
    if (input.scheduledDate !== undefined) item.scheduledDate = input.scheduledDate;
    if (input.timeSlot !== undefined) item.timeSlot = input.timeSlot;
    if (input.priority !== undefined) item.priority = input.priority;
    if (input.complaintRemarks !== undefined) item.complaintRemarks = input.complaintRemarks;
    if (input.internalNotes !== undefined) item.internalNotes = input.internalNotes;

    if (input.technicianId !== undefined) {
      if (input.technicianId) {
        const staff = await this.staffRepo.findOne({
          where: {
            organizationId,
            staffMemberId: input.technicianId,
            isActive: true,
            isDeleted: false,
          },
        });
        if (!staff) {
          throw new ApiError(
            'ServiceRequest.update',
            'Staff member / technician not found, inactive, or deleted'
          );
        }
        item.technicianId = input.technicianId;
        item.technicianName = input.technicianName || staff.name;
        if (item.status === 'Scheduled') item.status = 'Assigned';
      } else {
        item.technicianId = null;
        item.technicianName = null;
        if (item.status === 'Assigned') item.status = 'Scheduled';
      }
    }

    item.updatedBy = userId || null;
    item.updatedDate = unixSeconds();

    const saved = await this.reqRepo.save(item);
    return this.getById(organizationId, saved.serviceRequestId);
  }

  async assignTechnician(
    organizationId: string,
    serviceRequestId: string,
    input: AssignTechnicianInput,
    userId?: string | null
  ): Promise<CustomerServiceRequestDto> {
    const savedId = await dbConfig.transaction(async (manager: EntityManager) => {
      const item = await manager.getRepository(CustomerServiceRequest).findOne({
        where: { organizationId, serviceRequestId, isDeleted: false },
      });
      if (!item) {
        throw new ApiError('ServiceRequest.assignTechnician', 'Service request not found');
      }

      const staff = await manager.getRepository(StaffMember).findOne({
        where: {
          organizationId,
          staffMemberId: input.technicianId,
          isActive: true,
          isDeleted: false,
        },
      });
      if (!staff) {
        throw new ApiError(
          'ServiceRequest.assignTechnician',
          'Staff member / technician not found, inactive, or deleted'
        );
      }
      const techName = input.technicianName || staff.name;

      item.technicianId = input.technicianId;
      item.technicianName = techName;
      if (item.status === 'Scheduled') {
        item.status = 'Assigned';
      }
      item.updatedBy = userId || null;
      item.updatedDate = unixSeconds();

      const saved = await manager.getRepository(CustomerServiceRequest).save(item);
      return saved.serviceRequestId;
    });

    return this.getById(organizationId, savedId);
  }

  async updateStatus(
    organizationId: string,
    serviceRequestId: string,
    input: UpdateStatusInput,
    userId?: string | null
  ): Promise<CustomerServiceRequestDto> {
    const savedId = await dbConfig.transaction(async (manager: EntityManager) => {
      const item = await manager.getRepository(CustomerServiceRequest).findOne({
        where: { organizationId, serviceRequestId, isDeleted: false },
      });
      if (!item) {
        throw new ApiError('ServiceRequest.updateStatus', 'Service request not found');
      }

      if (item.status !== input.status) {
        const allowed = ALLOWED_STATUS_TRANSITIONS[item.status] || [];
        if (!allowed.includes(input.status)) {
          throw new ApiError(
            'ServiceRequest.updateStatus',
            `Invalid status transition from '${item.status}' to '${input.status}'. Allowed transitions: ${allowed.length > 0 ? allowed.join(', ') : 'none (terminal state)'}`
          );
        }
      }

      const todayStr = new Date().toISOString().slice(0, 10);
      item.status = input.status;

      if (input.status === 'In Progress') {
        item.startedDate = input.startedDate || todayStr;
      } else if (input.status === 'Completed') {
        item.completedDate = input.completedDate || todayStr;
        item.completedBy = input.completedBy || item.technicianName || 'Technician';
        if (input.completionNotes) item.completionNotes = input.completionNotes;
      } else if (input.status === 'Cancelled') {
        item.cancellationReason = input.cancellationReason || 'Cancelled by agent';
      }

      item.updatedBy = userId || null;
      item.updatedDate = unixSeconds();

      const saved = await manager.getRepository(CustomerServiceRequest).save(item);
      return saved.serviceRequestId;
    });

    return this.getById(organizationId, savedId);
  }

  async softDelete(
    organizationId: string,
    serviceRequestId: string,
    userId?: string | null
  ): Promise<{ success: boolean }> {
    return dbConfig.transaction(async (manager: EntityManager) => {
      const item = await manager.getRepository(CustomerServiceRequest).findOne({
        where: { organizationId, serviceRequestId, isDeleted: false },
      });
      if (!item) {
        throw new ApiError('ServiceRequest.delete', 'Service request not found');
      }

      item.isDeleted = true;
      item.updatedBy = userId || null;
      item.updatedDate = unixSeconds();
      await manager.getRepository(CustomerServiceRequest).save(item);

      return { success: true };
    });
  }

  private toDto(
    entity: CustomerServiceRequest,
    customer?: Customer,
    product?: CustomerProduct
  ): CustomerServiceRequestDto {
    return {
      serviceRequestId: entity.serviceRequestId,
      organizationId: entity.organizationId,
      requestNumber: entity.requestNumber,
      customerId: entity.customerId,
      customerName: customer?.name || undefined,
      customerPhone: customer?.phone || null,
      customerProductId: entity.customerProductId,
      productName: product?.productName || undefined,
      brand: product?.brand || null,
      modelName: product?.modelName || null,
      serialNumber: product?.serialNumber || null,
      serviceCategory: entity.serviceCategory,
      serviceType: entity.serviceType,
      serviceLocation: entity.serviceLocation,
      scheduledDate: entity.scheduledDate,
      timeSlot: entity.timeSlot,
      priority: entity.priority,
      technicianId: entity.technicianId,
      technicianName: entity.technicianName,
      status: entity.status,
      complaintRemarks: entity.complaintRemarks,
      internalNotes: entity.internalNotes,
      startedDate: entity.startedDate,
      completedDate: entity.completedDate,
      completedBy: entity.completedBy,
      completionNotes: entity.completionNotes,
      cancellationReason: entity.cancellationReason,
      createdDate: Number(entity.createdDate),
      updatedDate: Number(entity.updatedDate),
    };
  }
}
