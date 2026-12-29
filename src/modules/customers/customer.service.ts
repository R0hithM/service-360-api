import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { Customer } from '../../models/entities/customer';
import { CustomerProduct } from '../../models/entities/customer-product';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { Lead } from '../../models/entities/lead';
import { Location } from '../../models/entities/location';
import { CustomerCategory, CustomerTag, CustomerType, LeadStatus } from '../../models/entities/simple-masters';
import { unixSeconds } from '../../utils/unix-time';
import { CustomerProfileService } from './customer-profile.service';
import { OrganizationUsageLimitsService } from '../superadmin/usage/usage-limits.service';
import { CreateCustomerRow, CustomerRepository } from './customer.repository';
import {
  CreateCustomerInput,
  CustomerDetailDto,
  CustomerListFilter,
  CustomerListResult,
  CustomerOption,
  CustomerOptionOrderBy,
  CustomerStats,
  CustomerStatus,
  UpdateCustomerInput,
} from './customers.schema';

const CUSTOMER_STATUSES: CustomerStatus[] = ['Active', 'Inactive', 'Blocked'];

@Service()
export class CustomerService {
  constructor(
    private readonly customerRepository: CustomerRepository,
    private readonly customerProfileService: CustomerProfileService,
  ) {}

  /** Paginated, filterable customer list for the caller's organization. */
  async list(filter: CustomerListFilter): Promise<CustomerListResult> {
    const { rows, total } = await this.customerRepository.list(filter);

    const leadCodeMap = await this.customerRepository.findSourceLeadCodes(
      filter.organizationId,
      rows.map((r) => r.sourceLeadId).filter((id): id is string => Boolean(id)),
    );

    const guestIds = rows.filter((r) => r.isGuest).map((r) => r.customerId);
    const guestVisitCountMap = new Map<string, number>();
    const guestCategoriesMap = new Map<string, Set<string>>();
    const guestNextServiceMap = new Map<string, string>();
    if (guestIds.length > 0 && dbConfig.isInitialized) {
      const [visitRows, srInfoRows, cpCatRows, cmpRows] = await Promise.all([
        dbConfig
          .query(
            `SELECT customer_id AS "customerId", COUNT(*)::int AS "visitsCount"
             FROM customer_service_requests
             WHERE organization_id = $1
               AND customer_id = ANY($2::uuid[])
               AND is_deleted = FALSE
               AND status = 'Completed'
             GROUP BY customer_id`,
            [filter.organizationId, guestIds],
          )
          .catch(() => []) as Promise<Array<{ customerId: string; visitsCount: number }>>,
        dbConfig
          .query(
            `SELECT
               customer_id AS "customerId",
               complaint_remarks AS "complaintRemarks",
               next_service_date AS "nextServiceDate"
             FROM customer_service_requests
             WHERE organization_id = $1
               AND customer_id = ANY($2::uuid[])
               AND is_deleted = FALSE
             ORDER BY COALESCE(closure_timestamp, updated_date, created_date) DESC`,
            [filter.organizationId, guestIds],
          )
          .catch(() => []) as Promise<
            Array<{
              customerId: string;
              complaintRemarks: string | null;
              nextServiceDate: string | null;
            }>
          >,
        dbConfig
          .query(
            `SELECT cp.customer_id AS "customerId", pc.name AS "categoryName", cp.next_service_date AS "nextServiceDate"
             FROM customer_products cp
             LEFT JOIN products p ON p.product_id = cp.product_id
             LEFT JOIN product_categories pc ON pc.product_category_id = COALESCE(cp.category_id, p.category_id)
             WHERE cp.organization_id = $1
               AND cp.customer_id = ANY($2::uuid[])
               AND cp.is_deleted = FALSE`,
            [filter.organizationId, guestIds],
          )
          .catch(() => []) as Promise<
            Array<{
              customerId: string;
              categoryName: string | null;
              nextServiceDate: string | null;
            }>
          >,
        dbConfig
          .query(
            `SELECT customer_id AS "customerId", remarks
             FROM complaints
             WHERE organization_id = $1
               AND customer_id = ANY($2::uuid[])
               AND is_deleted = FALSE`,
            [filter.organizationId, guestIds],
          )
          .catch(() => []) as Promise<Array<{ customerId: string; remarks: string | null }>>,
      ]);

      const addCat = (custId: string, catName?: string | null) => {
        const clean = catName?.trim();
        if (!custId || !clean) return;
        let set = guestCategoriesMap.get(custId);
        if (!set) {
          set = new Set<string>();
          guestCategoriesMap.set(custId, set);
        }
        set.add(clean);
      };

      const parseRemarkCat = (remarks?: string | null): string | null => {
        if (!remarks) return null;
        const m = remarks.match(/Product Category:\s*([^\r\n]+)/i);
        return m ? m[1].trim() || null : null;
      };

      for (const vr of visitRows) {
        if (vr.customerId) {
          guestVisitCountMap.set(vr.customerId, Number(vr.visitsCount || 0));
        }
      }
      for (const sr of srInfoRows) {
        addCat(sr.customerId, parseRemarkCat(sr.complaintRemarks));
        if (sr.nextServiceDate && !guestNextServiceMap.has(sr.customerId)) {
          guestNextServiceMap.set(sr.customerId, sr.nextServiceDate);
        }
      }
      for (const cp of cpCatRows) {
        addCat(cp.customerId, cp.categoryName);
        if (cp.nextServiceDate && !guestNextServiceMap.has(cp.customerId)) {
          guestNextServiceMap.set(cp.customerId, cp.nextServiceDate);
        }
      }
      for (const cm of cmpRows) {
        addCat(cm.customerId, parseRemarkCat(cm.remarks));
      }
    }

    return {
      totalPages: total === 0 ? 0 : Math.ceil(total / filter.limit),
      totalElements: total,
      pageOffset: filter.page,
      pageSize: filter.limit,
      // Rows come back with all master relations loaded (typeorm `relations`),
      // so every value is mapped synchronously - no extra lookups per row.
      data: rows.map((customer) => {
        const dto = this.toDetailDto(customer, leadCodeMap);
        if (customer.isGuest) {
          const visits = guestVisitCountMap.get(customer.customerId) ?? 0;
          return {
            ...dto,
            productsCount: visits,
            productCategoryNames: Array.from(guestCategoriesMap.get(customer.customerId) ?? []),
            nextServiceDate: guestNextServiceMap.get(customer.customerId) ?? null,
          };
        }
        return dto;
      }),
    };
  }

  /** Capped dropdown options (Active, non-deleted customers only, with optional isActive filter). */
  async listOptions(
    organizationId: string,
    limit: number,
    search?: string,
    orderBy?: CustomerOptionOrderBy,
    isActive?: boolean,
    includeGuests?: boolean,
  ): Promise<CustomerOption[]> {
    const rows = await this.customerRepository.listOptions(
      organizationId,
      limit,
      search,
      orderBy,
      isActive,
      includeGuests,
    );
    return rows.map((customer) => ({
      id: customer.customerId,
      code: customer.code,
      name: customer.name,
      phone: customer.phone ?? null,
      isGuest: Boolean(customer.isGuest),
    }));
  }

  /** Aggregate customer KPIs: total, per-status, per-type, spend and recency. */
  async stats(organizationId: string): Promise<CustomerStats> {
    const raw = await this.customerRepository.statsRaw(organizationId);
    return {
      total: raw.total,
      guestTotal: raw.guestTotal,
      byStatus: CUSTOMER_STATUSES.map((status) => ({
        status,
        count: raw.statusCounts.get(status) ?? 0,
      })),
      byType: raw.typeCounts,
      totalSpent: raw.totalSpent,
      productsSold: raw.productsSold,
      newThisMonth: raw.newThisMonth,
    };
  }

  /** Converts a guest customer into a permanent registered customer profile. */
  async convertGuestToRegular(organizationId: string, customerId: string): Promise<CustomerDetailDto> {
    const scope = 'Customers.convertGuestToRegular';
    const existingCustomer = await this.customerRepository.findById(organizationId, customerId);
    if (!existingCustomer || existingCustomer.isDeleted) {
      throw new ApiError(scope, 'Customer not found or deleted');
    }

    const updated = await dbConfig.transaction(async (manager) => {
      const now = unixSeconds();
      const custRepo = manager.getRepository(Customer);
      const cpRepo = manager.getRepository(CustomerProduct);
      const csrRepo = manager.getRepository(CustomerServiceRequest);

      const cust = await custRepo.findOne({
        where: { customerId, organizationId, isDeleted: false },
      });
      if (!cust) {
        throw new ApiError(scope, 'Customer not found or deleted');
      }

      const wasGuest = Boolean(cust.isGuest);
      cust.isGuest = false;
      cust.updatedDate = now;
      await custRepo.save(cust);

      if (wasGuest) {
        const srRows = (await manager.query(
          `SELECT
             csr.service_request_id AS "serviceRequestId",
             csr.request_number AS "requestNumber",
             csr.customer_product_id AS "customerProductId",
             csr.service_category AS "serviceCategory",
             csr.completed_date AS "completedDate",
             csr.next_service_date AS "nextServiceDate",
             COALESCE(cmp.remarks, csr.complaint_remarks) AS "complaintRemarks"
           FROM customer_service_requests csr
           LEFT JOIN LATERAL (
             SELECT remarks
             FROM complaints
             WHERE organization_id = csr.organization_id
               AND service_request_id = csr.service_request_id
               AND is_deleted = FALSE
             ORDER BY created_date DESC
             LIMIT 1
           ) cmp ON TRUE
           WHERE csr.organization_id = $1
             AND csr.customer_id = $2
             AND csr.is_deleted = FALSE
             AND csr.status = 'Completed'
             AND csr.next_service_date IS NOT NULL
             AND TRIM(csr.next_service_date) <> ''
           ORDER BY COALESCE(csr.closure_timestamp, csr.updated_date, csr.created_date) DESC`,
          [organizationId, customerId],
        )) as Array<{
          serviceRequestId: string;
          requestNumber: string;
          customerProductId: string | null;
          serviceCategory: string | null;
          completedDate: string | null;
          nextServiceDate: string;
          complaintRemarks: string | null;
        }>;

        if (srRows.length > 0) {
          const allCats = (await manager.query(
            `SELECT product_category_id AS "id", name
             FROM product_categories
             WHERE organization_id = $1`,
            [organizationId],
          )) as Array<{ id: string; name: string }>;
          const catIdByName = new Map<string, string>();
          for (const cat of allCats) {
            if (cat.id && cat.name) {
              catIdByName.set(cat.name.trim().toLowerCase(), cat.id);
            }
          }

          const syncedProductKeySet = new Map<string, CustomerProduct>();
          for (const sr of srRows) {
            const nextDate = sr.nextServiceDate.trim().slice(0, 10);
            const completedIso = sr.completedDate ? sr.completedDate.trim().slice(0, 10) : null;

            if (sr.customerProductId) {
              const linkedCp = await cpRepo.findOne({
                where: { organizationId, customerProductId: sr.customerProductId, isDeleted: false },
              });
              if (linkedCp) {
                if (!linkedCp.nextServiceDate || linkedCp.nextServiceDate < nextDate) {
                  linkedCp.nextServiceDate = nextDate;
                }
                if (completedIso && (!linkedCp.lastCompletedServiceDate || linkedCp.lastCompletedServiceDate < completedIso)) {
                  linkedCp.lastCompletedServiceDate = completedIso;
                }
                linkedCp.updatedDate = now;
                await cpRepo.save(linkedCp);
              }
              continue;
            }

            const remarks = sr.complaintRemarks || '';
            const prodMatch = remarks.match(/Product:\s*([^\r\n]+)/i);
            const catMatch = remarks.match(/Product Category:\s*([^\r\n]+)/i);
            const parsedProductName = prodMatch ? prodMatch[1].trim() : '';
            const parsedCategoryName = catMatch ? catMatch[1].trim() : '';
            const resolvedCategoryId = parsedCategoryName
              ? catIdByName.get(parsedCategoryName.toLowerCase()) ?? null
              : null;
            const finalProductName =
              parsedProductName || sr.serviceCategory?.trim() || 'Serviced Equipment';
            const dedupeKey = `${finalProductName.toLowerCase()}::${resolvedCategoryId ?? ''}`;

            let targetCp = syncedProductKeySet.get(dedupeKey);
            if (!targetCp) {
              targetCp = cpRepo.create({
                organizationId,
                customerId,
                productType: 'existing',
                productId: null,
                categoryId: resolvedCategoryId,
                productName: finalProductName,
                quantity: 1,
                price: 0,
                nextServiceDate: nextDate,
                lastCompletedServiceDate: completedIso,
                installationRequired: false,
                installationStatus: 'Not Required',
                registrationStatus: 'Completed',
                status: 'Completed',
                notes: `Auto-created from guest customer conversion (${sr.requestNumber})`,
                isDeleted: false,
                createdDate: now,
                updatedDate: now,
              });
              targetCp = await cpRepo.save(targetCp);
              syncedProductKeySet.set(dedupeKey, targetCp);
            } else if (!targetCp.nextServiceDate || targetCp.nextServiceDate < nextDate) {
              targetCp.nextServiceDate = nextDate;
              targetCp.updatedDate = now;
              targetCp = await cpRepo.save(targetCp);
            }

            await csrRepo.update(
              { organizationId, serviceRequestId: sr.serviceRequestId },
              { customerProductId: targetCp.customerProductId, updatedDate: now },
            );
          }

          const count = await cpRepo.count({
            where: { organizationId, customerId, isDeleted: false },
          });
          cust.productsCount = count;
          await custRepo.save(cust);
        }
      }

      return cust;
    });

    const reloaded = (await this.customerRepository.findById(organizationId, customerId)) ?? updated;
    const leadCodeMap = reloaded.sourceLeadId
      ? await this.customerRepository.findSourceLeadCodes(organizationId, [reloaded.sourceLeadId])
      : undefined;
    return this.toDetailDto(reloaded, leadCodeMap);
  }

  /** Retrieves single customer profile by ID. */
  async getById(organizationId: string, customerId: string): Promise<CustomerDetailDto> {
    const scope = 'Customers.getById';
    const customer = await this.customerRepository.findById(organizationId, customerId);
    if (!customer || customer.isDeleted) {
      throw new ApiError(scope, 'Customer not found');
    }
    const leadCodeMap = customer.sourceLeadId
      ? await this.customerRepository.findSourceLeadCodes(organizationId, [customer.sourceLeadId])
      : undefined;
    return this.toDetailDto(customer, leadCodeMap);
  }

  /** Creates a customer (staff or lead conversion) after validating all refs. */
  async create(
    input: CreateCustomerInput,
    organizationId: string,
    userId: string,
  ): Promise<CustomerDetailDto> {
    const scope = 'Customers.create';
    await OrganizationUsageLimitsService.assertWithinLimit(organizationId, 'customers');

    await this.requireType(scope, organizationId, input.customerTypeId);
    await this.requireCategory(scope, organizationId, input.customerCategoryId);
    await this.requireTag(scope, organizationId, input.customerTagId);
    await this.requireZone(scope, organizationId, input.zoneId, input.mainArea ?? null);

    let sourceLead = null;
    if (input.sourceLeadId) {
      sourceLead = await this.customerRepository.findSourceLead(organizationId, input.sourceLeadId);
      if (!sourceLead) {
        throw new ApiError(scope, 'Source lead not found for this organization');
      }
    }

    const hasExplicitSource =
      input.customerSourceType !== undefined ||
      input.customerSourceId !== undefined ||
      input.referralId !== undefined;

    const effectiveSourceType: 'lead_source' | 'referral' = hasExplicitSource
      ? (input.customerSourceType ?? (input.referralId ? 'referral' : 'lead_source'))
      : (sourceLead?.sourceType ?? 'lead_source');

    let effectiveCustomerSourceId: string | null = null;
    let effectiveReferralId: string | null = null;

    if (effectiveSourceType === 'referral') {
      const targetReferralId = hasExplicitSource
        ? (input.referralId ?? null)
        : (sourceLead?.referralId ?? null);
      await this.requireReferral(scope, organizationId, targetReferralId);
      effectiveReferralId = targetReferralId;
    } else {
      const targetSourceId = hasExplicitSource
        ? (input.customerSourceId ?? null)
        : (sourceLead?.leadSourceId ?? null);
      await this.requireSource(scope, organizationId, targetSourceId);
      effectiveCustomerSourceId = targetSourceId;
    }

    const customer = await this.customerRepository.create(organizationId, userId, unixSeconds(), {
      name: input.name,
      phone: input.phone,
      customerSegment: input.customerSegment ?? 'B2C',
      tradeName: input.tradeName ?? null,
      contactPerson: input.contactPerson ?? null,
      designation: input.designation ?? null,
      pan: input.pan ?? null,
      email: input.email ?? null,
      whatsapp: input.whatsapp ?? null,
      gstin: input.gstin ?? null,
      dob: input.dob ?? null,
      specialDay: input.specialDay ?? null,
      specialDate: input.specialDate ?? null,
      notes: input.notes ?? null,
      customerTypeId: input.customerTypeId ?? null,
      customerCategoryId: input.customerCategoryId ?? null,
      customerTagId: input.customerTagId ?? null,
      zoneId: input.zoneId ?? null,
      mainArea: input.mainArea ?? null,
      customerSourceId: effectiveCustomerSourceId,
      customerSourceType: effectiveSourceType,
      referralId: effectiveReferralId,
      houseNumber: input.houseNumber ?? null,
      buildingName: input.buildingName ?? null,
      landmark: input.landmark ?? null,
      addressArea: input.addressArea ?? null,
      pincode: input.pincode ?? null,
      city: input.city ?? null,
      mapLink: input.mapLink ?? null,
      address: input.address ?? null,
      siteAddress: input.siteAddress ?? null,
      status: input.status ?? 'Active',
      sourceLeadId: input.sourceLeadId ?? null,
      isGuest: Boolean(input.isGuest),
    } satisfies CreateCustomerRow);

    // Re-fetch so the master relations (type/category/tag/zone/source) are
    // loaded alongside the saved row - one query instead of five lookups.
    const saved = await this.customerRepository.findById(organizationId, customer.customerId);
    if (!saved) {
      throw new ApiError(scope, 'Customer not found');
    }
    await this.customerProfileService.recordActivity({
      organizationId,
      customerId: saved.customerId,
      category: 'profile',
      title: 'Customer Created',
      description: `Customer profile ${saved.name} (${saved.code}) created.`,
      referenceId: saved.code,
      performedBy: userId,
    });
    if (saved.sourceLeadId) {
      try {
        const leadRepo = dbConfig.getRepository(Lead);
        const lead = await leadRepo.findOne({
          where: { organizationId, leadId: saved.sourceLeadId, isDeleted: false },
        });
        if (lead && !lead.convertedCustomerId) {
          const now = unixSeconds();
          const statuses = await dbConfig.getRepository(LeadStatus).find({
            where: { organizationId, isActive: true },
          });
          const convertedStatus = statuses.find((s) =>
            /^(converted|won)$/i.test((s.name || '').trim()),
          );
          lead.convertedCustomerId = saved.customerId;
          lead.convertedAt = now;
          if (convertedStatus) {
            lead.leadStatusId = convertedStatus.leadStatusId;
          }
          lead.updatedDate = now;
          lead.updatedBy = userId;
          await leadRepo.save(lead);
        }
      } catch (err) {
        console.warn('[CustomerService] Failed to sync converted Lead:', err);
      }
    }
    const leadCodeMap = saved.sourceLeadId
      ? await this.customerRepository.findSourceLeadCodes(organizationId, [saved.sourceLeadId])
      : undefined;
    return this.toDetailDto(saved, leadCodeMap);
  }

  /** Partial profile edit; validates every changed reference before patching. */
  async update(
    customerId: string,
    input: UpdateCustomerInput,
    organizationId: string,
    userId: string,
  ): Promise<CustomerDetailDto> {
    const scope = 'Customers.update';
    const customer = await this.requireCustomer(scope, organizationId, customerId);

    const patch: Partial<Customer> = {};

    if (input.name !== undefined) patch.name = input.name;
    if (input.phone !== undefined) patch.phone = input.phone;
    if (input.customerSegment !== undefined) {
      if (input.customerSegment === null) {
        throw new ApiError(scope, 'Customer segment cannot be cleared or changed once created', 400);
      }
      const existingSegment = (customer.customerSegment ?? 'B2C').toUpperCase();
      const requestedSegment = input.customerSegment.toUpperCase();
      if (requestedSegment !== existingSegment) {
        throw new ApiError(
          scope,
          `Customer segment cannot be changed once created (${existingSegment} cannot be converted to ${requestedSegment})`,
          400,
        );
      }
    }
    if (input.tradeName !== undefined) patch.tradeName = input.tradeName ?? null;
    if (input.contactPerson !== undefined) patch.contactPerson = input.contactPerson ?? null;
    if (input.designation !== undefined) patch.designation = input.designation ?? null;
    if (input.pan !== undefined) patch.pan = input.pan ?? null;
    if (input.email !== undefined) patch.email = input.email ?? null;
    if (input.whatsapp !== undefined) patch.whatsapp = input.whatsapp ?? null;
    if (input.gstin !== undefined) patch.gstin = input.gstin ?? null;
    if (input.dob !== undefined) patch.dob = input.dob ?? null;
    if (input.notes !== undefined) patch.notes = input.notes ?? null;
    if (input.houseNumber !== undefined) patch.houseNumber = input.houseNumber ?? null;
    if (input.buildingName !== undefined) patch.buildingName = input.buildingName ?? null;
    if (input.landmark !== undefined) patch.landmark = input.landmark ?? null;
    if (input.addressArea !== undefined) patch.addressArea = input.addressArea ?? null;
    if (input.pincode !== undefined) patch.pincode = input.pincode ?? null;
    if (input.city !== undefined) patch.city = input.city ?? null;
    if (input.mapLink !== undefined) patch.mapLink = input.mapLink ?? null;
    if (input.address !== undefined) patch.address = input.address ?? null;
    if (input.siteAddress !== undefined) patch.siteAddress = input.siteAddress ?? null;
    if (input.status !== undefined) patch.status = input.status;

    // special_day/special_date cross rule against the effective values.
    if (input.specialDay !== undefined || input.specialDate !== undefined) {
      const effectiveDay = input.specialDay !== undefined ? input.specialDay : customer.specialDay;
      const effectiveDate =
        input.specialDate !== undefined ? input.specialDate : customer.specialDate;
      if (effectiveDate !== null && !effectiveDay) {
        throw new ApiError(scope, 'specialDay is required when specialDate is set');
      }
      if (input.specialDay !== undefined) patch.specialDay = input.specialDay ?? null;
      if (input.specialDate !== undefined) patch.specialDate = input.specialDate ?? null;
    }

    if (input.customerTypeId !== undefined) {
      await this.requireType(scope, organizationId, input.customerTypeId);
      patch.customerTypeId = input.customerTypeId ?? null;
    }
    if (input.customerCategoryId !== undefined) {
      await this.requireCategory(scope, organizationId, input.customerCategoryId);
      patch.customerCategoryId = input.customerCategoryId ?? null;
    }
    if (input.customerTagId !== undefined) {
      await this.requireTag(scope, organizationId, input.customerTagId);
      patch.customerTagId = input.customerTagId ?? null;
    }
    if (
      input.customerSourceType !== undefined ||
      input.customerSourceId !== undefined ||
      input.referralId !== undefined
    ) {
      const nextSourceType: 'lead_source' | 'referral' =
        input.customerSourceType ??
        (input.referralId
          ? 'referral'
          : input.customerSourceId
            ? 'lead_source'
            : (customer.customerSourceType ?? 'lead_source'));
      if (nextSourceType === 'referral') {
        const nextReferralId =
          input.referralId !== undefined ? input.referralId : customer.referralId;
        await this.requireReferral(scope, organizationId, nextReferralId);
        patch.customerSourceType = 'referral';
        patch.referralId = nextReferralId ?? null;
        patch.customerSourceId = null;
      } else {
        const nextSourceId =
          input.customerSourceId !== undefined ? input.customerSourceId : customer.customerSourceId;
        await this.requireSource(scope, organizationId, nextSourceId);
        patch.customerSourceType = 'lead_source';
        patch.customerSourceId = nextSourceId ?? null;
        patch.referralId = null;
      }
    }

    // zone/main_area are validated together against the effective pair so a
    // mainArea-only patch is checked against the customer's current zone.
    if (input.zoneId !== undefined || input.mainArea !== undefined) {
      const effectiveZoneId = input.zoneId !== undefined ? input.zoneId : customer.zoneId;
      const effectiveMainArea = input.mainArea !== undefined ? input.mainArea : customer.mainArea;
      if (effectiveMainArea && !effectiveZoneId) {
        throw new ApiError(scope, 'zoneId is required when mainArea is set');
      }
      await this.requireZone(scope, organizationId, effectiveZoneId, effectiveMainArea);
      if (input.zoneId !== undefined) patch.zoneId = input.zoneId ?? null;
      if (input.mainArea !== undefined) patch.mainArea = input.mainArea ?? null;
    }

    if (Object.keys(patch).length > 0) {
      await this.customerRepository.update(organizationId, userId, customerId, patch);
      const isStatusChange = input.status !== undefined && input.status !== customer.status;
      await this.customerProfileService.recordActivity({
        organizationId,
        customerId,
        category: isStatusChange ? 'status' : 'profile',
        title: isStatusChange ? 'Customer Status Updated' : 'Customer Information Updated',
        description: isStatusChange
          ? `Status changed from ${customer.status} to ${input.status}.`
          : `Customer profile details updated.`,
        referenceId: customer.code,
        performedBy: userId,
      });
    }

    const updated = await this.customerRepository.findById(organizationId, customerId);
    if (!updated) {
      throw new ApiError(scope, 'Customer not found');
    }
    const leadCodeMap = updated.sourceLeadId
      ? await this.customerRepository.findSourceLeadCodes(organizationId, [updated.sourceLeadId])
      : undefined;
    return this.toDetailDto(updated, leadCodeMap);
  }

  /** Soft delete - hides the customer from all list endpoints. */
  async softDelete(
    customerId: string,
    organizationId: string,
    userId: string,
  ): Promise<{ success: boolean }> {
    const scope = 'Customers.softDelete';
    await this.requireCustomer(scope, organizationId, customerId);
    await this.customerRepository.softDelete(organizationId, userId, customerId);
    return { success: true };
  }

  // ------------------------------------------------------------ guard helpers

  /** Existing, non-deleted customer or 404. */
  private async requireCustomer(
    scope: string,
    organizationId: string,
    customerId: string,
  ): Promise<Customer> {
    const customer = await this.customerRepository.findById(organizationId, customerId);
    if (!customer || customer.isDeleted) {
      throw new ApiError(scope, 'Customer not found');
    }
    return customer;
  }

  private async requireType(
    scope: string,
    organizationId: string,
    customerTypeId: string | null | undefined,
  ): Promise<CustomerType | null> {
    if (!customerTypeId) {
      return null;
    }
    const type = await this.customerRepository.findType(organizationId, customerTypeId);
    if (!type || !type.isActive) {
      throw new ApiError(scope, 'Customer type not found for this organization');
    }
    return type;
  }

  private async requireCategory(
    scope: string,
    organizationId: string,
    customerCategoryId: string | null | undefined,
  ): Promise<CustomerCategory | null> {
    if (!customerCategoryId) {
      return null;
    }
    const category = await this.customerRepository.findCategory(organizationId, customerCategoryId);
    if (!category || !category.isActive) {
      throw new ApiError(scope, 'Customer category not found for this organization');
    }
    return category;
  }

  private async requireTag(
    scope: string,
    organizationId: string,
    customerTagId: string | null | undefined,
  ): Promise<CustomerTag | null> {
    if (!customerTagId) {
      return null;
    }
    const tag = await this.customerRepository.findTag(organizationId, customerTagId);
    if (!tag || !tag.isActive) {
      throw new ApiError(scope, 'Customer tag not found for this organization');
    }
    return tag;
  }

  /**
   * Zone (locations master) existence + mainArea membership. mainArea must be
   * one of the zone's main_areas when the zone defines any.
   */
  private async requireZone(
    scope: string,
    organizationId: string,
    zoneId: string | null | undefined,
    mainArea: string | null | undefined,
  ): Promise<Location | null> {
    if (!zoneId) {
      return null;
    }
    const zone = await this.customerRepository.findZone(organizationId, zoneId);
    if (!zone || !zone.isActive) {
      throw new ApiError(scope, 'Zone not found for this organization');
    }
    if (mainArea && zone.mainAreas && !zone.mainAreas.includes(mainArea)) {
      throw new ApiError(scope, `mainArea "${mainArea}" is not part of zone ${zone.name}`);
    }
    return zone;
  }

  private async requireSource(
    scope: string,
    organizationId: string,
    customerSourceId: string | null | undefined,
  ): Promise<void> {
    if (!customerSourceId) {
      return;
    }
    const source = await this.customerRepository.findSource(organizationId, customerSourceId);
    if (!source || !source.isActive) {
      throw new ApiError(scope, 'Customer source not found for this organization');
    }
  }

  private async requireReferral(
    scope: string,
    organizationId: string,
    referralId: string | null | undefined,
  ): Promise<void> {
    if (!referralId) {
      return;
    }
    const referral = await this.customerRepository.findReferral(organizationId, referralId);
    if (!referral || referral.status !== 'Active') {
      throw new ApiError(scope, 'Active referral not found for this organization');
    }
  }

  // ------------------------------------------------------------------ mappers

  /**
   * Maps the full profile. Master references (type/category/tag/zone/source)
   * are eager-loaded via typeorm relations, so this is a pure mapper with no
   * extra queries.
   */
  private toDetailDto(customer: Customer, leadCodeMap?: Map<string, string>): CustomerDetailDto {
    const { customerType: type, customerCategory: category, customerTag: tag } = customer;
    return {
      id: customer.customerId,
      code: customer.code,
      name: customer.name,
      customerSegment: customer.customerSegment ?? 'B2C',
      tradeName: customer.tradeName ?? null,
      contactPerson: customer.contactPerson,
      designation: customer.designation ?? null,
      pan: customer.pan ?? null,
      customerType: type ? { id: type.customerTypeId, name: type.name, color: type.color } : null,
      customerCategory: category
        ? { id: category.customerCategoryId, name: category.name, color: category.color }
        : null,
      customerTag: tag ? { id: tag.customerTagId, name: tag.name, color: tag.color } : null,
      phone: customer.phone,
      whatsapp: customer.whatsapp,
      email: customer.email,
      dob: customer.dob,
      specialDay: customer.specialDay,
      specialDate: customer.specialDate,
      notes: customer.notes,
      gstin: customer.gstin,
      zone: customer.zone ? { id: customer.zone.locationId, name: customer.zone.name } : null,
      mainArea: customer.mainArea,
      customerSourceType: customer.customerSourceType ?? 'lead_source',
      customerSource: customer.customerSource
        ? {
            id: customer.customerSource.leadSourceId,
            name: customer.customerSource.name,
            color: customer.customerSource.color,
          }
        : null,
      referral: customer.referral
        ? {
            id: customer.referral.referralId,
            code: customer.referral.code,
            name: customer.referral.name,
          }
        : null,
      houseNumber: customer.houseNumber,
      buildingName: customer.buildingName,
      landmark: customer.landmark,
      addressArea: customer.addressArea,
      pincode: customer.pincode,
      city: customer.city,
      mapLink: customer.mapLink,
      address: customer.address,
      siteAddress: customer.siteAddress ?? null,
      status: customer.status as CustomerStatus,
      sourceLeadId: customer.sourceLeadId,
      sourceLeadCode: customer.sourceLeadId ? (leadCodeMap?.get(customer.sourceLeadId) ?? null) : null,
      totalSpent: customer.totalSpent,
      productsCount: customer.productsCount,
      isGuest: Boolean(customer.isGuest),
      createdAt: customer.createdDate,
      updatedAt: customer.updatedDate,
    };
  }
}
