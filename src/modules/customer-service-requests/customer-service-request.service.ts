import { Service } from 'typedi';
import { In, Repository } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { Customer } from '../../models/entities/customer';
import { CustomerProduct } from '../../models/entities/customer-product';
import { StaffMember } from '../../models/entities/staff-member';
import { unixSeconds } from '../../utils/unix-time';
import {
  AssignTechnicianInput,
  CreateServiceRequestInput,
  CustomerServiceRequestDto,
  ListCustomerServiceRequestsResponseDto,
  UpdateServiceRequestInput,
  UpdateStatusInput,
} from './customer-service-request.schema';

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

  async create(
    organizationId: string,
    input: CreateServiceRequestInput,
    userId?: string | null
  ): Promise<CustomerServiceRequestDto> {
    // 1. Validate Customer
    const customer = await this.customerRepo.findOne({
      where: { organizationId, customerId: input.customerId, isDeleted: false },
    });
    if (!customer) {
      throw new ApiError('ServiceRequest.create', 'Customer not found or not in this organization');
    }

    // 2. Validate Customer Product
    const product = await this.productRepo.findOne({
      where: { organizationId, customerProductId: input.customerProductId, isDeleted: false },
    });
    if (!product) {
      throw new ApiError('ServiceRequest.create', 'Customer product not found');
    }

    // 3. Resolve Technician Name if technicianId provided
    let techName: string | null = input.technicianName || null;
    if (input.technicianId) {
      const staff = await this.staffRepo.findOne({
        where: { organizationId, staffMemberId: input.technicianId },
      });
      if (staff) {
        techName = staff.name;
      }
    }

    // 4. Generate unique Request Number
    const now = unixSeconds();
    let requestNumber = `SR-${Math.floor(10000 + Math.random() * 90000)}`;
    for (let attempt = 0; attempt < 5; attempt++) {
      const existing = await this.reqRepo.findOne({
        where: { organizationId, requestNumber },
      });
      if (!existing) break;
      requestNumber = `SR-${Math.floor(10000 + Math.random() * 90000)}`;
    }

    const initialStatus = input.technicianId ? 'Assigned' : 'Scheduled';

    const entity = this.reqRepo.create({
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

    const saved = await this.reqRepo.save(entity);

    return this.toDto(saved, customer, product);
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
    const productIds = Array.from(new Set(items.map((i) => i.customerProductId)));

    const [customers, products] = await Promise.all([
      this.customerRepo.find({ where: { organizationId, customerId: In(customerIds) } }),
      this.productRepo.find({ where: { organizationId, customerProductId: In(productIds) } }),
    ]);

    const custMap = new Map(customers.map((c) => [c.customerId, c]));
    const prodMap = new Map(products.map((p) => [p.customerProductId, p]));

    const dtos = items.map((item) =>
      this.toDto(item, custMap.get(item.customerId), prodMap.get(item.customerProductId))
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

    const productIds = Array.from(new Set(items.map((i) => i.customerProductId)));
    const [customer, products] = await Promise.all([
      this.customerRepo.findOne({ where: { organizationId, customerId } }),
      productIds.length > 0
        ? this.productRepo.find({ where: { organizationId, customerProductId: In(productIds) } })
        : [],
    ]);

    const prodMap = new Map(products.map((p) => [p.customerProductId, p]));

    return items.map((item) => this.toDto(item, customer || undefined, prodMap.get(item.customerProductId)));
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
      this.productRepo.findOne({ where: { organizationId, customerProductId: item.customerProductId } }),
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
      item.technicianId = input.technicianId;
      if (input.technicianId) {
        const staff = await this.staffRepo.findOne({
          where: { organizationId, staffMemberId: input.technicianId },
        });
        item.technicianName = input.technicianName || staff?.name || 'Technician';
        if (item.status === 'Scheduled') item.status = 'Assigned';
      } else {
        item.technicianName = null;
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
    const item = await this.reqRepo.findOne({
      where: { organizationId, serviceRequestId, isDeleted: false },
    });
    if (!item) {
      throw new ApiError('ServiceRequest.assignTechnician', 'Service request not found');
    }

    const staff = await this.staffRepo.findOne({
      where: { organizationId, staffMemberId: input.technicianId },
    });
    const techName = input.technicianName || staff?.name || 'Technician';

    item.technicianId = input.technicianId;
    item.technicianName = techName;
    if (item.status === 'Scheduled') {
      item.status = 'Assigned';
    }
    item.updatedBy = userId || null;
    item.updatedDate = unixSeconds();

    const saved = await this.reqRepo.save(item);
    return this.getById(organizationId, saved.serviceRequestId);
  }

  async updateStatus(
    organizationId: string,
    serviceRequestId: string,
    input: UpdateStatusInput,
    userId?: string | null
  ): Promise<CustomerServiceRequestDto> {
    const item = await this.reqRepo.findOne({
      where: { organizationId, serviceRequestId, isDeleted: false },
    });
    if (!item) {
      throw new ApiError('ServiceRequest.updateStatus', 'Service request not found');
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

    const saved = await this.reqRepo.save(item);
    return this.getById(organizationId, saved.serviceRequestId);
  }

  async softDelete(
    organizationId: string,
    serviceRequestId: string,
    userId?: string | null
  ): Promise<{ success: boolean }> {
    const item = await this.reqRepo.findOne({
      where: { organizationId, serviceRequestId, isDeleted: false },
    });
    if (!item) {
      throw new ApiError('ServiceRequest.delete', 'Service request not found');
    }

    item.isDeleted = true;
    item.updatedBy = userId || null;
    item.updatedDate = unixSeconds();
    await this.reqRepo.save(item);

    return { success: true };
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
