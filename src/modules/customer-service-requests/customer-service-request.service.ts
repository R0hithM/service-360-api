import { Service, Container } from 'typedi';
import { StaffNotificationService } from '../staff-portal/staff-notifications.service';
import { EntityManager, In, IsNull, Repository } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { MediaService } from '../media/media.service';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { ServiceRequestAuditLog } from '../../models/entities/service-request-audit-log';
import { toIstIsoDateStr } from '../customer-products/customer-product.service';
import { Customer } from '../../models/entities/customer';
import { CustomerAmcContract } from '../../models/entities/customer-amc-contract';
import { AmcServiceVisit } from '../../models/entities/amc-service-visit';
import { CustomerWarrantyService } from '../../models/entities/customer-warranty-service';
import { CustomerProduct } from '../../models/entities/customer-product';
import { StaffMember } from '../../models/entities/staff-member';
import { StaffSparePart } from '../../models/entities/staff-spare-part';
import { StaffSpareTransfer } from '../../models/entities/staff-spare-transfer';
import { resolveClosureHandoverSplit } from '../../utils/handover.utils';
import { SparePart } from '../../models/entities/spare-part';
import { InventoryTransaction } from '../../models/entities/inventory-transaction';
import { CustomerSparePart } from '../../models/entities/customer-spare-part';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { DuePayment } from '../../models/entities/due-payment';
import { Expense } from '../../models/entities/expense';
import { Complaint } from '../../models/entities/complaint';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { unixSeconds } from '../../utils/unix-time';
import { assertWithinEditWindow } from '../../utils/edit-window';
import { getSchedulePeriodDates } from '../../utils/date';
import {
  AssignTechnicianInput,
  CompleteAndCloseServiceRequestInput,
  CompleteAndCloseUsedPartInput,
  CreateServiceRequestInput,
  CustomerServiceRequestDto,
  CustomerServiceRequestStats,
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

  private async allocateNextSequence(
    manager: EntityManager,
    organizationId: string,
    masterTable: string,
    codePrefix: string,
    startNumber: number,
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
        lastNumber: startNumber,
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

  private async allocateNextRequestNumber(
    manager: EntityManager,
    organizationId: string,
    now: number
  ): Promise<string> {
    return this.allocateNextSequence(manager, organizationId, 'customer_service_requests', 'SR-', 10000, now);
  }

  async create(
    organizationId: string,
    input: CreateServiceRequestInput,
    userId?: string | null
  ): Promise<CustomerServiceRequestDto> {
    return dbConfig.transaction(async (manager: EntityManager) => {
      const now = unixSeconds();

      // 1. Resolve / Validate Customer (Existing vs Shadow Guest)
      let customer: Customer | null = null;
      let effectiveCustomerId = input.customerId;

      if (!input.customerId) {
        const customerRepo = manager.getRepository(Customer);
        const phone = (input.customerPhone || '').trim();
        if (phone) {
          customer = await customerRepo.findOne({
            where: { organizationId, phone, isDeleted: false },
          });
        }
        if (!customer) {
          const custCode = await this.allocateNextSequence(manager, organizationId, 'customers', 'CUS', 1000, now);
          customer = customerRepo.create({
            organizationId,
            code: custCode,
            name: input.customerName?.trim() || 'Guest Customer',
            phone: phone || '0000000000',
            address: input.customerAddress?.trim() || input.serviceLocation,
            customerSegment: 'B2C',
            isGuest: true,
            status: 'Active',
            notes: 'Shadow Guest profile auto-created for Service Request',
            createdDate: now,
            updatedDate: now,
            createdBy: userId || null,
            updatedBy: userId || null,
          });
          customer = await customerRepo.save(customer);
        }
        effectiveCustomerId = customer.customerId;
      } else {
        customer = await manager.getRepository(Customer).findOne({
          where: { organizationId, customerId: input.customerId, isDeleted: false },
        });
        if (!customer) {
          throw new ApiError('ServiceRequest.create', 'Customer not found or not in this organization');
        }
      }

      // 2. Validate Customer Product & Verify Ownership Relationship if provided
      let product: CustomerProduct | null = null;
      if (input.customerProductId) {
        product = await manager.getRepository(CustomerProduct).findOne({
          where: { organizationId, customerProductId: input.customerProductId, isDeleted: false },
          lock: { mode: 'pessimistic_write' },
        });
        if (!product) {
          throw new ApiError('ServiceRequest.create', 'Customer product not found');
        }
        if (product.customerId !== effectiveCustomerId) {
          throw new ApiError(
            'ServiceRequest.create',
            'Customer product does not belong to the specified customer'
          );
        }

        const existingActive = await manager.getRepository(CustomerServiceRequest).findOne({
          where: [
            {
              organizationId,
              customerId: effectiveCustomerId!,
              customerProductId: input.customerProductId,
              status: In(['Scheduled', 'Assigned', 'In Progress']),
              isDeleted: false,
            },
            {
              organizationId,
              customerId: effectiveCustomerId!,
              customerProductId: input.customerProductId,
              status: 'Completed',
              approvalStatus: 'pending',
              isDeleted: false,
            },
          ],
          order: { createdDate: 'DESC' },
        });
        if (existingActive) {
          const displayStatus =
            existingActive.status === 'Completed' && existingActive.approvalStatus === 'pending'
              ? 'Pending Approval'
              : existingActive.status;
          throw new ApiError(
            'ServiceRequest.duplicateActive',
            `An active service (${existingActive.requestNumber}, status: ${displayStatus}) is already scheduled for this customer and product. Complete/close or cancel it before scheduling a new service.`,
            409
          );
        }

        const todayIso = toIstIsoDateStr(new Date());
        if (input.serviceType === 'AMC') {
          const contracts = await manager.getRepository(CustomerAmcContract).find({
            where: {
              organizationId,
              customerProductId: input.customerProductId,
              isDeleted: false,
            },
            order: { endDate: 'DESC' },
          });
          const activeAmc = contracts.find(
            (c) =>
              c.status !== 'Cancelled' &&
              (!c.startDate || c.startDate.slice(0, 10) <= todayIso) &&
              (!c.endDate || c.endDate.slice(0, 10) >= todayIso)
          );
          if (!activeAmc) {
            throw new ApiError(
              'ServiceRequest.create',
              'No active, non-expired AMC contract found for the selected product. Please schedule as Paid Service.'
            );
          }
        } else if (input.serviceType === 'Warranty') {
          let wEnd = product.warrantyEndDate ? product.warrantyEndDate.slice(0, 10) : null;
          if (!wEnd && product.warrantyStartDate && product.warrantyTimeline) {
            const tl = String(product.warrantyTimeline).toLowerCase().trim();
            if (tl !== 'none' && tl !== 'no warranty' && tl !== '0') {
              const yrMatch = tl.match(/(\d+)\s*(?:year|yr)/i);
              const moMatch = tl.match(/(\d+)\s*(?:month|mo)/i);
              const months = yrMatch ? Number(yrMatch[1]) * 12 : moMatch ? Number(moMatch[1]) : 0;
              if (months > 0) {
                const d = new Date(product.warrantyStartDate);
                if (!isNaN(d.getTime())) {
                  d.setMonth(d.getMonth() + months);
                  wEnd = d.toISOString().slice(0, 10);
                }
              }
            }
          }
          if (!wEnd || wEnd < todayIso) {
            throw new ApiError(
              'ServiceRequest.create',
              'Warranty for the selected product has expired or is not active. Please schedule as Paid Service.'
            );
          }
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
      const requestNumber = await this.allocateNextRequestNumber(manager, organizationId, now);

      const initialStatus = input.technicianId ? 'Assigned' : 'Scheduled';

      const entity = manager.getRepository(CustomerServiceRequest).create({
        organizationId,
        requestNumber,
        customerId: effectiveCustomerId!,
        customerType: input.customerType || 'Existing',
        customerProductId: input.customerProductId || null,
        productCategoryId: input.productCategoryId || product?.categoryId || null,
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

      let saved: CustomerServiceRequest;
      try {
        saved = await manager.getRepository(CustomerServiceRequest).save(entity);
      } catch (err: any) {
        const pgCode = err?.code ?? err?.driverError?.code;
        const constraint = err?.constraint ?? err?.driverError?.constraint;
        if (pgCode === '23505' && constraint === 'uq_csr_active_customer_product') {
          throw new ApiError(
            'ServiceRequest.duplicateActive',
            'An active service is already scheduled for this customer and product. Complete/close or cancel it before scheduling a new service.',
            409
          );
        }
        throw err;
      }

      await manager.getRepository(ServiceRequestAuditLog).save(
        manager.getRepository(ServiceRequestAuditLog).create({
          organizationId,
          serviceRequestId: saved.serviceRequestId,
          action: 'created',
          fromStatus: null,
          toStatus: saved.status,
          notes: `Created ${saved.serviceType} service request ${saved.requestNumber}`,
          actorUserId: userId || null,
          actorName: null,
          createdDate: saved.createdDate,
        })
      );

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
      technicianId?: string;
      search?: string;
      tab?: string;
      scheduledDate?: string;
      schedulePeriod?: string;
      page: number;
      limit: number;
    }
  ): Promise<ListCustomerServiceRequestsResponseDto> {
    const qb = this.reqRepo.createQueryBuilder('csr')
      .where('csr.organizationId = :organizationId', { organizationId })
      .andWhere('csr.isDeleted = false');

    if (opts.customerId) {
      qb.andWhere('csr.customerId = :customerId', { customerId: opts.customerId });
    }

    if (opts.technicianId) {
      qb.andWhere('csr.technicianId = :technicianId', { technicianId: opts.technicianId });
    }

    if (opts.status && opts.status !== 'All') {
      qb.andWhere('csr.status = :status', { status: opts.status });
    }

    if (opts.serviceType && opts.serviceType !== 'All') {
      qb.andWhere('csr.serviceType = :serviceType', { serviceType: opts.serviceType });
    }

    if (opts.priority && opts.priority !== 'All') {
      qb.andWhere('csr.priority = :priority', { priority: opts.priority });
    }

    if (opts.scheduledDate) {
      qb.andWhere('csr.scheduledDate = :scheduledDate', { scheduledDate: opts.scheduledDate });
    }

    const {
      todayStr,
      tomorrowStr,
      endOfWeekStr,
      nextWeekStartStr,
      nextWeekEndStr,
    } = getSchedulePeriodDates();

    if (opts.schedulePeriod && opts.schedulePeriod !== 'all') {
      if (opts.schedulePeriod === 'today') {
        qb.andWhere('csr.scheduledDate = :todayStr', { todayStr });
      } else if (opts.schedulePeriod === 'tomorrow') {
        qb.andWhere('csr.scheduledDate = :tomorrowStr', { tomorrowStr });
      } else if (opts.schedulePeriod === 'this_week') {
        qb.andWhere('csr.scheduledDate >= :todayStr AND csr.scheduledDate <= :endOfWeekStr', {
          todayStr,
          endOfWeekStr,
        });
      } else if (opts.schedulePeriod === 'next_week') {
        qb.andWhere('csr.scheduledDate >= :nextWeekStartStr AND csr.scheduledDate <= :nextWeekEndStr', {
          nextWeekStartStr,
          nextWeekEndStr,
        });
      } else if (opts.schedulePeriod === 'overdue') {
        qb.andWhere('csr.scheduledDate < :todayStr AND csr.status NOT IN (:...nonOverdue)', {
          todayStr,
          nonOverdue: ['Completed', 'Cancelled'],
        });
      }
    }

    if (opts.tab === 'unassigned') {
      qb.andWhere('(csr.technicianId IS NULL OR csr.status = :schedStatus)', { schedStatus: 'Scheduled' });
    } else if (opts.tab === 'assigned') {
      qb.andWhere('(csr.technicianId IS NOT NULL AND csr.status NOT IN (:...nonAssigned))', {
        nonAssigned: ['Scheduled', 'Cancelled'],
      });
    } else if (opts.tab === 'cancelled') {
      qb.andWhere('csr.status = :cancelledStatus', { cancelledStatus: 'Cancelled' });
    } else if (opts.tab === 'next_day_cancelled') {
      qb.andWhere('csr.status = :cancelledStatus AND csr.scheduledDate = :tomorrowDate', {
        cancelledStatus: 'Cancelled',
        tomorrowDate: tomorrowStr,
      });
    }

    if (opts.search?.trim()) {
      qb.leftJoin(Customer, 'c', 'c.customerId = csr.customerId');
      qb.andWhere(
        '(csr.requestNumber ILIKE :search OR csr.serviceCategory ILIKE :search OR csr.technicianName ILIKE :search OR csr.complaintRemarks ILIKE :search OR csr.priority ILIKE :search OR c.name ILIKE :search OR c.phone ILIKE :search)',
        { search: `%${opts.search.trim()}%` }
      );
    }

    qb.orderBy('csr.createdDate', 'DESC');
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

  async stats(organizationId: string): Promise<CustomerServiceRequestStats> {
    const {
      todayStr,
      tomorrowStr,
      endOfWeekStr,
      nextWeekStartStr,
      nextWeekEndStr,
    } = getSchedulePeriodDates();

    const qb = this.reqRepo
      .createQueryBuilder('csr')
      .where('csr.organizationId = :organizationId', { organizationId })
      .andWhere('csr.isDeleted = false')
      .setParameters({ todayStr, tomorrowStr, nextWeekStartStr, nextWeekEndStr });

    const raw = await qb
      .select([
        'COUNT(*)::int AS total',
        "COUNT(CASE WHEN csr.status = 'Scheduled' THEN 1 END)::int AS scheduled",
        "COUNT(CASE WHEN csr.status = 'Assigned' THEN 1 END)::int AS assigned",
        "COUNT(CASE WHEN csr.status = 'In Progress' THEN 1 END)::int AS in_progress",
        "COUNT(CASE WHEN csr.status = 'Completed' THEN 1 END)::int AS completed",
        "COUNT(CASE WHEN csr.status = 'Cancelled' THEN 1 END)::int AS cancelled",
        "COUNT(CASE WHEN csr.technicianId IS NULL OR csr.status = 'Scheduled' THEN 1 END)::int AS unassigned",
        "COUNT(CASE WHEN csr.serviceType = 'Warranty' THEN 1 END)::int AS warranty",
        "COUNT(CASE WHEN csr.serviceType = 'Out-of-Warranty' THEN 1 END)::int AS out_of_warranty",
        "COUNT(CASE WHEN csr.serviceType = 'AMC' THEN 1 END)::int AS amc",
        "COUNT(CASE WHEN csr.serviceType = 'Paid Service' THEN 1 END)::int AS paid_service",
        "COUNT(CASE WHEN csr.scheduledDate = :todayStr THEN 1 END)::int AS today_count",
        "COUNT(CASE WHEN csr.scheduledDate = :tomorrowStr THEN 1 END)::int AS tomorrow_count",
        "COUNT(CASE WHEN csr.scheduledDate >= :nextWeekStartStr AND csr.scheduledDate <= :nextWeekEndStr THEN 1 END)::int AS next_week_count",
        "COUNT(CASE WHEN csr.scheduledDate < :todayStr AND csr.status NOT IN ('Completed', 'Cancelled') THEN 1 END)::int AS overdue_count",
        "COUNT(CASE WHEN csr.status = 'Cancelled' AND csr.scheduledDate = :tomorrowStr THEN 1 END)::int AS next_day_cancelled_count",
      ])
      .getRawOne();

    return {
      total: Number(raw?.total || 0),
      scheduled: Number(raw?.scheduled || 0),
      assigned: Number(raw?.assigned || 0),
      inProgress: Number(raw?.in_progress || 0),
      completed: Number(raw?.completed || 0),
      cancelled: Number(raw?.cancelled || 0),
      unassigned: Number(raw?.unassigned || 0),
      byType: {
        warranty: Number(raw?.warranty || 0),
        outOfWarranty: Number(raw?.out_of_warranty || 0),
        amc: Number(raw?.amc || 0),
        paidService: Number(raw?.paid_service || 0),
      },
      todayCount: Number(raw?.today_count || 0),
      tomorrowCount: Number(raw?.tomorrow_count || 0),
      nextWeekCount: Number(raw?.next_week_count || 0),
      overdueCount: Number(raw?.overdue_count || 0),
      nextDayCancelledCount: Number(raw?.next_day_cancelled_count || 0),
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

    const catNameMap = new Map<string, string>();
    const cpIdsForCat = products.map((p) => p.customerProductId);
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
        .catch(() => [])) as Array<{ customerProductId: string; categoryName: string }>;
      for (const r of catRows) {
        if (r.customerProductId && r.categoryName) catNameMap.set(r.customerProductId, r.categoryName);
      }
    }

    return items.map((item) => {
      const prod = item.customerProductId ? prodMap.get(item.customerProductId) : undefined;
      return {
        ...this.toDto(item, customer || undefined, prod),
        productCategoryName: prod ? catNameMap.get(prod.customerProductId) ?? null : null,
      };
    });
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

    const mediaService = Container.get(MediaService);
    const safeListMedia = (entityType: 'service_request_start' | 'service_request_complete') =>
      dbConfig.isInitialized
        ? mediaService.list(organizationId, entityType, serviceRequestId).catch(() => [])
        : Promise.resolve([]);

    const [customer, product, startImages, completeImages, linkedComplaint] = await Promise.all([
      this.customerRepo.findOne({ where: { organizationId, customerId: item.customerId } }),
      item.customerProductId
        ? this.productRepo.findOne({ where: { organizationId, customerProductId: item.customerProductId } })
        : Promise.resolve(null),
      safeListMedia('service_request_start'),
      safeListMedia('service_request_complete'),
      dbConfig.isInitialized
        ? dbConfig
            .getRepository(Complaint)
            .findOne({
              where: { organizationId, serviceRequestId: item.serviceRequestId, isDeleted: false },
              order: { createdDate: 'DESC' },
            })
            .catch(() => null)
        : Promise.resolve(null),
    ]);

    let catalogMeta: { brandName: string | null; categoryName: string | null } | null = null;
    if (dbConfig.isInitialized && (product || item.productCategoryId)) {
      const metaRows = (await dbConfig.query(
        `SELECT
           b.name AS "brandName",
           pc.name AS "categoryName"
         FROM customer_service_requests csr
         LEFT JOIN customer_products cp ON cp.customer_product_id = csr.customer_product_id
         LEFT JOIN products p ON p.product_id = cp.product_id
         LEFT JOIN brands b ON b.brand_id = p.brand_id
         LEFT JOIN product_categories pc ON pc.product_category_id = COALESCE(csr.product_category_id, cp.category_id, p.category_id)
         WHERE csr.organization_id = $1 AND csr.service_request_id = $2
         LIMIT 1`,
        [organizationId, item.serviceRequestId],
      ).catch(() => [])) as Array<{ brandName: string | null; categoryName: string | null }>;
      if (metaRows.length > 0) {
        catalogMeta = metaRows[0];
      }
    }

    const baseDto = this.toDto(item, customer || undefined, product || undefined);
    const remarkCatMatch = !catalogMeta?.categoryName && item.complaintRemarks
      ? item.complaintRemarks.match(/Product Category:\s*([^\r\n]+)/i)
      : null;
    const resolvedCategoryName =
      catalogMeta?.categoryName || (remarkCatMatch ? remarkCatMatch[1].trim() || null : null);

    let nextServiceDate: string | null = item.nextServiceDate || null;
    if (!nextServiceDate && dbConfig.isInitialized) {
      const nsdRows = (await dbConfig
        .query(
          `SELECT new_date AS "newDate"
           FROM next_service_date_history
           WHERE organization_id = $1
             AND service_request_id = $2
           ORDER BY changed_at DESC
           LIMIT 1`,
          [organizationId, item.serviceRequestId],
        )
        .catch(() => [])) as Array<{ newDate: string | null }>;
      nextServiceDate = nsdRows[0]?.newDate || product?.nextServiceDate || null;
    } else if (!nextServiceDate) {
      nextServiceDate = product?.nextServiceDate || null;
    }

    return {
      ...baseDto,
      brand: baseDto.brand || catalogMeta?.brandName || null,
      serialNumber: baseDto.serialNumber || item.verifiedSerialCode || null,
      productCategoryName: resolvedCategoryName,
      complaintId: linkedComplaint?.complaintId ?? null,
      complaintNumber: linkedComplaint?.complaintNumber ?? null,
      nextServiceDate,
      startImages: startImages.map((m) => ({
        mediaId: m.mediaId,
        url: m.url,
        originalName: m.originalName,
      })),
      completeImages: completeImages.map((m) => ({
        mediaId: m.mediaId,
        url: m.url,
        originalName: m.originalName,
      })),
    };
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
    if (item.approvalStatus === 'approved' && item.status === 'Completed') {
      throw new ApiError(
        'ServiceRequest.update',
        'Approved service calls are permanently locked and cannot be edited',
        403
      );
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
    // Whether the technician actually changed (decides the push after commit).
    let technicianChanged = false;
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

      const prevStatus = item.status;
      technicianChanged =
        item.technicianId !== input.technicianId &&
        item.status !== 'Completed' &&
        item.status !== 'Cancelled';
      item.technicianId = input.technicianId;
      item.technicianName = techName;
      if (item.status === 'Scheduled') {
        item.status = 'Assigned';
      }
      item.updatedBy = userId || null;
      item.updatedDate = unixSeconds();

      const saved = await manager.getRepository(CustomerServiceRequest).save(item);
      await manager.getRepository(ServiceRequestAuditLog).save(
        manager.getRepository(ServiceRequestAuditLog).create({
          organizationId,
          serviceRequestId: saved.serviceRequestId,
          action: 'assigned',
          fromStatus: prevStatus,
          toStatus: saved.status,
          notes: `Assigned technician ${techName}`,
          actorUserId: userId || null,
          actorName: null,
          createdDate: saved.updatedDate,
        })
      );
      return saved.serviceRequestId;
    });

    const dto = await this.getById(organizationId, savedId);
    if (technicianChanged) {
      void StaffNotificationService.notifyAssigned({
        organizationId,
        technicianId: input.technicianId,
        actorUserId: userId ?? null,
        services: [
          {
            serviceRequestId: dto.serviceRequestId,
            requestNumber: dto.requestNumber,
            customerName: dto.customerName ?? null,
            productName: dto.productName ?? null,
            scheduledDate: dto.scheduledDate ?? null,
            timeSlot: dto.timeSlot ?? null,
          },
        ],
      });
    }
    return dto;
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

      const todayStr = toIstIsoDateStr(new Date());
      const prevStatus = item.status;
      item.status = input.status;

      if (input.status === 'In Progress') {
        item.startedDate = input.startedDate || todayStr;
      } else if (input.status === 'Completed') {
        item.completedDate = input.completedDate || todayStr;
        item.completedBy = input.completedBy || item.technicianName || 'Technician';
        if (input.completionNotes) item.completionNotes = input.completionNotes;
        item.approvalStatus = 'pending';
        if (!item.paymentStatus || item.paymentStatus === 'not_applicable') {
          item.paymentStatus = 'awaiting_approval';
        }
        if (item.serviceCategory === 'Installation' && item.customerProductId) {
          const cpRepo = manager.getRepository(CustomerProduct);
          const cp = await cpRepo.findOne({
            where: { organizationId, customerProductId: item.customerProductId, isDeleted: false },
          });
          if (cp) {
            cp.installationStatus = 'Completed';
            if (!cp.installationDate && item.completedDate) cp.installationDate = item.completedDate;
            const regDone = (cp.registrationStatus || (cp.serialNumber ? 'Completed' : 'Pending')) === 'Completed';
            cp.status = regDone ? 'Completed' : 'Pending Registration';
            cp.updatedBy = userId || null;
            cp.updatedDate = unixSeconds();
            await cpRepo.save(cp);
          }
        }
      } else if (input.status === 'Cancelled') {
        item.cancellationReason = input.cancellationReason || 'Cancelled by agent';
      }

      item.updatedBy = userId || null;
      item.updatedDate = unixSeconds();

      const saved = await manager.getRepository(CustomerServiceRequest).save(item);
      await manager.getRepository(ServiceRequestAuditLog).save(
        manager.getRepository(ServiceRequestAuditLog).create({
          organizationId,
          serviceRequestId: saved.serviceRequestId,
          action: input.status === 'Cancelled' ? 'cancelled' : 'status_updated',
          fromStatus: prevStatus,
          toStatus: saved.status,
          notes:
            input.status === 'Cancelled'
              ? item.cancellationReason
              : `Status updated from ${prevStatus} to ${saved.status}`,
          actorUserId: userId || null,
          actorName: null,
          createdDate: saved.updatedDate,
        })
      );
      return saved.serviceRequestId;
    });

    return this.getById(organizationId, savedId);
  }

  async completeAndClose(
    organizationId: string,
    serviceRequestId: string,
    input: CompleteAndCloseServiceRequestInput,
    userId?: string | null
  ): Promise<CustomerServiceRequestDto> {
    return this.executeClosure(organizationId, serviceRequestId, input, userId, false);
  }

  async updateClosure(
    organizationId: string,
    serviceRequestId: string,
    input: CompleteAndCloseServiceRequestInput,
    userId?: string | null
  ): Promise<CustomerServiceRequestDto> {
    return this.executeClosure(organizationId, serviceRequestId, input, userId, true);
  }

  private async executeClosure(
    organizationId: string,
    serviceRequestId: string,
    input: CompleteAndCloseServiceRequestInput,
    userId: string | null | undefined,
    isEdit: boolean
  ): Promise<CustomerServiceRequestDto> {
    const savedId = await dbConfig.transaction(async (manager: EntityManager) => {
      const now = unixSeconds();
      const todayStr = toIstIsoDateStr(new Date());

      // 1. Lock and load the service request row using pessimistic write lock (FOR UPDATE)
      const item = await manager.getRepository(CustomerServiceRequest).findOne({
        where: { organizationId, serviceRequestId, isDeleted: false },
        lock: { mode: 'pessimistic_write' },
      });
      if (!item) {
        throw new ApiError(
          isEdit ? 'ServiceRequest.updateClosure' : 'ServiceRequest.completeAndClose',
          'Service request not found'
        );
      }

      if (isEdit) {
        if (item.status !== 'Completed') {
          throw new ApiError(
            'ServiceRequest.updateClosure',
            'Only completed service requests can have their closure edited'
          );
        }
        if (item.approvalStatus === 'approved') {
          throw new ApiError(
            'ServiceRequest.updateClosure',
            'Approved service calls and their payment/spare-parts records are permanently locked and cannot be edited',
            403
          );
        }
        if (item.approvalStatus !== 'pending') {
          assertWithinEditWindow(
            'ServiceRequest.updateClosure',
            item.closureTimestamp ?? item.updatedDate ?? item.createdDate,
            'Service closures',
            now
          );
        }
      } else {
        if (item.status === 'Completed') {
          throw new ApiError('ServiceRequest.completeAndClose', 'Service request is already marked Completed');
        }
        if (item.status === 'Cancelled') {
          throw new ApiError('ServiceRequest.completeAndClose', 'Cannot complete a cancelled service request');
        }
      }

      // 2. Validate/Resolve Customer (including Shadow Guest support)
      let customer = await manager.getRepository(Customer).findOne({
        where: { organizationId, customerId: item.customerId, isDeleted: false },
      });

      if (!customer) {
        const customerRepo = manager.getRepository(Customer);
        const custCode = await this.allocateNextSequence(manager, organizationId, 'customers', 'CUS', 1000, now);
        customer = customerRepo.create({
          organizationId,
          code: custCode,
          name: 'Guest Customer',
          phone: '0000000000',
          address: item.serviceLocation || 'Customer Site',
          customerSegment: 'B2C',
          isGuest: true,
          status: 'Active',
          notes: `Shadow Guest customer auto-created for Service ${item.requestNumber}`,
          createdDate: now,
          updatedDate: now,
          createdBy: userId || null,
          updatedBy: userId || null,
        });
        customer = await customerRepo.save(customer);
        item.customerId = customer.customerId;
      }

      // Link selected product or guest equipment name if provided
      if (input.customerProductId && !item.customerProductId) {
        item.customerProductId = input.customerProductId;
      }
      if (input.guestEquipmentName?.trim()) {
        item.internalNotes = [item.internalNotes, `Equipment: ${input.guestEquipmentName.trim()}`]
          .filter(Boolean)
          .join(' • ');
      }

      // Allow updating serviceCategory and storing dynamic additional charges on closure
      if (input.serviceCategory && input.serviceCategory.trim()) {
        item.serviceCategory = input.serviceCategory.trim();
      }
      const normalizedAdditionalCharges = (input.additionalCharges || [])
        .map((c) => ({
          label: String(c.label || '').trim(),
          amount: Math.max(0, Number(c.amount) || 0),
        }))
        .filter((c) => c.label.length > 0);
      item.additionalCharges = normalizedAdditionalCharges;
      const additionalChargesTotal = normalizedAdditionalCharges.reduce(
        (sum, c) => sum + c.amount,
        0
      );

      // 3. Freeze authoritative spare-part rates & real GST rates from master catalog (never trust client-submitted unitPrice)
      const spareTaxRateById = new Map<string, number>();
      if (input.usedParts && input.usedParts.length > 0) {
        const spareRepoForPricing = manager.getRepository(SparePart);
        const spareIds = Array.from(new Set(input.usedParts.map((p) => p.sparePartId)));
        const masterSpares = await spareRepoForPricing.find({
          where: spareIds.map((id) => ({ organizationId, sparePartId: id })),
        });
        const masterSpareMap = new Map(masterSpares.map((s) => [s.sparePartId, s]));
        const taxIds = Array.from(
          new Set(masterSpares.map((s) => s.taxId).filter((id): id is string => Boolean(id))),
        );
        const taxRateMap = new Map<string, number>();
        if (taxIds.length > 0 && dbConfig.isInitialized) {
          const taxRows = (await manager.query(
            `SELECT tax_id, COALESCE(rate, 0)::numeric AS rate
             FROM taxes
             WHERE organization_id = $1 AND tax_id = ANY($2::uuid[])`,
            [organizationId, taxIds],
          )) as Array<{ tax_id: string; rate: string | number }>;
          for (const tr of taxRows) {
            const parsed = Number(tr.rate ?? 0);
            taxRateMap.set(tr.tax_id, Number.isFinite(parsed) && parsed > 0 ? parsed : 0);
          }
        }
        for (const p of input.usedParts) {
          const master = masterSpareMap.get(p.sparePartId);
          if (!master) {
            throw new ApiError(
              'ServiceRequest.completeAndClose',
              `Spare part not found in this organization: ${p.sparePartId}`,
              404,
            );
          }
          const sellPrice = Number(master.sellPrice ?? 0);
          const mrpPrice = Number(master.mrp ?? 0);
          p.unitPrice = sellPrice > 0 ? sellPrice : Math.max(0, mrpPrice);
          spareTaxRateById.set(
            p.sparePartId,
            master.taxId ? (taxRateMap.get(master.taxId) ?? 0) : 0,
          );
        }
      }

      // Compute Financial Breakdown
      const isFullCoverage = Boolean(input.isFullCoverage);
      const partsGrossSubtotal = (input.usedParts || []).reduce(
        (sum, p) => sum + p.quantity * p.unitPrice,
        0
      );
      const serviceGrossSubtotal =
        Math.max(0, input.labourFee || 0) +
        Math.max(0, input.diagnosticFee || 0) +
        Math.max(0, input.conveyanceFee || 0) +
        additionalChargesTotal;

      const partsSubtotal = isFullCoverage
        ? 0
        : (input.usedParts || []).reduce(
          (sum, p) => sum + (p.isCovered ? 0 : p.quantity * p.unitPrice),
          0
        );
      const serviceSubtotal = isFullCoverage ? 0 : serviceGrossSubtotal;
      const grossTotal = partsSubtotal + serviceSubtotal;
      const netTaxable = Math.max(0, grossTotal - Math.max(0, input.discountAmount || 0));

      // Calculate GST strictly from each non-covered spare part's real master tax_id -> taxes.rate
      // Labour / service fee and additional charges carry 0% GST.
      let taxAmount = 0;
      if (!isFullCoverage) {
        for (const p of input.usedParts || []) {
          if (p.isCovered) continue;
          const rate = spareTaxRateById.get(p.sparePartId) ?? 0;
          if (rate <= 0) continue;
          const lineGross = Math.max(0, p.quantity * p.unitPrice);
          taxAmount +=
            input.taxMode === 'included'
              ? lineGross - lineGross / (1 + rate / 100)
              : lineGross * (rate / 100);
        }
        taxAmount = Math.round(taxAmount * 100) / 100;
      }

      const grandTotal = isFullCoverage
        ? 0
        : input.taxMode === 'excluded'
          ? Math.round(netTaxable + taxAmount)
          : Math.round(netTaxable);

      const coveredPartsGross = (input.usedParts || []).reduce(
        (sum, p) => sum + (p.isCovered ? p.quantity * p.unitPrice : 0),
        0,
      );
      const fullCoverageExcludedTax =
        isFullCoverage && input.taxMode === 'excluded'
          ? (input.usedParts || []).reduce((sum, p) => {
              const rate = spareTaxRateById.get(p.sparePartId) ?? 0;
              if (rate <= 0) return sum;
              return sum + Math.max(0, p.quantity * p.unitPrice) * (rate / 100);
            }, 0)
          : 0;
      item.labourFee = Math.max(0, Number(input.labourFee) || 0);
      item.discountAmount = isFullCoverage ? 0 : Math.max(0, Number(input.discountAmount) || 0);
      item.taxAmount = taxAmount;
      item.taxMode = input.taxMode === 'excluded' ? 'excluded' : 'included';
      item.isFullCoverage = isFullCoverage;
      item.coverageWaiverAmount = isFullCoverage
        ? Math.round((partsGrossSubtotal + serviceGrossSubtotal + fullCoverageExcludedTax) * 100) / 100
        : Math.round(coveredPartsGross * 100) / 100;

      const customerPaid = isFullCoverage ? 0 : Math.max(0, input.customerPaidAmount || 0);
      const customerDue = Math.max(0, grandTotal - customerPaid);
      const isCashMode = input.customerPaymentMode === 'Cash';
      const cashHandedOver = isCashMode ? (isFullCoverage ? 0 : Math.max(0, input.cashHandedOver || 0)) : 0;
      const officeVerifiedCash = isCashMode
        ? isFullCoverage
          ? 0
          : input.officeVerifiedCash !== undefined && input.officeVerifiedCash !== null
            ? Math.max(0, input.officeVerifiedCash)
            : cashHandedOver
        : 0;
      if (isCashMode && !isFullCoverage) {
        if (cashHandedOver > customerPaid) {
          throw new ApiError(
            'CustomerServiceRequests.completeAndClose',
            `Cash handed over (₹${cashHandedOver.toLocaleString('en-IN')}) cannot exceed customer paid amount (₹${customerPaid.toLocaleString('en-IN')}).`,
          );
        }
        if (officeVerifiedCash > cashHandedOver) {
          throw new ApiError(
            'CustomerServiceRequests.completeAndClose',
            `Office verified cash (₹${officeVerifiedCash.toLocaleString('en-IN')}) cannot exceed cash handed over (₹${cashHandedOver.toLocaleString('en-IN')}).`,
          );
        }
      }
      // Total cash shortfall between what customer paid and what office actually received
      const totalCashShortfall = isCashMode ? Math.max(0, customerPaid - officeVerifiedCash) : 0;
      // Technician retention shortfall (e.g. advance taken before office handover)
      const technicianShortfall = isCashMode ? Math.max(0, customerPaid - cashHandedOver) : 0;

      // 4. Process Spare Parts Inventory Deductions
      const sspRepo = manager.getRepository(StaffSparePart);
      const sstRepo = manager.getRepository(StaffSpareTransfer);
      const spareRepo = manager.getRepository(SparePart);
      const invTxRepo = manager.getRepository(InventoryTransaction);
      const custSpareRepo = manager.getRepository(CustomerSparePart);

      const effectiveBillNo =
        input.manualBillNumber?.trim() ||
        item.manualBillNumber?.trim() ||
        (await this.allocateNextSequence(manager, organizationId, 'manual_bills', 'MB-', 10000, now));

      if (isEdit) {
        // Restore net consumed trunk & store stock from prior closure before re-applying new parts
        const priorTxs = await invTxRepo.find({
          where: {
            organizationId,
            referenceId: item.serviceRequestId,
            referenceType: 'customer_service_request',
            transactionType: In([
              'TRUNK_CONSUME',
              'TRUNK_EDIT_RESTORE',
              'SERVICE_CONSUME',
              'SERVICE_EDIT_RESTORE',
            ]),
          },
        });

        const netTrunkBySpare = new Map<string, number>();
        const netStoreBySpare = new Map<string, number>();
        for (const tx of priorTxs) {
          if (!tx.sparePartId) continue;
          if (tx.transactionType === 'TRUNK_CONSUME') {
            netTrunkBySpare.set(tx.sparePartId, (netTrunkBySpare.get(tx.sparePartId) || 0) + Number(tx.quantityOut || 0));
          } else if (tx.transactionType === 'TRUNK_EDIT_RESTORE') {
            netTrunkBySpare.set(tx.sparePartId, (netTrunkBySpare.get(tx.sparePartId) || 0) - Number(tx.quantityIn || 0));
          } else if (tx.transactionType === 'SERVICE_CONSUME') {
            netStoreBySpare.set(tx.sparePartId, (netStoreBySpare.get(tx.sparePartId) || 0) + Number(tx.quantityOut || 0));
          } else if (tx.transactionType === 'SERVICE_EDIT_RESTORE') {
            netStoreBySpare.set(tx.sparePartId, (netStoreBySpare.get(tx.sparePartId) || 0) - Number(tx.quantityIn || 0));
          }
        }

        for (const [sparePartId, qty] of netTrunkBySpare.entries()) {
          if (qty <= 0 || !item.technicianId) continue;
          const trunkItem = await sspRepo.findOne({
            where: { organizationId, staffMemberId: item.technicianId, sparePartId },
            lock: { mode: 'pessimistic_write' },
          });
          if (trunkItem) {
            const before = trunkItem.quantity;
            trunkItem.quantity += qty;
            trunkItem.updatedDate = now;
            trunkItem.updatedBy = userId || null;
            await sspRepo.save(trunkItem);

            await sstRepo.save(
              sstRepo.create({
                organizationId,
                staffMemberId: item.technicianId,
                sparePartId,
                transferType: 'RETURN',
                quantity: qty,
                sourceBalance: before,
                targetBalance: trunkItem.quantity,
                referenceId: item.serviceRequestId,
                notes: `Restored on closure edit for Service ${item.requestNumber}`,
                transferDate: now,
                createdBy: userId || null,
              })
            );
            await invTxRepo.save(
              invTxRepo.create({
                organizationId,
                sparePartId,
                referenceId: item.serviceRequestId,
                referenceType: 'customer_service_request',
                transactionType: 'TRUNK_EDIT_RESTORE',
                quantityIn: qty,
                quantityOut: 0,
                previousBalance: before,
                newBalance: trunkItem.quantity,
                remarks: `Trunk part restored on closure edit for Service ${item.requestNumber}`,
                createdBy: userId || null,
                transactionDate: now,
              })
            );
          }
        }

        for (const [sparePartId, qty] of netStoreBySpare.entries()) {
          if (qty <= 0) continue;
          const spare = await spareRepo.findOne({
            where: { organizationId, sparePartId },
            lock: { mode: 'pessimistic_write' },
          });
          if (spare) {
            const before = spare.stock;
            spare.stock += qty;
            spare.updatedDate = now;
            spare.updatedBy = userId || null;
            await spareRepo.save(spare);

            await invTxRepo.save(
              invTxRepo.create({
                organizationId,
                sparePartId,
                referenceId: item.serviceRequestId,
                referenceType: 'customer_service_request',
                transactionType: 'SERVICE_EDIT_RESTORE',
                quantityIn: qty,
                quantityOut: 0,
                previousBalance: before,
                newBalance: spare.stock,
                remarks: `Store stock restored on closure edit for Service ${item.requestNumber}`,
                createdBy: userId || null,
                transactionDate: now,
              })
            );
          }
        }

        const oldCustSpares = await custSpareRepo.find({
          where: {
            organizationId,
            serviceRequestId: item.serviceRequestId,
            sourceType: 'service_closure',
            isDeleted: false,
          },
        });
        for (const oldCs of oldCustSpares) {
          oldCs.isDeleted = true;
          oldCs.updatedDate = now;
          oldCs.updatedBy = userId || null;
          await custSpareRepo.save(oldCs);
        }
      }

      // 4. Two-Phase Spare Parts Processing
      // Phase 1: Pure Validation & Pessimistic Lock Acquisition (Zero Entity Mutations)
      interface ValidatedPartAllocation {
        part: CompleteAndCloseUsedPartInput;
        spare: SparePart;
        trunkItem: StaffSparePart | null;
        trunkBefore: number;
        trunkDeduct: number;
        storeDeduct: number;
        renewalMonths: number | null;
        computedDueDate: string | null;
      }

      const validatedAllocations: ValidatedPartAllocation[] = [];
      const requiredStoreQtyBySpareId = new Map<string, number>();

      if (input.usedParts && input.usedParts.length > 0) {
        // Pre-validate technician assignment if any part uses trunk
        const hasTrunkParts = input.usedParts.some((p) => p.source === 'trunk');
        if (hasTrunkParts && !item.technicianId) {
          throw new ApiError(
            'ServiceRequest.completeAndClose',
            'Cannot consume parts from technician trunk because no technician is assigned to this service request.'
          );
        }

        // Prevent double-deducting parts already recorded via Staff Spare Parts Handling ("Record Usage")
        // Net consumed = CONSUME minus any edit-restored RETURN entries linked to this serviceRequestId
        const alreadyConsumedBySpare = new Map<string, number>();
        const existingSrTransfers = await sstRepo.find({
          where: {
            organizationId,
            referenceId: item.serviceRequestId,
          },
          select: { sparePartId: true, transferType: true, quantity: true },
        });
        for (const tx of existingSrTransfers) {
          const prev = alreadyConsumedBySpare.get(tx.sparePartId) || 0;
          const q = Number(tx.quantity) || 0;
          if (tx.transferType === 'CONSUME') {
            alreadyConsumedBySpare.set(tx.sparePartId, prev + q);
          } else if (tx.transferType === 'RETURN') {
            alreadyConsumedBySpare.set(tx.sparePartId, Math.max(0, prev - q));
          }
        }

        // Lock & validate each spare part and trunk stock
        for (const part of input.usedParts) {
          if (part.quantity <= 0) {
            throw new ApiError(
              'ServiceRequest.completeAndClose',
              `Part quantity must be greater than zero for part: ${part.sparePartId}`
            );
          }

          // Lock the central SparePart row with pessimistic write lock (FOR UPDATE)
          const spare = await spareRepo.findOne({
            where: { organizationId, sparePartId: part.sparePartId },
            lock: { mode: 'pessimistic_write' },
          });
          if (!spare) {
            throw new ApiError(
              'ServiceRequest.completeAndClose',
              `Spare part not found: ${part.sparePartId}`
            );
          }

          // Compute remaining unrecorded quantity to deduct from trunk/store
          const preRecorded = alreadyConsumedBySpare.get(part.sparePartId) || 0;
          const offsetApplied = Math.min(preRecorded, part.quantity);
          if (offsetApplied > 0) {
            alreadyConsumedBySpare.set(part.sparePartId, preRecorded - offsetApplied);
          }
          const netQtyToDeduct = part.quantity - offsetApplied;

          let trunkItem: StaffSparePart | null = null;
          let trunkBefore = 0;
          let trunkDeduct = 0;
          let storeDeduct = 0;

          if (netQtyToDeduct <= 0) {
            trunkDeduct = 0;
            storeDeduct = 0;
          } else if (part.source === 'trunk') {
            // Lock the technician trunk stock row with pessimistic write lock (FOR UPDATE)
            trunkItem = await sspRepo.findOne({
              where: {
                organizationId,
                staffMemberId: item.technicianId!,
                sparePartId: part.sparePartId,
              },
              lock: { mode: 'pessimistic_write' },
            });

            trunkBefore = trunkItem ? trunkItem.quantity : 0;
            trunkDeduct = Math.min(trunkBefore, netQtyToDeduct);
            storeDeduct = netQtyToDeduct - trunkDeduct;
          } else {
            storeDeduct = netQtyToDeduct;
          }

          // Track cumulative store deduction per sparePartId (to handle duplicate parts or trunk excess)
          const currentStoreRequired = requiredStoreQtyBySpareId.get(part.sparePartId) || 0;
          requiredStoreQtyBySpareId.set(part.sparePartId, currentStoreRequired + storeDeduct);

          // Compute replacement due date upfront only when spare part defines a renewal interval
          const renewalMonths =
            spare.renewalType === 'None'
              ? null
              : spare.renewalMonths && spare.renewalMonths > 0
                ? spare.renewalMonths
                : null;
          let computedDueDate: string | null = null;
          if (renewalMonths && renewalMonths > 0) {
            const saleDateStr = input.billDate || todayStr;
            const saleDateObj = new Date(saleDateStr);
            if (!isNaN(saleDateObj.getTime())) {
              saleDateObj.setMonth(saleDateObj.getMonth() + renewalMonths);
              computedDueDate = saleDateObj.toISOString().split('T')[0];
            }
          }

          validatedAllocations.push({
            part,
            spare,
            trunkItem,
            trunkBefore,
            trunkDeduct,
            storeDeduct,
            renewalMonths,
            computedDueDate,
          });
        }

        // Validate that store stock is sufficient for ALL cumulative store deductions before mutating any entity
        for (const allocation of validatedAllocations) {
          const totalStoreRequired = requiredStoreQtyBySpareId.get(allocation.spare.sparePartId) || 0;
          if (totalStoreRequired > allocation.spare.stock && !allocation.spare.negativeStockAllowed) {
            throw new ApiError(
              'ServiceRequest.completeAndClose',
              `Insufficient store stock for ${allocation.spare.name}. Required: ${totalStoreRequired}, available in store: ${allocation.spare.stock}.`
            );
          }
        }
      }

      // Phase 2: Mutation & Recording (executed only after 100% of validations pass)
      if (validatedAllocations.length > 0) {
        for (const allocation of validatedAllocations) {
          const { part, spare, trunkItem, trunkBefore, trunkDeduct, storeDeduct, renewalMonths, computedDueDate } = allocation;

          // 1. Mutate and save Trunk Stock if consumed
          if (trunkDeduct > 0 && trunkItem) {
            trunkItem.quantity -= trunkDeduct;
            trunkItem.updatedDate = now;
            trunkItem.updatedBy = userId || null;
            await sspRepo.save(trunkItem);

            // Record StaffSpareTransfer CONSUME log
            const transfer = sstRepo.create({
              organizationId,
              staffMemberId: item.technicianId!,
              sparePartId: part.sparePartId,
              transferType: 'CONSUME',
              quantity: trunkDeduct,
              sourceBalance: trunkBefore,
              targetBalance: trunkItem.quantity,
              referenceId: item.serviceRequestId,
              notes: `Installed during Service ${item.requestNumber} (Bill #${effectiveBillNo})`,
              transferDate: now,
              createdBy: userId || null,
            });
            await sstRepo.save(transfer);

            // Record InventoryTransaction for trunk consumption
            const invTx = invTxRepo.create({
              organizationId,
              sparePartId: part.sparePartId,
              referenceId: item.serviceRequestId,
              referenceType: 'customer_service_request',
              transactionType: 'TRUNK_CONSUME',
              quantityIn: 0,
              quantityOut: trunkDeduct,
              previousBalance: trunkBefore,
              newBalance: trunkItem.quantity,
              remarks: `Trunk part installed for Service ${item.requestNumber}`,
              createdBy: userId || null,
              transactionDate: now,
            });
            await invTxRepo.save(invTx);
          }

          // 2. Mutate and save Store Stock if consumed (either direct store or trunk excess)
          if (storeDeduct > 0) {
            const currentStockBefore = spare.stock;
            spare.stock -= storeDeduct;
            spare.updatedDate = now;
            spare.updatedBy = userId || null;
            await spareRepo.save(spare);

            const txType = part.source === 'trunk' ? 'SERVICE_CONSUME' : 'SERVICE_CONSUME';
            const remarks =
              part.source === 'trunk'
                ? `Store replenishment for service ${item.requestNumber} (excess of trunk)`
                : `Direct store part installed for Service ${item.requestNumber}`;

            const invTx = invTxRepo.create({
              organizationId,
              sparePartId: part.sparePartId,
              referenceId: item.serviceRequestId,
              referenceType: 'customer_service_request',
              transactionType: txType,
              quantityIn: 0,
              quantityOut: storeDeduct,
              previousBalance: currentStockBefore,
              newBalance: spare.stock,
              remarks,
              createdBy: userId || null,
              transactionDate: now,
            });
            await invTxRepo.save(invTx);
          }

          // 3. Register in customer_spare_parts for customer equipment history
          const isCoveredPart = isFullCoverage || Boolean(part.isCovered);
          const partGstRate = spareTaxRateById.get(part.sparePartId) ?? 0;
          const saleDateStr = input.billDate || todayStr;
          const custSpare = custSpareRepo.create({
            organizationId,
            customerId: item.customerId,
            customerType: item.customerType === 'Guest' ? 'Service Guest' : 'Onboarded',
            sourceType: 'service_closure',
            serviceRequestId: item.serviceRequestId,
            customerProductId: item.customerProductId || null,
            sparePartId: part.sparePartId,
            partName: part.name || spare.name,
            partCode: spare.code || null,
            sku: part.sku || spare.sku || null,
            partCategory: 'Service Replacement',
            quantity: part.quantity,
            unitPrice: part.unitPrice,
            totalPrice: part.quantity * part.unitPrice,
            isCovered: isCoveredPart,
            coverageType: isCoveredPart ? item.serviceType || 'AMC' : null,
            gstRate: partGstRate,
            hsnCode: spare.hsn || null,
            saleDate: saleDateStr,
            replacementDueDate: computedDueDate,
            warrantyMonths: renewalMonths,
            status: 'Installed',
            invoiceNumber: effectiveBillNo,
            technicianId: item.technicianId || null,
            technicianName: item.technicianName || null,
            mappingType: 'REPLACEMENT',
            notes: isCoveredPart
              ? `Replaced 100% free under ${item.serviceType || 'AMC / Warranty'}`
              : `Chargeable part for Service ${item.requestNumber}`,
            isDeleted: false,
            createdDate: now,
            updatedDate: now,
            createdBy: userId || null,
            updatedBy: userId || null,
          });
          await custSpareRepo.save(custSpare);
        }
      }

      // 5. Generate / Link Unified Invoice
      const invoiceRepo = manager.getRepository(Invoice);
      const paymentRepo = manager.getRepository(InvoicePayment);
      const dueRepo = manager.getRepository(DuePayment);

      let invoice =
        isEdit && item.invoiceId
          ? await invoiceRepo.findOne({
              where: { organizationId, invoiceId: item.invoiceId, isDeleted: false },
            })
          : null;
      if (!invoice && isEdit) {
        invoice = await invoiceRepo.findOne({
          where: {
            organizationId,
            sourceType: 'service_booking',
            sourceId: item.serviceRequestId,
            isDeleted: false,
          },
        });
      }
      if (!invoice) {
        invoice = await invoiceRepo.findOne({
          where: { organizationId, invoiceNumber: effectiveBillNo, isDeleted: false },
        });
      }

      const dueDateEpoch = input.expectedClearanceDate
        ? Math.floor(new Date(input.expectedClearanceDate).getTime() / 1000)
        : input.billDate
          ? Math.floor(new Date(input.billDate).getTime() / 1000)
          : now;
      const invoiceDateEpoch =
        input.billDate && input.billDate !== todayStr
          ? Math.floor(new Date(input.billDate).getTime() / 1000)
          : now;
      const computedSubtotal = isFullCoverage
        ? partsGrossSubtotal + serviceGrossSubtotal
        : partsSubtotal + serviceSubtotal;
      const additionalChargesSummary =
        normalizedAdditionalCharges.length > 0
          ? `Additional Charges: ${normalizedAdditionalCharges
              .map((c) => `${c.label} ₹${c.amount.toLocaleString('en-IN')}`)
              .join(', ')}`
          : '';
      const invoiceNotes = [
        `Service Request #${item.requestNumber}`,
        `Service: ${item.serviceCategory}`,
        additionalChargesSummary,
        `Verified by: ${input.verifiedBy}`,
        input.paymentTransactionRef ? `Ref: ${input.paymentTransactionRef}` : '',
        input.customerDueNotes ? `Due Notes: ${input.customerDueNotes}` : '',
      ]
        .filter(Boolean)
        .join(' • ');

      if (!invoice) {
        let invoiceStatus = 'Pending';
        if (grandTotal === 0 || customerDue === 0) invoiceStatus = 'Paid';
        else if (customerPaid > 0 && customerDue > 0) invoiceStatus = 'Partially Paid';

        invoice = invoiceRepo.create({
          organizationId,
          invoiceNumber: effectiveBillNo,
          customerId: item.customerId,
          customerName: customer.name,
          customerPhone: customer.phone || null,
          customerAddress: customer.address || item.serviceLocation || null,
          invoiceCategory: 'Service Booking',
          revenueStream: 'service',
          productCategoryId: item.productCategoryId ?? null,
          serviceType: item.serviceType,
          sourceType: 'service_booking',
          sourceId: item.serviceRequestId,
          invoiceDate: invoiceDateEpoch,
          dueDate: dueDateEpoch,
          subtotal: computedSubtotal,
          taxAmount,
          discountAmount: isFullCoverage ? 0 : Math.max(0, Number(input.discountAmount) || 0),
          grandTotal,
          amountPaid: customerPaid,
          balanceDue: customerDue,
          status: invoiceStatus,
          notes: invoiceNotes,
          createdDate: now,
          updatedDate: now,
          createdBy: userId || null,
          updatedBy: userId || null,
        });

        invoice = await invoiceRepo.save(invoice);

        // Record single Initial Payment entry (encode Cash + UPI handover split in mode/notes to avoid duplicate ledger rows)
        if (customerPaid > 0) {
          const initialPaymentDate =
            !input.billDate || input.billDate === todayStr ? now : invoiceDateEpoch;
          const { paymentMode: resolvedMode, notes: noteText } = resolveClosureHandoverSplit({
            customerPaymentMode: input.customerPaymentMode,
            customerPaid,
            cashHandedOver,
            handoverUpiAmount: input.handoverUpiAmount,
            requestNumber: item.requestNumber,
          });

          await paymentRepo.save(
            paymentRepo.create({
              organizationId,
              invoiceId: invoice.invoiceId,
              customerId: item.customerId,
              amount: customerPaid,
              paymentDate: initialPaymentDate,
              paymentMode: resolvedMode,
              referenceNo: input.paymentTransactionRef || null,
              paymentSource: 'service_closure',
              notes: noteText,
              createdDate: now,
              updatedDate: now,
              createdBy: userId || null,
              updatedBy: userId || null,
            })
          );
        }

        // Record in Due Payments table if outstanding balance exists
        if (customerDue > 0) {
          const duePayment = dueRepo.create({
            organizationId,
            invoiceId: invoice.invoiceId,
            customerId: item.customerId,
            customerName: customer.name,
            customerPhone: customer.phone || null,
            invoiceCategory: 'Service Booking',
            revenueStream: 'service',
            productCategoryId: item.productCategoryId ?? null,
            originalAmount: grandTotal,
            paidAmount: customerPaid,
            outstandingAmount: customerDue,
            dueDate: dueDateEpoch,
            status: customerPaid > 0 ? 'Partially Paid' : 'Pending',
            notes: input.customerDueNotes?.trim() || null,
            isDeleted: false,
            createdDate: now,
            updatedDate: now,
            createdBy: userId || null,
            updatedBy: userId || null,
          });
          await dueRepo.save(duePayment);
        }
      } else if (isEdit) {
        const allInvPayments = await paymentRepo.find({
          where: { organizationId, invoiceId: invoice.invoiceId, isReversed: false },
          order: { createdDate: 'ASC' },
        });
        const dueSettlementPayments = allInvPayments.filter(
          (p) => p.paymentSource === 'due_settlement' || Boolean(p.paymentTransactionId)
        );
        const initialPayments = allInvPayments.filter(
          (p) => p.paymentSource !== 'due_settlement' && !p.paymentTransactionId
        );
        const dueCollectedTotal = dueSettlementPayments.reduce(
          (sum, p) => sum + Number(p.amount || 0),
          0
        );
        const totalPaid = Math.min(grandTotal, customerPaid + dueCollectedTotal);
        const remainingDue = Math.max(0, grandTotal - totalPaid);
        let invoiceStatus = 'Pending';
        if (grandTotal === 0 || remainingDue === 0) invoiceStatus = 'Paid';
        else if (totalPaid > 0 && remainingDue > 0) invoiceStatus = 'Partially Paid';

        invoice.invoiceNumber = effectiveBillNo;
        invoice.invoiceDate = invoiceDateEpoch;
        invoice.dueDate = dueDateEpoch;
        invoice.revenueStream = 'service';
        invoice.productCategoryId = item.productCategoryId ?? invoice.productCategoryId ?? null;
        invoice.serviceType = item.serviceType;
        invoice.subtotal = computedSubtotal;
        invoice.taxAmount = taxAmount;
        invoice.discountAmount = isFullCoverage ? 0 : Math.max(0, Number(input.discountAmount) || 0);
        invoice.grandTotal = grandTotal;
        invoice.amountPaid = totalPaid;
        invoice.balanceDue = remainingDue;
        invoice.status = invoiceStatus;
        invoice.notes = invoiceNotes;
        invoice.updatedDate = now;
        invoice.updatedBy = userId || null;
        invoice = await invoiceRepo.save(invoice);

        const resolvedPaymentDate =
          !input.billDate || input.billDate === todayStr ? now : invoiceDateEpoch;
        const { paymentMode: resolvedModeEdit, notes: noteTextEdit } = resolveClosureHandoverSplit({
          customerPaymentMode: input.customerPaymentMode,
          customerPaid,
          cashHandedOver,
          handoverUpiAmount: input.handoverUpiAmount,
          requestNumber: item.requestNumber,
        });
        const desiredPayments: Array<{ mode: string; amount: number; notes: string }> =
          customerPaid > 0
            ? [
                {
                  mode: resolvedModeEdit,
                  amount: customerPaid,
                  notes: noteTextEdit,
                },
              ]
            : [];

        const billDateUnchanged = !input.billDate || input.billDate === item.billDate;
        for (let idx = 0; idx < Math.max(initialPayments.length, desiredPayments.length); idx += 1) {
          const existing = initialPayments[idx];
          const desired = desiredPayments[idx];
          if (existing && desired) {
            const existingWasMidnightUtc = Number(existing.paymentDate) % 86400 === 0;
            existing.amount = desired.amount;
            existing.paymentMode = desired.mode;
            existing.referenceNo = input.paymentTransactionRef || null;
            existing.paymentDate =
              billDateUnchanged && !existingWasMidnightUtc
                ? existing.paymentDate
                : resolvedPaymentDate;
            existing.paymentSource = 'service_closure';
            existing.notes = desired.notes;
            existing.updatedDate = now;
            existing.updatedBy = userId || null;
            await paymentRepo.save(existing);
          } else if (existing && !desired) {
            existing.isReversed = true;
            existing.updatedDate = now;
            existing.updatedBy = userId || null;
            await paymentRepo.save(existing);
          } else if (!existing && desired) {
            await paymentRepo.save(
              paymentRepo.create({
                organizationId,
                invoiceId: invoice.invoiceId,
                customerId: item.customerId,
                amount: desired.amount,
                paymentDate: resolvedPaymentDate,
                paymentMode: desired.mode,
                referenceNo: input.paymentTransactionRef || null,
                paymentSource: 'service_closure',
                notes: desired.notes,
                createdDate: now,
                updatedDate: now,
                createdBy: userId || null,
                updatedBy: userId || null,
              })
            );
          }
        }

        const existingDue = await dueRepo.findOne({
          where: { organizationId, invoiceId: invoice.invoiceId, isDeleted: false },
        });
        if (existingDue) {
          existingDue.originalAmount = grandTotal;
          existingDue.paidAmount = totalPaid;
          existingDue.outstandingAmount = remainingDue;
          existingDue.dueDate = dueDateEpoch;
          existingDue.status =
            remainingDue <= 0 ? 'Paid' : totalPaid > 0 ? 'Partially Paid' : 'Pending';
          existingDue.notes = input.customerDueNotes?.trim() || null;
          existingDue.updatedDate = now;
          existingDue.updatedBy = userId || null;
          await dueRepo.save(existingDue);
        } else if (remainingDue > 0) {
          await dueRepo.save(
            dueRepo.create({
              organizationId,
              invoiceId: invoice.invoiceId,
              customerId: item.customerId,
              customerName: customer.name,
              customerPhone: customer.phone || null,
              invoiceCategory: 'Service Booking',
              revenueStream: 'service',
              productCategoryId: item.productCategoryId ?? null,
              originalAmount: grandTotal,
              paidAmount: totalPaid,
              outstandingAmount: remainingDue,
              dueDate: dueDateEpoch,
              status: totalPaid > 0 ? 'Partially Paid' : 'Pending',
              notes: input.customerDueNotes?.trim() || null,
              isDeleted: false,
              createdDate: now,
              updatedDate: now,
              createdBy: userId || null,
              updatedBy: userId || null,
            })
          );
        }
      }

      // 6. Technician Cash Handover & Staff Settlement
      // Shortfalls remain tracked on the service request and enter Staff Pending Payments once approved.

      // 7. Prepare Complete Audit Narrative
      const closureNarrative = [
        `Service verified and closed by ${input.verifiedBy}.`,
        `Bill #${effectiveBillNo} (${input.billType === 'manual' ? 'Manual Paper Bill' : 'System Invoice'}), Total: ₹${grandTotal.toLocaleString('en-IN')}.`,
        input.usedParts && input.usedParts.length > 0
          ? `Parts Used: ${input.usedParts.map((p) => `${p.name || p.sku} x${p.quantity} (${p.source})`).join(', ')}.`
          : 'No replacement parts used.',
        `Customer Paid: ₹${customerPaid.toLocaleString('en-IN')} via ${input.customerPaymentMode}${input.paymentTransactionRef ? ` (Ref: ${input.paymentTransactionRef})` : ''}.`,
        customerDue > 0
          ? `Customer Outstanding Due: ₹${customerDue.toLocaleString('en-IN')} (Expected: ${input.expectedClearanceDate || 'N/A'}). Notes: ${input.customerDueNotes || 'None'}.`
          : 'Customer Account: Settled in Full.',
        isCashMode
          ? totalCashShortfall > 0
            ? `Cash Handover: Handed over ₹${cashHandedOver.toLocaleString('en-IN')}, Office Verified: ₹${officeVerifiedCash.toLocaleString('en-IN')} (Total Shortfall: ₹${totalCashShortfall.toLocaleString('en-IN')}, Reason: ${input.shortfallReason || 'Unspecified'}, Remarks: ${input.settlementRemarks || 'None'}).`
            : `Cash Handover: 100% matched (₹${officeVerifiedCash.toLocaleString('en-IN')} verified & received in office cash drawer).`
          : `Digital Payment Direct to Bank/UPI (Zero technician cash involvement).`,
        input.officeNotes ? `Office Remarks: ${input.officeNotes}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      // 8. Update Customer Service Request Status and Fields
      item.status = 'Completed';
      item.completedDate = isEdit && item.completedDate ? item.completedDate : todayStr;
      item.completedBy = input.verifiedBy;
      item.completionNotes = closureNarrative;
      item.invoiceId = invoice ? invoice.invoiceId : null;
      item.manualBillNumber = effectiveBillNo;
      item.billDate = input.billDate || todayStr;
      item.billScanUrl = input.billScanUrl || null;
      item.totalCharges = grandTotal;
      item.customerPaidAmount = invoice ? Number(invoice.amountPaid) : customerPaid;
      item.customerBalanceDue = invoice ? Number(invoice.balanceDue) : customerDue;
      item.paymentMode = input.customerPaymentMode || null;
      item.paymentReference = input.paymentTransactionRef || null;
      item.cashHandedOver = isCashMode ? cashHandedOver : null;
      item.officeVerifiedCash = isCashMode ? officeVerifiedCash : null;
      item.cashShortfall = isCashMode ? totalCashShortfall : null;
      item.shortfallReason = isCashMode && totalCashShortfall > 0 ? input.shortfallReason || null : null;
      item.shortfallSettlementNotes = isCashMode && totalCashShortfall > 0 ? input.settlementRemarks || null : null;
      item.closedBy = input.verifiedBy;
      item.closureTimestamp = now;
      if (input.barcodeVerified !== undefined) {
        item.barcodeVerified = Boolean(input.barcodeVerified);
        if (input.barcodeVerified) {
          item.barcodeVerifiedAt = now;
          item.barcodeVerificationMethod = 'manual_entry';
        }
      }
      if (input.verifiedSerialCode !== undefined) {
        item.verifiedSerialCode = input.verifiedSerialCode?.trim() || null;
      }
      const finalPaid = Number(item.customerPaidAmount || 0);
      const finalDue = Number(item.customerBalanceDue || 0);
      const verifiedHandover = isCashMode ? officeVerifiedCash : finalPaid;
      if (finalDue > 0) {
        item.paymentStatus = 'customer_unpaid';
        item.approvalStatus = 'pending';
      } else if (finalPaid > 0 && verifiedHandover < finalPaid) {
        item.paymentStatus = 'with_technician';
        item.approvalStatus = 'pending';
        item.collectedAt = now;
      } else if (finalPaid > 0) {
        item.approvalStatus = 'pending';
        item.collectedAt = item.collectedAt ?? now;
        if (!isCashMode) {
          item.paymentStatus = 'direct_office';
          item.directOfficeAmount = finalPaid;
        } else {
          item.paymentStatus = 'awaiting_approval';
        }
      } else {
        item.paymentStatus = 'awaiting_approval';
        item.approvalStatus = 'pending';
      }
      item.updatedBy = userId || null;
      item.updatedDate = now;

      const savedItem = await manager.getRepository(CustomerServiceRequest).save(item);
      await manager.getRepository(ServiceRequestAuditLog).save(
        manager.getRepository(ServiceRequestAuditLog).create({
          organizationId,
          serviceRequestId: savedItem.serviceRequestId,
          action: 'closed',
          fromStatus: null,
          toStatus: savedItem.status,
          notes: savedItem.completionNotes || 'Service request closed',
          actorUserId: userId || null,
          actorName: input.verifiedBy || null,
          createdDate: now,
        })
      );

      if (savedItem.serviceCategory === 'Installation' && savedItem.customerProductId) {
        const cpRepo = manager.getRepository(CustomerProduct);
        const cp = await cpRepo.findOne({
          where: { organizationId, customerProductId: savedItem.customerProductId, isDeleted: false },
        });
        if (cp) {
          cp.installationStatus = 'Completed';
          if (!cp.installationDate && savedItem.completedDate) cp.installationDate = savedItem.completedDate;
          const regDone = (cp.registrationStatus || (cp.serialNumber ? 'Completed' : 'Pending')) === 'Completed';
          cp.status = regDone ? 'Completed' : 'Pending Registration';
          cp.updatedBy = userId || null;
          cp.updatedDate = now;
          await cpRepo.save(cp);
        }
      }

      // 8b. Auto-complete next sequence-wise Warranty or AMC visit and attach invoice
      const isInstallationCat = savedItem.serviceCategory?.trim().toLowerCase() === 'installation';
      if (!isInstallationCat && savedItem.customerProductId) {
        if (
          savedItem.serviceType === 'Warranty' ||
          (savedItem.serviceCategory || '').toLowerCase().includes('warranty')
        ) {
          const cwsRepo = manager.getRepository(CustomerWarrantyService);
          let targetWarrantyVisit = await cwsRepo.findOne({
            where: {
              organizationId,
              serviceRequestId: savedItem.serviceRequestId,
              isDeleted: false,
            },
            lock: { mode: 'pessimistic_write' },
          });
          if (!targetWarrantyVisit) {
            targetWarrantyVisit = await cwsRepo.findOne({
              where: {
                organizationId,
                customerProductId: savedItem.customerProductId,
                serviceRequestId: IsNull(),
                status: In(['Upcoming', 'Unassigned', 'Assigned', 'In Progress']),
                isDeleted: false,
              },
              order: { sequenceNumber: 'ASC', scheduledDate: 'ASC' },
              lock: { mode: 'pessimistic_write' },
            });
          }
          if (targetWarrantyVisit && targetWarrantyVisit.status !== 'Completed') {
            targetWarrantyVisit.status = 'Completed';
            targetWarrantyVisit.completedDate = savedItem.completedDate || todayStr;
            targetWarrantyVisit.completedBy = savedItem.completedBy || input.verifiedBy || null;
            targetWarrantyVisit.completionNotes =
              savedItem.completionNotes ||
              `Completed via Service ${savedItem.requestNumber} (Invoice: ${effectiveBillNo})`;
            targetWarrantyVisit.serviceRequestId = savedItem.serviceRequestId;
            targetWarrantyVisit.invoiceId = savedItem.invoiceId ?? null;
            targetWarrantyVisit.invoiceNumber = effectiveBillNo;
            targetWarrantyVisit.updatedBy = userId || null;
            targetWarrantyVisit.updatedDate = now;
            await cwsRepo.save(targetWarrantyVisit);
          } else if (!targetWarrantyVisit) {
            const existingVisits = await cwsRepo.find({
              where: {
                organizationId,
                customerProductId: savedItem.customerProductId,
              },
              select: ['sequenceNumber'],
            });
            const maxSeq = existingVisits.reduce(
              (max, v) => Math.max(max, Number(v.sequenceNumber || 0)),
              0,
            );
            const nextSeq = maxSeq + 1;
            const newWarrantyVisit = cwsRepo.create({
              organizationId,
              customerId: savedItem.customerId,
              customerProductId: savedItem.customerProductId,
              serviceNumber: `WS-${String(nextSeq).padStart(2, '0')}`,
              sequenceNumber: nextSeq,
              serviceType: (savedItem.serviceCategory || 'General Service').slice(0, 100),
              coverage: 'Under Warranty',
              scheduledDate: (savedItem.scheduledDate || savedItem.completedDate || todayStr).slice(0, 30),
              technicianId: savedItem.technicianId ?? null,
              technicianName: savedItem.technicianName ?? null,
              status: 'Completed',
              startedDate: savedItem.startedDate ? savedItem.startedDate.slice(0, 30) : null,
              completedDate: savedItem.completedDate || todayStr,
              completedBy: savedItem.completedBy || input.verifiedBy || null,
              completionNotes:
                savedItem.completionNotes ||
                `Completed via Service ${savedItem.requestNumber} (Invoice: ${effectiveBillNo})`,
              cancellationReason: null,
              serviceRequestId: savedItem.serviceRequestId,
              invoiceId: savedItem.invoiceId ?? null,
              invoiceNumber: effectiveBillNo,
              isDeleted: false,
              createdBy: userId || null,
              updatedBy: userId || null,
              createdDate: now,
              updatedDate: now,
            });
            await cwsRepo.save(newWarrantyVisit);
          }
        } else if (
          savedItem.serviceType === 'AMC' ||
          (savedItem.serviceCategory || '').toLowerCase().includes('amc')
        ) {
          const amcVisitRepo = manager.getRepository(AmcServiceVisit);
          let targetAmcVisit = await amcVisitRepo.findOne({
            where: {
              organizationId,
              serviceRequestId: savedItem.serviceRequestId,
              isDeleted: false,
            },
            lock: { mode: 'pessimistic_write' },
          });
          let resolvedAmcContractId: string | null = null;
          if (!targetAmcVisit) {
            const effectiveServiceDate = (savedItem.completedDate || todayStr).slice(0, 10);
            const activeContract = await manager
              .getRepository(CustomerAmcContract)
              .createQueryBuilder('c')
              .where('c.organization_id = :organizationId', { organizationId })
              .andWhere('c.customer_product_id = :customerProductId', {
                customerProductId: savedItem.customerProductId,
              })
              .andWhere('c.is_deleted = FALSE')
              .andWhere("COALESCE(c.status, '') IN ('Active', 'Expiring', 'Scheduled')")
              .andWhere('(c.start_date IS NULL OR LEFT(c.start_date, 10) <= :effectiveServiceDate)', {
                effectiveServiceDate,
              })
              .andWhere('(c.end_date IS NULL OR LEFT(c.end_date, 10) >= :effectiveServiceDate)', {
                effectiveServiceDate,
              })
              .orderBy("CASE WHEN c.status = 'Active' THEN 0 ELSE 1 END", 'ASC')
              .addOrderBy('c.end_date', 'DESC', 'NULLS LAST')
              .addOrderBy('c.created_date', 'DESC')
              .getOne();

            if (activeContract) {
              resolvedAmcContractId = activeContract.amcContractId;
              targetAmcVisit = await amcVisitRepo.findOne({
                where: {
                  organizationId,
                  customerProductId: savedItem.customerProductId,
                  amcContractId: activeContract.amcContractId,
                  serviceRequestId: IsNull(),
                  status: In(['Upcoming', 'Assigned', 'In Progress']),
                  isDeleted: false,
                },
                order: { sequenceNumber: 'ASC', scheduledDate: 'ASC' },
                lock: { mode: 'pessimistic_write' },
              });
              if (!targetAmcVisit) {
                const existingContractVisits = await amcVisitRepo.find({
                  where: {
                    organizationId,
                    amcContractId: activeContract.amcContractId,
                  },
                  select: ['sequenceNumber'],
                });
                const maxSeq = existingContractVisits.reduce(
                  (max, v) => Math.max(max, Number(v.sequenceNumber || 0)),
                  0,
                );
                const nextSeq = maxSeq + 1;
                const baseNum = (activeContract.contractNumber || 'AMC').slice(0, 22);
                targetAmcVisit = amcVisitRepo.create({
                  organizationId,
                  amcContractId: activeContract.amcContractId,
                  customerId: savedItem.customerId,
                  customerProductId: savedItem.customerProductId,
                  visitNumber: `${baseNum}-V${nextSeq}`.slice(0, 30),
                  sequenceNumber: nextSeq,
                  serviceType: (savedItem.serviceCategory || 'AMC Routine Service').slice(0, 50),
                  coverage: 'Under AMC',
                  scheduledDate: (savedItem.scheduledDate || effectiveServiceDate).slice(0, 30),
                  technicianId: savedItem.technicianId ?? null,
                  technicianName: savedItem.technicianName ?? null,
                  status: 'Completed',
                  startedDate: savedItem.startedDate ? savedItem.startedDate.slice(0, 30) : null,
                  completedDate: savedItem.completedDate || todayStr,
                  completedBy: savedItem.completedBy || input.verifiedBy || null,
                  completionNotes:
                    savedItem.completionNotes ||
                    `Completed via Service ${savedItem.requestNumber} (Invoice: ${effectiveBillNo})`,
                  cancellationReason: null,
                  serviceRequestId: savedItem.serviceRequestId,
                  invoiceId: savedItem.invoiceId ?? null,
                  invoiceNumber: effectiveBillNo,
                  isDeleted: false,
                  createdBy: userId || null,
                  updatedBy: userId || null,
                  createdDate: now,
                  updatedDate: now,
                });
                await amcVisitRepo.save(targetAmcVisit);
              }
            }
          } else {
            resolvedAmcContractId = targetAmcVisit.amcContractId;
          }
          if (targetAmcVisit && targetAmcVisit.status !== 'Completed') {
            targetAmcVisit.status = 'Completed';
            targetAmcVisit.completedDate = savedItem.completedDate || todayStr;
            targetAmcVisit.completedBy = savedItem.completedBy || input.verifiedBy || null;
            targetAmcVisit.completionNotes =
              savedItem.completionNotes ||
              `Completed via Service ${savedItem.requestNumber} (Invoice: ${effectiveBillNo})`;
            targetAmcVisit.serviceRequestId = savedItem.serviceRequestId;
            targetAmcVisit.invoiceId = savedItem.invoiceId ?? null;
            targetAmcVisit.invoiceNumber = effectiveBillNo;
            targetAmcVisit.updatedBy = userId || null;
            targetAmcVisit.updatedDate = now;
            await amcVisitRepo.save(targetAmcVisit);
          }
          const finalContractId = targetAmcVisit?.amcContractId || resolvedAmcContractId;
          if (finalContractId) {
            const amcContractRepo = manager.getRepository(CustomerAmcContract);
            const contract = await amcContractRepo.findOne({
              where: {
                organizationId,
                amcContractId: finalContractId,
                isDeleted: false,
              },
              lock: { mode: 'pessimistic_write' },
            });
            if (contract) {
              contract.completedVisits = await amcVisitRepo.count({
                where: {
                  organizationId,
                  amcContractId: finalContractId,
                  status: 'Completed',
                  isDeleted: false,
                },
              });
              contract.updatedDate = now;
              await amcContractRepo.save(contract);
            }
          }
        }
      }

      // 9. If a complaint is linked to this service request, resolve it automatically
      const complaintRepo = manager.getRepository(Complaint);
      const linkedComplaint = await complaintRepo.findOne({
        where: { organizationId, serviceRequestId: item.serviceRequestId, isDeleted: false },
      });
      if (linkedComplaint && linkedComplaint.status !== 'Resolved' && linkedComplaint.status !== 'Cancelled') {
        linkedComplaint.status = 'Resolved';
        linkedComplaint.updatedDate = now;
        linkedComplaint.updatedBy = userId || null;
        const currentHistory = Array.isArray(linkedComplaint.history) ? linkedComplaint.history : [];
        linkedComplaint.history = [
          ...currentHistory,
          {
            status: 'Resolved',
            note: `Auto-resolved via Service Office Closure (${item.requestNumber}, Bill: ${effectiveBillNo})`,
            date: new Date().toISOString(),
          },
        ];
        await complaintRepo.save(linkedComplaint);
      }

      return savedItem.serviceRequestId;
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
      if (item.approvalStatus === 'approved' && item.status === 'Completed') {
        throw new ApiError(
          'ServiceRequest.delete',
          'Approved service calls are permanently locked and cannot be deleted',
          403
        );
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
      productCategoryId: entity.productCategoryId ?? null,
      productName: product?.productName || undefined,
      brand: product?.brand || null,
      modelName: product?.modelName || null,
      serialNumber: product?.serialNumber || null,
      serviceCategory: entity.serviceCategory,
      additionalCharges: Array.isArray(entity.additionalCharges)
        ? entity.additionalCharges
        : [],
      labourFee:
        entity.labourFee !== null && entity.labourFee !== undefined
          ? Number(entity.labourFee)
          : null,
      discountAmount:
        entity.discountAmount !== null && entity.discountAmount !== undefined
          ? Number(entity.discountAmount)
          : null,
      taxAmount:
        entity.taxAmount !== null && entity.taxAmount !== undefined
          ? Number(entity.taxAmount)
          : null,
      taxMode: entity.taxMode ?? 'included',
      isFullCoverage: Boolean(entity.isFullCoverage),
      coverageWaiverAmount:
        entity.coverageWaiverAmount !== null && entity.coverageWaiverAmount !== undefined
          ? Number(entity.coverageWaiverAmount)
          : null,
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
      nextServiceDate: entity.nextServiceDate ?? null,
      completedBy: entity.completedBy,
      completionNotes: entity.completionNotes,
      cancellationReason: entity.cancellationReason,
      customerType: entity.customerType,
      invoiceId: entity.invoiceId,
      manualBillNumber: entity.manualBillNumber,
      billDate: entity.billDate,
      billScanUrl: entity.billScanUrl,
      totalCharges: entity.totalCharges !== null && entity.totalCharges !== undefined ? Number(entity.totalCharges) : null,
      customerPaidAmount: entity.customerPaidAmount !== null && entity.customerPaidAmount !== undefined ? Number(entity.customerPaidAmount) : null,
      customerBalanceDue: entity.customerBalanceDue !== null && entity.customerBalanceDue !== undefined ? Number(entity.customerBalanceDue) : null,
      paymentMode: entity.paymentMode,
      paymentReference: entity.paymentReference,
      cashHandedOver: entity.cashHandedOver !== null && entity.cashHandedOver !== undefined ? Number(entity.cashHandedOver) : null,
      officeVerifiedCash: entity.officeVerifiedCash !== null && entity.officeVerifiedCash !== undefined ? Number(entity.officeVerifiedCash) : null,
      cashShortfall: entity.cashShortfall !== null && entity.cashShortfall !== undefined ? Number(entity.cashShortfall) : null,
      shortfallReason: entity.shortfallReason,
      shortfallSettlementNotes: entity.shortfallSettlementNotes,
      verificationNotes: entity.verificationNotes ?? null,
      closedBy: entity.closedBy,
      closureTimestamp: entity.closureTimestamp !== null && entity.closureTimestamp !== undefined ? Number(entity.closureTimestamp) : null,
      approvalStatus: entity.approvalStatus ?? 'approved',
      paymentStatus: entity.paymentStatus ?? 'not_applicable',
      directOfficeAmount: entity.directOfficeAmount !== null && entity.directOfficeAmount !== undefined ? Number(entity.directOfficeAmount) : 0,
      agentFeedbackType: entity.agentFeedbackType ?? null,
      agentFeedbackNote: entity.agentFeedbackNote ?? null,
      agentRequestedDate: entity.agentRequestedDate ?? null,
      agentFeedbackAt: entity.agentFeedbackAt !== null && entity.agentFeedbackAt !== undefined ? Number(entity.agentFeedbackAt) : null,
      productVerified: Boolean(entity.productVerified),
      barcodeVerified: Boolean(entity.barcodeVerified),
      barcodeVerificationMethod: entity.barcodeVerificationMethod ?? null,
      verifiedSerialCode: entity.verifiedSerialCode ?? null,
      barcodeVerifiedAt: entity.barcodeVerifiedAt !== null && entity.barcodeVerifiedAt !== undefined ? Number(entity.barcodeVerifiedAt) : null,
      createdDate: Number(entity.createdDate),
      updatedDate: Number(entity.updatedDate),
    };
  }
}
