import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { CustomerWarrantyService } from '../../models/entities/customer-warranty-service';
import { StaffMember } from '../../models/entities/staff-member';
import { unixSeconds } from '../../utils/unix-time';
import { CustomerWarrantyRepository, parseDurationMonths } from './customer-warranty.repository';
import {
  AssignTechnicianInput,
  CancelServiceInput,
  CompleteServiceInput,
  CustomerWarrantyServiceDto,
  ListOrganizationWarrantiesQuery,
  ListWarrantyHistoryQuery,
  OrganizationWarrantiesResponseDto,
  ProductWarrantyDto,
  RescheduleServiceInput,
  StartServiceInput,
  WarrantyHistoryItemDto,
} from './customer-warranty.schema';

@Service()
export class CustomerWarrantyServiceClass {
  constructor(private readonly warrantyRepo: CustomerWarrantyRepository) {}

  /**
   * Retrieves all customer products with unified warranty summaries,
   * live Completed/Total service counters (e.g. 1/4), and their scheduled service cards.
   */
  async getWarrantiesByCustomer(
    organizationId: string,
    customerId: string,
    userId?: string | null
  ): Promise<ProductWarrantyDto[]> {
    const { products, servicesMap, entitlementMap, completedCountMap } =
      await this.warrantyRepo.findWarrantiesByCustomer(
        organizationId,
        customerId,
        userId
      );

    const todayStr = new Date().toISOString().slice(0, 10);

    const cpIdsForCat = products.map((p) => p.customerProductId);
    const productCategoryByCpId = new Map<string, string>();
    if (cpIdsForCat.length > 0 && dbConfig.isInitialized) {
      const catRows = (await dbConfig
        .query(
          `SELECT cp.customer_product_id AS "customerProductId", pc.name AS "categoryName"
           FROM customer_products cp
           LEFT JOIN products p ON p.product_id = cp.product_id
           INNER JOIN product_categories pc ON pc.product_category_id = COALESCE(cp.category_id, p.category_id)
           WHERE cp.organization_id = $1 AND cp.customer_product_id = ANY($2::uuid[])`,
          [organizationId, cpIdsForCat],
        )
        .catch(() => [])) as Array<{ customerProductId: string; categoryName: string | null }>;
      for (const r of catRows) {
        if (r.customerProductId && r.categoryName) {
          productCategoryByCpId.set(r.customerProductId, r.categoryName);
        }
      }
    }

    const warrantyDtos: ProductWarrantyDto[] = [];

    for (const cp of products) {
      const services = servicesMap.get(cp.customerProductId) || [];
      const declaredVisits = entitlementMap.get(cp.customerProductId) ?? 0;
      const totalServices = Math.max(services.length, declaredVisits);
      const legacyCompleted = services.filter((s) => s.status === 'Completed').length;
      const requestCompleted = completedCountMap.get(cp.customerProductId) ?? 0;
      const completedServices = Math.max(legacyCompleted, requestCompleted);
      const servicesRatio = `${completedServices}/${totalServices}`;

      const tlNorm = (cp.warrantyTimeline || '').trim().toLowerCase();
      const isExplicitNoWarranty =
        tlNorm === 'none' ||
        tlNorm === 'no warranty' ||
        tlNorm === '0' ||
        tlNorm === '0 months' ||
        (!cp.warrantyTimeline && !cp.warrantyStartDate && !cp.warrantyEndDate);

      // Do NOT include products with no warranty in the warranty coverage API
      if (isExplicitNoWarranty) {
        continue;
      }

      const startDate = cp.warrantyStartDate || cp.purchaseDate || todayStr;

      // Calculate end date if not explicitly recorded
      let endDate = cp.warrantyEndDate;
      if (!endDate) {
        const start = new Date(startDate);
        const addMonths = parseDurationMonths(cp.warrantyTimeline) || 12;
        start.setMonth(start.getMonth() + addMonths);
        endDate = !isNaN(start.getTime()) ? start.toISOString().slice(0, 10) : todayStr;
      }

      // Compute status: Active vs Expired vs Expiring Soon
      let status: 'Active' | 'Expired' | 'Expiring Soon' | 'No Warranty' = 'Active';
      if (todayStr > endDate) {
        status = 'Expired';
      } else {
        const dEnd = new Date(endDate).getTime();
        const dToday = new Date(todayStr).getTime();
        const diffDays = Math.ceil((dEnd - dToday) / (1000 * 60 * 60 * 24));
        if (diffDays <= 30 && diffDays >= 0) {
          status = 'Expiring Soon';
        }
      }

      warrantyDtos.push({
        customerProductId: cp.customerProductId,
        productId: cp.productId ?? null,
        productName: cp.productName,
        productCategoryName: productCategoryByCpId.get(cp.customerProductId) ?? null,
        brand: cp.brand ?? null,
        modelName: cp.modelName ?? null,
        sku: cp.sku ?? null,
        serialNumber: cp.serialNumber ?? null,
        invoiceNumber: cp.invoiceNumber ?? null,
        purchaseDate: cp.purchaseDate ?? null,
        warrantyPeriod: cp.warrantyTimeline || (totalServices > 0 ? '1 Year' : 'No Warranty'),
        startDate,
        endDate,
        totalServices,
        completedServices,
        servicesRatio,
        status,
        services: services.map((s) => this.toServiceDto(s)),
      });
    }

    return warrantyDtos;
  }

  /**
   * Retrieves individual services for a specific customer product.
   */
  async getServicesByProduct(
    organizationId: string,
    customerProductId: string
  ): Promise<CustomerWarrantyServiceDto[]> {
    const services = await this.warrantyRepo.findServicesByProduct(organizationId, customerProductId);
    return services.map((s) => this.toServiceDto(s));
  }

  /**
   * Consolidated service history across all customer products with filtering.
   */
  async getHistoryByCustomer(
    organizationId: string,
    customerId: string,
    query: ListWarrantyHistoryQuery
  ): Promise<WarrantyHistoryItemDto[]> {
    const { rows, productMap } = await this.warrantyRepo.findHistoryByCustomer(
      organizationId,
      customerId,
      query
    );

    return rows.map((s) => {
      const prod = productMap.get(s.customerProductId);
      return {
        customerWarrantyServiceId: s.customerWarrantyServiceId,
        serviceNumber: s.serviceNumber,
        sequenceNumber: s.sequenceNumber,
        customerProductId: s.customerProductId,
        productName: prod ? prod.productName : 'Equipment Asset',
        serialNumber: prod ? prod.serialNumber : null,
        serviceType: s.serviceType,
        coverage: s.coverage,
        scheduledDate: s.scheduledDate,
        serviceDate: s.completedDate || s.scheduledDate,
        technicianId: s.technicianId,
        technicianName: s.technicianName,
        status: s.status,
        completedDate: s.completedDate,
        completedBy: s.completedBy,
        completionNotes: s.completionNotes,
      };
    });
  }

  /**
   * Assigns a technician to a scheduled service.
   */
  async assignTechnician(
    organizationId: string,
    serviceId: string,
    input: AssignTechnicianInput,
    userId?: string | null
  ): Promise<CustomerWarrantyServiceDto> {
    const service = await this.warrantyRepo.findById(organizationId, serviceId);
    if (!service) {
      throw new ApiError('WarrantyService.assign', 'Warranty service not found');
    }

    if (service.status === 'Completed') {
      throw new ApiError('WarrantyService.assign', 'Cannot reassign a completed service');
    }

    let techName = input.technicianName;
    if (!techName) {
      const staff = await dbConfig.getRepository(StaffMember).findOne({
        where: { organizationId, staffMemberId: input.technicianId },
      });
      techName = staff ? staff.name : 'Assigned Technician';
    }

    service.technicianId = input.technicianId;
    service.technicianName = techName;
    service.status = 'Assigned';
    service.updatedBy = userId ?? null;
    service.updatedDate = unixSeconds();

    const saved = await this.warrantyRepo.save(service);
    return this.toServiceDto(saved);
  }

  /**
   * Reschedules service date.
   */
  async rescheduleService(
    organizationId: string,
    serviceId: string,
    input: RescheduleServiceInput,
    userId?: string | null
  ): Promise<CustomerWarrantyServiceDto> {
    const service = await this.warrantyRepo.findById(organizationId, serviceId);
    if (!service) {
      throw new ApiError('WarrantyService.reschedule', 'Warranty service not found');
    }

    if (service.status === 'Completed') {
      throw new ApiError('WarrantyService.reschedule', 'Cannot reschedule a completed service');
    }

    service.scheduledDate = input.scheduledDate;
    service.updatedBy = userId ?? null;
    service.updatedDate = unixSeconds();

    const saved = await this.warrantyRepo.save(service);
    return this.toServiceDto(saved);
  }

  /**
   * Starts a service (transitions to In Progress).
   */
  async startService(
    organizationId: string,
    serviceId: string,
    input: StartServiceInput,
    userId?: string | null
  ): Promise<CustomerWarrantyServiceDto> {
    const service = await this.warrantyRepo.findById(organizationId, serviceId);
    if (!service) {
      throw new ApiError('WarrantyService.start', 'Warranty service not found');
    }

    if (service.status === 'Completed') {
      throw new ApiError('WarrantyService.start', 'Service is already completed');
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    service.status = 'In Progress';
    service.startedDate = input.startedDate || todayStr;
    service.updatedBy = userId ?? null;
    service.updatedDate = unixSeconds();

    const saved = await this.warrantyRepo.save(service);
    return this.toServiceDto(saved);
  }

  /**
   * Finalizes a service visit.
   * Enforces strict duplicate completion prevention.
   */
  async completeService(
    organizationId: string,
    serviceId: string,
    input: CompleteServiceInput,
    userId?: string | null
  ): Promise<CustomerWarrantyServiceDto> {
    const service = await this.warrantyRepo.findById(organizationId, serviceId);
    if (!service) {
      throw new ApiError('WarrantyService.complete', 'Warranty service not found');
    }

    if (service.status === 'Completed') {
      throw new ApiError('WarrantyService.complete', 'This warranty service is already completed');
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    service.status = 'Completed';
    service.completedDate = input.completedDate || todayStr;
    service.completedBy = input.completedBy || service.technicianName || 'Service Technician';
    service.completionNotes = input.completionNotes || service.completionNotes;
    service.updatedBy = userId ?? null;
    service.updatedDate = unixSeconds();

    const saved = await this.warrantyRepo.save(service);
    return this.toServiceDto(saved);
  }

  /**
   * Cancels a service visit with recorded reason.
   */
  async cancelService(
    organizationId: string,
    serviceId: string,
    input: CancelServiceInput,
    userId?: string | null
  ): Promise<CustomerWarrantyServiceDto> {
    const service = await this.warrantyRepo.findById(organizationId, serviceId);
    if (!service) {
      throw new ApiError('WarrantyService.cancel', 'Warranty service not found');
    }

    if (service.status === 'Completed') {
      throw new ApiError('WarrantyService.cancel', 'Cannot cancel a completed service');
    }

    service.status = 'Cancelled';
    service.cancellationReason = input.cancellationReason;
    service.updatedBy = userId ?? null;
    service.updatedDate = unixSeconds();

    const saved = await this.warrantyRepo.save(service);
    return this.toServiceDto(saved);
  }

  /**
   * Retrieves organization-wide customer warranty records with summary stats,
   * live service ratios, and linked customer details.
   */
  async getOrganizationWarranties(
    organizationId: string,
    query: ListOrganizationWarrantiesQuery
  ): Promise<OrganizationWarrantiesResponseDto> {
    return this.warrantyRepo.findOrganizationWarranties(organizationId, query);
  }

  private toServiceDto(s: CustomerWarrantyService): CustomerWarrantyServiceDto {
    return {
      customerWarrantyServiceId: s.customerWarrantyServiceId,
      organizationId: s.organizationId,
      customerId: s.customerId,
      customerProductId: s.customerProductId,
      serviceNumber: s.serviceNumber,
      sequenceNumber: s.sequenceNumber,
      serviceType: s.serviceType,
      coverage: s.coverage,
      scheduledDate: s.scheduledDate,
      technicianId: s.technicianId,
      technicianName: s.technicianName,
      status: s.status,
      startedDate: s.startedDate,
      completedDate: s.completedDate,
      completedBy: s.completedBy,
      completionNotes: s.completionNotes,
      cancellationReason: s.cancellationReason,
      serviceRequestId: s.serviceRequestId ?? null,
      invoiceId: s.invoiceId ?? null,
      invoiceNumber: s.invoiceNumber ?? null,
      createdDate: Number(s.createdDate),
      updatedDate: Number(s.updatedDate),
    };
  }
}

