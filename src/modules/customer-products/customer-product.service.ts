import { Container, Service } from 'typedi';
import { In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { CustomerProduct } from '../../models/entities/customer-product';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { CustomerSparePart } from '../../models/entities/customer-spare-part';
import { InventoryTransaction } from '../../models/entities/inventory-transaction';
import { Product } from '../../models/entities/product';
import { SparePart } from '../../models/entities/spare-part';
import { StaffMember } from '../../models/entities/staff-member';
import { unixSeconds } from '../../utils/unix-time';
import { CustomerServiceRequestService } from '../customer-service-requests/customer-service-request.service';
import { CustomerWarrantyRepository } from '../customer-warranties/customer-warranty.repository';
import { CustomerAmcContract } from '../../models/entities/customer-amc-contract';
import { NextServiceDateHistory } from '../../models/entities/next-service-date-history';
import { CustomerProductRepository } from './customer-product.repository';
import {
  CoverageTag,
  CreateCustomerProductInput,
  CustomerProductDto,
  CustomerProductListResult,
  ListCustomerProductsQuery,
  PastServiceStatus,
  ServiceDueStatus,
  ServiceScheduleFilterOption,
  ServiceScheduleItemDto,
  ServiceScheduleQuery,
  ServiceScheduleResponseDto,
  UpdateCustomerProductInput,
} from './customer-product.schema';

export function computeOverallSetupStatus(
  installationStatus?: string | null,
  registrationStatus?: string | null,
  installationRequired: boolean = true
): string {
  const normInst = !installationRequired
    ? 'Not Required'
    : (installationStatus === 'Completed' ? 'Completed' : (installationStatus === 'Not Required' ? 'Not Required' : 'Pending'));
  const normReg = registrationStatus === 'Completed' ? 'Completed' : 'Pending';

  const isInstDone = normInst === 'Completed' || normInst === 'Not Required';
  const isRegDone = normReg === 'Completed';

  if (!isInstDone && !isRegDone) return 'Pending Setup';
  if (isInstDone && !isRegDone) return 'Pending Registration';
  if (!isInstDone && isRegDone) return 'Pending Installation';
  return 'Completed';
}

function parseToIsoDateStr(val?: number | string | Date | null): string {
  if (!val) {
    return new Date().toISOString().slice(0, 10);
  }
  if (typeof val === 'number') {
    const ms = val < 10000000000 ? val * 1000 : val;
    const d = new Date(ms);
    return !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      const ms = num < 10000000000 ? num * 1000 : num;
      const d = new Date(ms);
      return !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
    }
    const d = new Date(trimmed);
    return !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
  }
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function parseWarrantyMonthsSafe(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const match = String(val).match(/\d+/);
  if (!match) return null;
  const n = parseInt(match[0], 10);
  return !isNaN(n) && n > 0 ? n : null;
}

@Service()
export class CustomerProductService {
  constructor(private readonly customerProductRepo: CustomerProductRepository) {}

  toDto(entity: CustomerProduct): CustomerProductDto {
    let resolvedWarrantyEndDate = entity.warrantyEndDate;
    if (!resolvedWarrantyEndDate && entity.warrantyStartDate && entity.warrantyTimeline) {
      const tl = String(entity.warrantyTimeline).toLowerCase().trim();
      if (tl !== 'none' && tl !== 'no warranty' && tl !== '0') {
        const yrMatch = tl.match(/(\d+)\s*(?:year|yr)/i);
        const moMatch = tl.match(/(\d+)\s*(?:month|mo)/i);
        const months = yrMatch ? Number(yrMatch[1]) * 12 : moMatch ? Number(moMatch[1]) : 0;
        if (months > 0) {
          const d = new Date(entity.warrantyStartDate);
          if (!isNaN(d.getTime())) {
            d.setMonth(d.getMonth() + months);
            resolvedWarrantyEndDate = d.toISOString().slice(0, 10);
          }
        }
      }
    }

    return {
      id: entity.customerProductId,
      customerId: entity.customerId,
      customerName: entity.customer?.name,
      customerPhone: entity.customer?.phone,
      productType: entity.productType,
      productId: entity.productId,
      categoryId: entity.categoryId ?? null,
      productName: entity.productName,
      brand: entity.brand,
      modelName: entity.modelName,
      sku: entity.sku,
      quantity: entity.quantity,
      price: entity.price,
      invoiceNumber: entity.invoiceNumber,
      serialNumber: entity.serialNumber,
      purchaseYear: entity.purchaseYear,
      purchaseDate: entity.purchaseDate,
      sourceType: entity.sourceType ?? 'lead_source',
      leadSourceId: entity.leadSourceId ?? null,
      referralId: entity.referralId ?? null,
      referenceBy: entity.referenceBy,
      warrantyCode: entity.warrantyCode,
      warrantyTimeline: entity.warrantyTimeline,
      warrantyStartDate: entity.warrantyStartDate,
      warrantyEndDate: resolvedWarrantyEndDate,
      firstServiceDate: entity.firstServiceDate,
      serviceIntervalMonths: entity.serviceIntervalMonths ?? null,
      installationRequired: entity.installationRequired,
      serviceRequired: entity.serviceRequired !== false,
      installationDate: entity.installationDate,
      installationTimeSlot: entity.installationTimeSlot,
      installationTechnicianId: entity.installationTechnicianId,
      installationTechnicianName: entity.installationTechnicianName,
      installationNote: entity.installationNote,
      installationStatus: entity.installationStatus,
      registrationStatus: entity.registrationStatus || (entity.serialNumber ? 'Completed' : 'Pending'),
      salesOrderId: entity.salesOrderId,
      salesOrderItemId: entity.salesOrderItemId,
      unitIndex: entity.unitIndex || 1,
      status: entity.status,
      notes: entity.notes,
      imageUrl: entity.imageUrl,
      installedImageUrl: entity.installedImageUrl ?? null,
      createdDate: entity.createdDate,
      updatedDate: entity.updatedDate,
    };
  }

  async create(
    input: CreateCustomerProductInput,
    organizationId: string,
    userId?: string
  ): Promise<CustomerProductDto> {
    const scope = 'CustomerProduct.create';

    const customer = await this.customerProductRepo.findCustomer(organizationId, input.customerId);
    if (!customer) {
      throw new ApiError(scope, 'Customer not found for this organization');
    }

    // Backend Idempotency: prevent duplicate customer product creation & duplicate stock deduction
    if (input.invoiceNumber && input.customerId && (input.productId || input.serialNumber)) {
      const existingCp = await this.customerProductRepo.findByInvoiceAndProduct(
        organizationId,
        input.customerId,
        input.invoiceNumber,
        input.productId,
        input.serialNumber
      );
      if (existingCp) {
        return this.toDto(existingCp);
      }
    }

    const productType = input.productType || 'catalog';
    let productName = input.productName?.trim() || '';

    if (!productName) {
      if (productType === 'existing') {
        const parts = [input.brand?.trim(), input.modelName?.trim()].filter(Boolean);
        productName = parts.length > 0 ? parts.join(' ') : 'Existing Equipment';
      } else {
        productName = 'Registered Device';
      }
    }

    const now = unixSeconds();
    const prodRepo = dbConfig.getRepository(Product);
    let masterProduct: Product | null = null;
    const qtyToDeduct = Math.max(1, Number(input.quantity) || 1);

    if (input.categoryId && dbConfig.isInitialized) {
      const catRows = (await dbConfig.query(
        `SELECT product_category_id
         FROM product_categories
         WHERE organization_id = $1 AND product_category_id = $2
         LIMIT 1`,
        [organizationId, input.categoryId],
      )) as Array<{ product_category_id: string }>;
      if (catRows.length === 0) {
        throw new ApiError(scope, 'Product category not found in this organization', 404);
      }
    }

    // Pre-validate stock availability before billing/registration
    if (input.productId && productType === 'catalog') {
      masterProduct = await prodRepo.findOne({
        where: { organizationId, productId: input.productId },
      });
      if (masterProduct) {
        const currentStock = Number(masterProduct.stock ?? 0);
        if (!masterProduct.negativeStockAllowed && currentStock < qtyToDeduct) {
          throw new ApiError(
            scope,
            `Insufficient inventory stock for "${masterProduct.name}". Available stock: ${currentStock}, requested: ${qtyToDeduct}`
          );
        }
      }
    }

    const instRequired = input.installationRequired ?? false;
    const svcRequired = input.serviceRequired ?? (masterProduct ? masterProduct.serviceRequired !== false : true);
    const instStatus = input.installationStatus ?? (instRequired ? 'Pending' : 'Not Required');
    const regStatus =
      input.registrationStatus ??
      (input.serialNumber && input.serialNumber.trim()
        ? 'Completed'
        : !instRequired && !svcRequired
          ? 'Completed'
          : 'Pending');
    const status =
      input.status ??
      (!instRequired && !svcRequired && regStatus === 'Completed'
        ? 'Active'
        : computeOverallSetupStatus(instStatus, regStatus, instRequired));

    const inputTl = (input.warrantyTimeline || '').trim().toLowerCase();
    const isNoWarranty = inputTl === 'none' || inputTl === 'no warranty' || inputTl === '0' || inputTl === '0 months';
    const finalWarrantyCode = isNoWarranty ? null : (input.warrantyCode ?? null);
    const finalWarrantyTimeline = isNoWarranty ? 'None' : (input.warrantyTimeline ?? null);
    const finalWarrantyStartDate = isNoWarranty ? null : (input.warrantyStartDate ?? null);
    const finalWarrantyEndDate = isNoWarranty ? null : (input.warrantyEndDate ?? null);
    const finalFirstServiceDate = input.firstServiceDate ?? null;

    const created = await this.customerProductRepo.create({
      organizationId,
      customerId: input.customerId,
      productType,
      productId: input.productId ?? null,
      categoryId: input.categoryId ?? masterProduct?.categoryId ?? null,
      productName,
      brand: input.brand ?? null,
      modelName: input.modelName ?? null,
      sku: input.sku ?? null,
      quantity: input.quantity ?? 1,
      price: input.price ?? 0,
      invoiceNumber: input.invoiceNumber ?? null,
      serialNumber: input.serialNumber ?? null,
      purchaseYear: input.purchaseYear ?? null,
      purchaseDate: input.purchaseDate ?? null,
      sourceType: input.sourceType ?? (input.referralId ? 'referral' : 'lead_source'),
      leadSourceId: input.leadSourceId ?? null,
      referralId: input.referralId ?? null,
      referenceBy: input.referenceBy ?? null,
      warrantyCode: finalWarrantyCode,
      warrantyTimeline: finalWarrantyTimeline,
      warrantyStartDate: finalWarrantyStartDate,
      warrantyEndDate: finalWarrantyEndDate,
      firstServiceDate: finalFirstServiceDate,
      serviceIntervalMonths: input.serviceIntervalMonths ?? null,
      installationRequired: instRequired,
      serviceRequired: svcRequired,
      installationDate: input.installationDate ?? null,
      installationTimeSlot: input.installationTimeSlot ?? null,
      installationTechnicianId: input.installationTechnicianId ?? null,
      installationTechnicianName: input.installationTechnicianName ?? null,
      installationNote: input.installationNote ?? null,
      installationStatus: instStatus,
      registrationStatus: regStatus,
      salesOrderId: input.salesOrderId ?? null,
      salesOrderItemId: input.salesOrderItemId ?? null,
      unitIndex: input.unitIndex ?? 1,
      status,
      notes: input.notes ?? null,
      imageUrl: input.imageUrl ?? null,
      installedImageUrl: input.installedImageUrl ?? null,
      isDeleted: false,
      createdBy: userId ?? null,
      updatedBy: userId ?? null,
      createdDate: now,
      updatedDate: now,
    });

    // Atomic inventory stock deduction and audit movement logging
    if (input.productId && productType === 'catalog' && masterProduct) {
      const prevStock = Number(masterProduct.stock ?? 0);
      const deductRes = await prodRepo
        .createQueryBuilder()
        .update()
        .set({ stock: () => 'stock - :qtyToDeduct', updatedDate: now })
        .where('organization_id = :organizationId AND product_id = :productId')
        .andWhere('(negative_stock_allowed = TRUE OR stock >= :qtyToDeduct)')
        .setParameters({ organizationId, productId: input.productId, qtyToDeduct })
        .execute();

      if (!deductRes.affected) {
        await this.customerProductRepo.softDelete(organizationId, created.customerProductId, userId);
        throw new ApiError(
          scope,
          `Insufficient inventory stock for "${masterProduct.name}". Stock was depleted concurrently.`
        );
      }

      const newStock = prevStock - qtyToDeduct;

      try {
        const txRepo = dbConfig.getRepository(InventoryTransaction);
        await txRepo.insert({
          organizationId,
          productId: input.productId,
          sparePartId: null,
          referenceId: created.customerProductId,
          referenceType: 'CUSTOMER_PRODUCT',
          transactionType: 'OUT',
          quantityIn: 0,
          quantityOut: qtyToDeduct,
          previousBalance: prevStock,
          newBalance: newStock,
          remarks: `Billed & registered to customer: ${customer.name} (Invoice: ${input.invoiceNumber || 'N/A'})`,
          createdBy: userId || null,
          transactionDate: now,
        });
      } catch (txErr: unknown) {
        console.warn('Could not record inventory transaction for customer product:', txErr);
      }
    }

    // Update customer products count
    const totalCount = await this.customerProductRepo.countByCustomer(organizationId, input.customerId);
    await this.customerProductRepo.updateCustomerProductsCount(organizationId, input.customerId, totalCount);

    // If product has compatible spares configured in master, automatically map them to the customer profile
    // (skip for non-install, non-service retail products to match sales-order auto-creation)
    if (input.productId && (instRequired || svcRequired)) {
      try {
        if (!masterProduct) {
          masterProduct = await prodRepo.findOne({
            where: { organizationId, productId: input.productId },
          });
        }

        if (masterProduct && Array.isArray(masterProduct.spares) && masterProduct.spares.length > 0) {
          const cspRepo = dbConfig.getRepository(CustomerSparePart);
          const rawSpareIds: string[] = [];
          const rawSpareNamesOrCodes: string[] = [];
          const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

          for (const spItem of masterProduct.spares) {
            let partIdentifier = '';
            if (Array.isArray(spItem)) {
              partIdentifier = String(spItem[0] || '').trim();
            } else if (spItem && typeof spItem === 'object') {
              const spObj = spItem as Record<string, unknown>;
              partIdentifier = String(
                spObj.partName || spObj.name || spObj.spareId || spObj.sparePartId || spObj.code || ''
              ).trim();
            }
            if (!partIdentifier) continue;
            if (uuidRegex.test(partIdentifier)) {
              rawSpareIds.push(partIdentifier);
            } else {
              rawSpareNamesOrCodes.push(partIdentifier);
            }
          }

          const spareMasterMap = new Map<string, SparePart>();
          const spareRepo = dbConfig.getRepository(SparePart);

          if (rawSpareIds.length > 0) {
            const distinctSpareIds = Array.from(new Set(rawSpareIds));
            const masterSpares = await spareRepo.find({
              where: { organizationId, sparePartId: In(distinctSpareIds) },
            });
            masterSpares.forEach((ms) => {
              spareMasterMap.set(ms.sparePartId, ms);
              if (ms.name) spareMasterMap.set(ms.name.toLowerCase().trim(), ms);
              if (ms.code) spareMasterMap.set(ms.code.toLowerCase().trim(), ms);
            });
          }

          if (rawSpareNamesOrCodes.length > 0) {
            const distinctNamesOrCodes = Array.from(new Set(rawSpareNamesOrCodes));
            const masterSpares = await spareRepo.find({
              where: [
                { organizationId, name: In(distinctNamesOrCodes) },
                { organizationId, code: In(distinctNamesOrCodes) },
              ],
            });
            masterSpares.forEach((ms) => {
              spareMasterMap.set(ms.sparePartId, ms);
              if (ms.name) spareMasterMap.set(ms.name.toLowerCase().trim(), ms);
              if (ms.code) spareMasterMap.set(ms.code.toLowerCase().trim(), ms);
            });
          }

          // Check already mapped spares for this customerProduct to prevent duplicates
          const existingSpares = await cspRepo.find({
            where: {
              organizationId,
              customerId: input.customerId,
              customerProductId: created.customerProductId,
              isDeleted: false,
            },
          });
          const existingNames = new Set(existingSpares.map((s) => (s.partName || '').toLowerCase().trim()));

          const spareRowsToInsert: Partial<CustomerSparePart>[] = [];

          for (const spItem of masterProduct.spares) {
            let partIdentifier = '';
            let qty = 1;
            let warrantyMonths: number | null = null;

            if (Array.isArray(spItem)) {
              partIdentifier = String(spItem[0] || '').trim();
              qty = Math.max(1, Number(spItem[1]) || 1);
              warrantyMonths = parseWarrantyMonthsSafe(spItem[2]);
            } else if (spItem && typeof spItem === 'object') {
              const spObj = spItem as Record<string, unknown>;
              partIdentifier = String(
                spObj.partName || spObj.name || spObj.spareId || spObj.sparePartId || spObj.code || ''
              ).trim();
              qty = Math.max(1, Number(spObj.quantity || spObj.qty) || 1);
              warrantyMonths = parseWarrantyMonthsSafe(spObj.warrantyMonths ?? spObj.warranty);
            }

            if (!partIdentifier) continue;

            const spareFromMaster =
              spareMasterMap.get(partIdentifier) ||
              spareMasterMap.get(partIdentifier.toLowerCase().trim());
            const partName = spareFromMaster ? spareFromMaster.name : partIdentifier;
            const partCode = spareFromMaster ? spareFromMaster.code : null;
            const sku = spareFromMaster ? spareFromMaster.sku : null;
            const sparePartId = spareFromMaster
              ? spareFromMaster.sparePartId
              : uuidRegex.test(partIdentifier)
              ? partIdentifier
              : null;

            if (existingNames.has(partName.toLowerCase().trim())) {
              continue; // Avoid duplicate
            }
            existingNames.add(partName.toLowerCase().trim());

            const purchaseDateVal = parseToIsoDateStr(created.purchaseDate || input.purchaseDate);
            let replacementDueDate: string | null = null;
            if (warrantyMonths && warrantyMonths > 0) {
              const d = new Date(purchaseDateVal);
              if (!isNaN(d.getTime())) {
                d.setMonth(d.getMonth() + warrantyMonths);
                replacementDueDate = !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
              }
            }

            spareRowsToInsert.push({
              organizationId,
              customerId: input.customerId,
              customerType: 'Onboarded',
              sourceType: 'product_install',
              customerProductId: created.customerProductId,
              sparePartId: sparePartId ?? null,
              salesOrderId: created.salesOrderId ?? null,
              salesOrderItemId: created.salesOrderItemId ?? null,
              partName,
              partCode,
              sku,
              partCategory: 'Component',
              quantity: qty,
              unitPrice: null, // Strictly NULL: bundled equipment component
              totalPrice: null, // Strictly NULL: not revenue-generating
              warrantyMonths,
              mappingType: 'PRODUCT_MAPPED',
              parentProductName: created.productName,
              saleDate: created.purchaseDate || new Date().toISOString().slice(0, 10),
              replacementDueDate,
              status: created.installationStatus === 'Completed' ? 'Installed' : 'Included with Product',
              invoiceNumber: created.invoiceNumber || input.invoiceNumber || null,
              isDeleted: false,
              createdBy: userId ?? null,
              updatedBy: userId ?? null,
              createdDate: now,
              updatedDate: now,
            });
          }

          if (spareRowsToInsert.length > 0) {
            const spareEntities = spareRowsToInsert.map((s) => cspRepo.create(s));
            await cspRepo.save(spareEntities);
          }
        }
      } catch (err: unknown) {
        console.warn('Could not auto-map compatible spares for customer product:', err);
      }
    }

    const createdTl = (created.warrantyTimeline || '').trim().toLowerCase();
    const isExplicitNoWarranty =
      createdTl === 'none' ||
      createdTl === 'no warranty' ||
      createdTl === '0' ||
      createdTl === '0 months';

    if (!isExplicitNoWarranty && (created.productType === 'catalog' || created.warrantyTimeline || created.warrantyStartDate)) {
      try {
        const warrantyRepo = Container.get(CustomerWarrantyRepository);
        await warrantyRepo.generateScheduleForProduct(organizationId, created, userId);
      } catch (wErr: unknown) {
        console.warn('Could not auto-generate warranty schedule for customer product:', wErr);
      }
    }

    await this.syncInstallationServiceRequest(
      organizationId,
      created,
      customer.address || customer.mainArea || customer.city || 'Customer Site',
      userId,
    );

    const reloaded = await this.customerProductRepo.findById(organizationId, created.customerProductId);
    return this.toDto(reloaded || created);
  }

  private async syncInstallationServiceRequest(
    organizationId: string,
    product: CustomerProduct,
    defaultLocation: string,
    userId?: string,
  ): Promise<void> {
    const hasInstallation =
      (product.installationRequired ||
        Boolean(product.installationDate) ||
        Boolean(product.installationTechnicianId)) &&
      product.installationStatus !== 'Not Required';

    if (!hasInstallation) return;

    try {
      const csrRepo = dbConfig.getRepository(CustomerServiceRequest);
      const existingInstall = await csrRepo.findOne({
        where: {
          organizationId,
          customerProductId: product.customerProductId,
          serviceCategory: 'Installation',
          isDeleted: false,
        },
        order: { createdDate: 'DESC' },
      });

      const scheduledDate =
        product.installationDate && /^\d{4}-\d{2}-\d{2}$/.test(product.installationDate)
          ? product.installationDate
          : new Date(Date.now() + 19800 * 1000).toISOString().slice(0, 10);
      const timeSlot = product.installationTimeSlot || 'Morning (09:00 - 12:00)';

      if (existingInstall) {
        if (existingInstall.status !== 'Completed' && existingInstall.status !== 'Cancelled') {
          let techName = product.installationTechnicianName ?? existingInstall.technicianName;
          if (product.installationTechnicianId && !techName) {
            const staff = await dbConfig.getRepository(StaffMember).findOne({
              where: {
                organizationId,
                staffMemberId: product.installationTechnicianId,
                isDeleted: false,
              },
            });
            techName = staff?.name ?? null;
          }

          existingInstall.scheduledDate = scheduledDate;
          existingInstall.timeSlot = timeSlot;
          existingInstall.technicianId = product.installationTechnicianId ?? null;
          existingInstall.technicianName = techName ?? null;
          if (product.installationNote) {
            existingInstall.complaintRemarks = product.installationNote;
          }
          if (
            existingInstall.status === 'Scheduled' ||
            existingInstall.status === 'Assigned'
          ) {
            existingInstall.status = existingInstall.technicianId ? 'Assigned' : 'Scheduled';
          }
          existingInstall.updatedBy = userId ?? null;
          existingInstall.updatedDate = unixSeconds();
          await csrRepo.save(existingInstall);
        }
        return;
      }

      if (product.installationStatus === 'Completed') {
        return;
      }

      const todayIso = toIstIsoDateStr();
      const wEnd = product.warrantyEndDate ? product.warrantyEndDate.slice(0, 10) : null;
      const hasActiveWarranty = Boolean(wEnd && wEnd >= todayIso);

      let serviceType: 'Warranty' | 'AMC' | 'Paid Service' = hasActiveWarranty ? 'Warranty' : 'Paid Service';
      if (!hasActiveWarranty) {
        const activeAmcRows = (await dbConfig.query(
          `SELECT 1 FROM customer_amc_contracts
           WHERE organization_id = $1 AND customer_product_id = $2
             AND is_deleted = FALSE AND status IN ('Active', 'Expiring')
             AND (end_date IS NULL OR end_date >= $3)
           LIMIT 1`,
          [organizationId, product.customerProductId, todayIso],
        )) as Array<Record<string, unknown>>;
        if (activeAmcRows.length > 0) {
          serviceType = 'AMC';
        }
      }

      const csrService = Container.get(CustomerServiceRequestService);
      await csrService.create(
        organizationId,
        {
          customerId: product.customerId,
          customerType: 'Existing',
          customerProductId: product.customerProductId,
          serviceCategory: 'Installation',
          serviceType,
          serviceLocation: defaultLocation,
          scheduledDate,
          timeSlot,
          priority: 'Medium',
          technicianId: product.installationTechnicianId || null,
          complaintRemarks:
            product.installationNote || `Installation for ${product.productName}`,
          internalNotes: 'Auto-created from Customer Product installation details',
        },
        userId,
      );
    } catch (instErr: unknown) {
      console.warn('Could not sync installation service request for customer product:', instErr);
    }
  }

  async getById(organizationId: string, id: string): Promise<CustomerProductDto> {
    const scope = 'CustomerProduct.getById';
    const found = await this.customerProductRepo.findById(organizationId, id);
    if (!found) {
      throw new ApiError(scope, 'Customer product not found');
    }
    const dto = this.toDto(found);
    if ((!dto.brand || !dto.brand.trim()) && dto.productId && dbConfig.isInitialized) {
      const brandRows = (await dbConfig
        .query(
          `SELECT b.name AS "brandName"
           FROM products p
           INNER JOIN brands b ON b.brand_id = p.brand_id
           WHERE p.organization_id = $1 AND p.product_id = $2
           LIMIT 1`,
          [organizationId, dto.productId],
        )
        .catch(() => [])) as Array<{ brandName?: string | null }>;
      if (brandRows[0]?.brandName) {
        dto.brand = brandRows[0].brandName;
      }
    }
    return dto;
  }

  async list(organizationId: string, filter: ListCustomerProductsQuery): Promise<CustomerProductListResult> {
    const { rows, total } = await this.customerProductRepo.list(organizationId, filter);
    const limit = filter.limit && filter.limit > 0 ? filter.limit : 20;
    const page = filter.page && filter.page > 0 ? filter.page : 1;
    return {
      data: rows.map((r) => this.toDto(r)),
      total,
      page,
      limit,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    };
  }

  async listByCustomer(organizationId: string, customerId: string): Promise<CustomerProductDto[]> {
    const rows = await this.customerProductRepo.listByCustomer(organizationId, customerId);
    return rows.map((r) => this.toDto(r));
  }

  async update(
    id: string,
    input: UpdateCustomerProductInput,
    organizationId: string,
    userId?: string
  ): Promise<CustomerProductDto> {
    const scope = 'CustomerProduct.update';
    const existing = await this.customerProductRepo.findById(organizationId, id);
    if (!existing) {
      throw new ApiError(scope, 'Customer product not found');
    }

    const patch: Partial<CustomerProduct> = {
      updatedBy: userId ?? null,
      updatedDate: unixSeconds(),
    };

    if (input.productType !== undefined) patch.productType = input.productType;
    if (input.productId !== undefined) patch.productId = input.productId;
    if (input.categoryId !== undefined) {
      if (input.categoryId && dbConfig.isInitialized) {
        const catRows = (await dbConfig.query(
          `SELECT product_category_id
           FROM product_categories
           WHERE organization_id = $1 AND product_category_id = $2
           LIMIT 1`,
          [organizationId, input.categoryId],
        )) as Array<{ product_category_id: string }>;
        if (catRows.length === 0) {
          throw new ApiError(scope, 'Product category not found in this organization', 404);
        }
      }
      patch.categoryId = input.categoryId;
    }
    if (input.productName !== undefined) patch.productName = input.productName;
    if (input.brand !== undefined) patch.brand = input.brand;
    if (input.modelName !== undefined) patch.modelName = input.modelName;
    if (input.sku !== undefined) patch.sku = input.sku;
    if (input.quantity !== undefined) patch.quantity = input.quantity;
    if (input.price !== undefined) patch.price = input.price;
    if (input.invoiceNumber !== undefined) patch.invoiceNumber = input.invoiceNumber;
    if (input.serialNumber !== undefined) patch.serialNumber = input.serialNumber;
    if (input.purchaseYear !== undefined) patch.purchaseYear = input.purchaseYear;
    if (input.purchaseDate !== undefined) patch.purchaseDate = input.purchaseDate;
    if (input.referenceBy !== undefined) patch.referenceBy = input.referenceBy;
    if (input.warrantyTimeline !== undefined) {
      const tlNorm = (input.warrantyTimeline || '').trim().toLowerCase();
      const isInputNone = tlNorm === 'none' || tlNorm === 'no warranty' || tlNorm === '0' || tlNorm === '0 months' || !input.warrantyTimeline;
      if (isInputNone) {
        patch.warrantyTimeline = 'None';
        patch.warrantyStartDate = null;
        patch.warrantyEndDate = null;
        patch.warrantyCode = null;
        patch.firstServiceDate = null;
      } else {
        patch.warrantyTimeline = input.warrantyTimeline;
      }
    }
    if (patch.warrantyTimeline !== 'None') {
      if (input.warrantyCode !== undefined) patch.warrantyCode = input.warrantyCode;
      if (input.warrantyStartDate !== undefined) patch.warrantyStartDate = input.warrantyStartDate;
      if (input.warrantyEndDate !== undefined) patch.warrantyEndDate = input.warrantyEndDate;
    }
    if (input.firstServiceDate !== undefined) patch.firstServiceDate = input.firstServiceDate;
    if (input.serviceIntervalMonths !== undefined) patch.serviceIntervalMonths = input.serviceIntervalMonths;
    if (input.installationRequired !== undefined) patch.installationRequired = input.installationRequired;
    if (input.installationDate !== undefined) patch.installationDate = input.installationDate;
    if (input.installationTimeSlot !== undefined) patch.installationTimeSlot = input.installationTimeSlot;
    if (input.installationTechnicianId !== undefined) patch.installationTechnicianId = input.installationTechnicianId;
    if (input.installationTechnicianName !== undefined) patch.installationTechnicianName = input.installationTechnicianName;
    if (input.installationNote !== undefined) patch.installationNote = input.installationNote;
    if (input.installationStatus !== undefined) patch.installationStatus = input.installationStatus;
    if (input.registrationStatus !== undefined) patch.registrationStatus = input.registrationStatus;
    if (input.salesOrderId !== undefined) patch.salesOrderId = input.salesOrderId;
    if (input.salesOrderItemId !== undefined) patch.salesOrderItemId = input.salesOrderItemId;
    if (input.unitIndex !== undefined) patch.unitIndex = input.unitIndex;
    if (input.status !== undefined) patch.status = input.status;
    if (input.notes !== undefined) patch.notes = input.notes;
    if (input.imageUrl !== undefined) patch.imageUrl = input.imageUrl;
    if (input.installedImageUrl !== undefined) patch.installedImageUrl = input.installedImageUrl;

    // If registrationStatus is not explicitly passed, but serialNumber is being set to a non-empty string, mark registration completed
    if (input.registrationStatus === undefined && input.serialNumber && input.serialNumber.trim()) {
      patch.registrationStatus = 'Completed';
    }

    // Auto-compute overall setup status if status is not explicitly passed
    if (input.status === undefined) {
      const effectiveInstStatus = patch.installationStatus ?? existing.installationStatus;
      const effectiveRegStatus = patch.registrationStatus ?? existing.registrationStatus ?? (existing.serialNumber ? 'Completed' : 'Pending');
      const effectiveInstReq = patch.installationRequired !== undefined ? patch.installationRequired : existing.installationRequired;
      patch.status = computeOverallSetupStatus(effectiveInstStatus, effectiveRegStatus, effectiveInstReq);
    }

    const updated = await this.customerProductRepo.update(organizationId, id, patch);
    if (!updated) {
      throw new ApiError(scope, 'Failed to update customer product');
    }

    try {
      const warrantyRepo = Container.get(CustomerWarrantyRepository);
      const isNowNoWarranty =
        updated.warrantyTimeline === 'None' ||
        (!updated.warrantyTimeline && !updated.warrantyStartDate && !updated.warrantyEndDate);

      if (isNowNoWarranty) {
        await warrantyRepo.deleteServicesByProduct(organizationId, id);
      } else if (patch.warrantyTimeline !== undefined || patch.warrantyStartDate !== undefined) {
        await warrantyRepo.deleteServicesByProduct(organizationId, id);
        await warrantyRepo.generateScheduleForProduct(organizationId, updated, userId);
      }
    } catch (wErr: unknown) {
      console.warn('Could not sync warranty schedule on customer product update:', wErr);
    }

    const customer = await this.customerProductRepo.findCustomer(organizationId, updated.customerId);
    await this.syncInstallationServiceRequest(
      organizationId,
      updated,
      customer?.address || customer?.mainArea || customer?.city || 'Customer Site',
      userId,
    );

    return this.toDto(updated);
  }

  async updateNextServiceDate(
    organizationId: string,
    customerProductId: string,
    input: { nextServiceDate: string; reason?: string | null },
    userId?: string | null,
    userName?: string | null,
  ): Promise<{
    customerProductId: string;
    previousDate: string | null;
    nextServiceDate: string;
  }> {
    const scope = 'CustomerProduct.updateNextServiceDate';
    const existing = await this.customerProductRepo.findById(organizationId, customerProductId);
    if (!existing) {
      throw new ApiError(scope, 'Customer product not found', 404);
    }

    const normalizedDate = String(input.nextServiceDate || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(normalizedDate)) {
      throw new ApiError(scope, 'Next service date must be in YYYY-MM-DD format', 400);
    }

    const now = unixSeconds();
    const previousDate = existing.nextServiceDate ?? null;

    await dbConfig.transaction(async (manager) => {
      await manager
        .getRepository(CustomerProduct)
        .createQueryBuilder()
        .update(CustomerProduct)
        .set({
          nextServiceDate: normalizedDate,
          nextServiceDateUpdatedAt: now,
          nextServiceDateUpdatedBy: userName ?? null,
          updatedBy: userId ?? null,
          updatedDate: now,
        })
        .where('organization_id = :organizationId AND customer_product_id = :customerProductId', {
          organizationId,
          customerProductId,
        })
        .execute();

      const activeAmcs = await manager
        .getRepository(CustomerAmcContract)
        .createQueryBuilder('c')
        .where('c.organization_id = :organizationId', { organizationId })
        .andWhere('c.customer_product_id = :customerProductId', { customerProductId })
        .andWhere('c.is_deleted = FALSE')
        .andWhere("c.status IN ('Active', 'Expiring', 'Scheduled')")
        .getMany();

      if (activeAmcs.length > 0) {
        await manager
          .getRepository(CustomerAmcContract)
          .createQueryBuilder()
          .update(CustomerAmcContract)
          .set({ nextServiceDate: normalizedDate, updatedDate: now })
          .where('organization_id = :organizationId', { organizationId })
          .andWhere('customer_product_id = :customerProductId', { customerProductId })
          .andWhere('is_deleted = FALSE')
          .andWhere("status IN ('Active', 'Expiring', 'Scheduled')")
          .execute();
      }

      const todayIst = toIstIsoDateStr();
      const hasWarranty =
        Boolean(existing.warrantyEndDate) && String(existing.warrantyEndDate).slice(0, 10) >= todayIst;
      const serviceCategory = activeAmcs.length > 0 ? 'AMC' : hasWarranty ? 'Warranty' : 'Paid';

      await manager.getRepository(NextServiceDateHistory).save(
        manager.getRepository(NextServiceDateHistory).create({
          organizationId,
          customerId: existing.customerId,
          customerProductId,
          serviceRequestId: null,
          amcContractId: activeAmcs[0]?.amcContractId ?? null,
          serviceCategory,
          previousDate,
          newDate: normalizedDate,
          changeSource: 'MANUAL_EDIT',
          reason: input.reason?.trim() || null,
          changedBy: userName ?? null,
          changedById: userId ?? null,
          changedAt: now,
        }),
      );
    });

    return {
      customerProductId,
      previousDate,
      nextServiceDate: normalizedDate,
    };
  }

  async getNextServiceDateHistory(
    organizationId: string,
    customerProductId: string,
  ): Promise<
    Array<{
      historyId: string;
      serviceCategory: string;
      previousDate: string | null;
      newDate: string;
      changeSource: string;
      reason: string | null;
      changedBy: string | null;
      changedAt: number;
      serviceRequestId: string | null;
    }>
  > {
    const rows = await dbConfig.getRepository(NextServiceDateHistory).find({
      where: { organizationId, customerProductId },
      order: { changedAt: 'DESC' },
      take: 50,
    });
    return rows.map((r) => ({
      historyId: r.historyId,
      serviceCategory: r.serviceCategory,
      previousDate: r.previousDate,
      newDate: r.newDate,
      changeSource: r.changeSource,
      reason: r.reason,
      changedBy: r.changedBy,
      changedAt: Number(r.changedAt),
      serviceRequestId: r.serviceRequestId,
    }));
  }

  async softDelete(id: string, organizationId: string, userId?: string): Promise<{ success: boolean }> {
    const existing = await this.customerProductRepo.findById(organizationId, id);
    const success = await this.customerProductRepo.softDelete(organizationId, id, userId);

    if (success && existing && existing.productId && existing.productType === 'catalog') {
      try {
        const qtyToRestore = Math.max(1, Number(existing.quantity) || 1);
        const prodRepo = dbConfig.getRepository(Product);
        const prod = await prodRepo.findOne({ where: { organizationId, productId: existing.productId } });
        if (prod) {
          await prodRepo
            .createQueryBuilder()
            .update()
            .set({ stock: () => 'stock + :qtyToRestore', updatedDate: unixSeconds() })
            .where('organization_id = :organizationId AND product_id = :productId')
            .setParameters({ organizationId, productId: existing.productId, qtyToRestore })
            .execute();

          const txRepo = dbConfig.getRepository(InventoryTransaction);
          await txRepo.insert({
            organizationId,
            productId: existing.productId,
            sparePartId: null,
            referenceId: existing.customerProductId,
            referenceType: 'CUSTOMER_PRODUCT_DELETED',
            transactionType: 'IN',
            quantityIn: qtyToRestore,
            quantityOut: 0,
            previousBalance: Number(prod.stock ?? 0),
            newBalance: Number(prod.stock ?? 0) + qtyToRestore,
            remarks: `Cancelled/deleted customer product: ${existing.productName}`,
            createdBy: userId || null,
            transactionDate: unixSeconds(),
          });
        }
      } catch (rErr: unknown) {
        console.warn('Could not restore inventory stock on customer product deletion:', rErr);
      }
    }

    return { success };
  }

  async getServiceSchedule(
    organizationId: string,
    query: ServiceScheduleQuery,
  ): Promise<ServiceScheduleResponseDto> {
    const todayIso = toIstIsoDateStr();
    const rawRows = (await dbConfig.query(
      `WITH active_amc AS (
         SELECT DISTINCT ON (amc.customer_product_id)
           amc.amc_contract_id,
           amc.customer_product_id,
           amc.contract_number,
           amc.start_date,
           amc.end_date,
           COALESCE(ap.name, 'AMC Plan') AS plan_name,
           COALESCE(ap.visits, 0)::int AS plan_visits,
           COALESCE(ap.validity_months, 12)::int AS plan_validity_months
         FROM customer_amc_contracts amc
         LEFT JOIN amc_plans ap ON ap.amc_plan_id = amc.amc_plan_id
         WHERE amc.organization_id = $1
           AND amc.is_deleted = FALSE
           AND COALESCE(amc.status, '') IN ('Active', 'Expiring', 'Scheduled')
           AND (amc.start_date IS NULL OR LEFT(amc.start_date, 10) <= $2)
           AND (amc.end_date IS NULL OR LEFT(amc.end_date, 10) >= $2)
         ORDER BY amc.customer_product_id,
           CASE WHEN amc.status = 'Active' THEN 0 ELSE 1 END,
           amc.end_date DESC NULLS LAST,
           amc.created_date DESC
       ),
       completed_srv AS (
         SELECT DISTINCT ON (customer_product_id)
           customer_product_id,
           service_date,
           service_number
         FROM (
           SELECT
             csr.customer_product_id,
             COALESCE(
               CASE WHEN csr.completed_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN LEFT(csr.completed_date, 10) ELSE NULL END,
               CASE WHEN csr.scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN LEFT(csr.scheduled_date, 10) ELSE NULL END
             ) AS service_date,
             csr.request_number AS service_number
           FROM customer_service_requests csr
           WHERE csr.organization_id = $1
             AND csr.is_deleted = FALSE
             AND csr.customer_product_id IS NOT NULL
             AND csr.status = 'Completed'
             AND COALESCE(csr.approval_status, 'approved') = 'approved'
           UNION ALL
           SELECT
             cws.customer_product_id,
             COALESCE(
               CASE WHEN cws.completed_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN LEFT(cws.completed_date, 10) ELSE NULL END,
               CASE WHEN cws.scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN LEFT(cws.scheduled_date, 10) ELSE NULL END
             ) AS service_date,
             cws.service_number AS service_number
           FROM customer_warranty_services cws
           WHERE cws.organization_id = $1
             AND cws.is_deleted = FALSE
             AND cws.customer_product_id IS NOT NULL
             AND cws.status = 'Completed'
         ) all_done
         WHERE service_date IS NOT NULL
         ORDER BY customer_product_id, service_date DESC
       ),
       amc_visit_counts AS (
         SELECT
           aa.customer_product_id,
           COUNT(*)::int AS completed_count
         FROM active_amc aa
         INNER JOIN amc_service_visits v
           ON v.amc_contract_id = aa.amc_contract_id
          AND v.organization_id = $1
          AND v.is_deleted = FALSE
          AND v.status = 'Completed'
         GROUP BY aa.customer_product_id
       ),
       warranty_visit_counts AS (
         SELECT
           cws.customer_product_id,
           COUNT(*) FILTER (WHERE cws.status = 'Completed')::int AS completed_count,
           COUNT(*)::int AS total_count
         FROM customer_warranty_services cws
         WHERE cws.organization_id = $1
           AND cws.is_deleted = FALSE
         GROUP BY cws.customer_product_id
       ),
       open_srv AS (
         SELECT DISTINCT ON (customer_product_id)
           customer_product_id,
           scheduled_date,
           service_number,
           status
         FROM (
           SELECT
             csr.customer_product_id,
             LEFT(csr.scheduled_date, 10) AS scheduled_date,
             csr.request_number AS service_number,
             CASE
               WHEN csr.status = 'Completed' AND COALESCE(csr.approval_status, 'approved') = 'pending'
                 THEN 'Pending Approval'
               ELSE csr.status
             END AS status
           FROM customer_service_requests csr
           WHERE csr.organization_id = $1
             AND csr.is_deleted = FALSE
             AND csr.customer_product_id IS NOT NULL
             AND (
               csr.status IN ('Scheduled', 'Assigned', 'In Progress')
               OR (csr.status = 'Completed' AND COALESCE(csr.approval_status, 'approved') = 'pending')
             )
             AND csr.scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
           UNION ALL
           SELECT
             cws.customer_product_id,
             LEFT(cws.scheduled_date, 10) AS scheduled_date,
             cws.service_number AS service_number,
             cws.status
           FROM customer_warranty_services cws
           WHERE cws.organization_id = $1
             AND cws.is_deleted = FALSE
             AND cws.customer_product_id IS NOT NULL
             AND cws.status IN ('Scheduled', 'Assigned', 'In Progress')
             AND cws.scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
         ) all_open
         ORDER BY customer_product_id, scheduled_date ASC
       )
       SELECT
         cp.customer_product_id AS "customerProductId",
         cp.customer_id AS "customerId",
         COALESCE(NULLIF(TRIM(c.code), ''), '—') AS "customerCode",
         COALESCE(NULLIF(TRIM(c.name), ''), 'Unnamed Customer') AS "customerName",
         COALESCE(NULLIF(TRIM(c.phone), ''), '—') AS "customerPhone",
         NULLIF(TRIM(c.address), '') AS "customerAddress",
         COALESCE(NULLIF(TRIM(c.customer_segment), ''), 'B2C') AS "customerSegment",
         COALESCE(c.is_guest, FALSE) AS "isGuest",
         c.zone_id AS "zoneId",
         COALESCE(NULLIF(TRIM(z.name), ''), 'Unassigned') AS "zoneName",
         COALESCE(NULLIF(TRIM(c.main_area), ''), NULLIF(TRIM(c.city), ''), 'Unassigned') AS area,
         c.customer_category_id AS "categoryId",
         COALESCE(NULLIF(TRIM(cc.name), ''), 'Uncategorized') AS "categoryName",
         c.customer_type_id AS "customerTypeId",
         COALESCE(NULLIF(TRIM(ct.name), ''), 'Standard') AS "customerTypeName",
         cp.product_id AS "productId",
         COALESCE(cp.category_id, p.category_id) AS "productCategoryId",
         COALESCE(NULLIF(TRIM(pc.name), ''), 'Uncategorized') AS "productCategoryName",
         COALESCE(cp.product_type, 'catalog') AS "productType",
         cp.product_name AS "productName",
         cp.brand AS brand,
         cp.model_name AS "modelName",
         cp.serial_number AS "serialNumber",
         cp.purchase_date AS "purchaseDate",
         cp.installation_date AS "installationDate",
         cp.first_service_date AS "firstServiceDate",
         cp.next_service_date AS "cpNextServiceDate",
         cp.last_completed_service_date AS "cpLastCompletedServiceDate",
         cp.warranty_start_date AS "warrantyStartDate",
         cp.warranty_end_date AS "warrantyEndDate",
         cp.warranty_timeline AS "warrantyTimeline",
         cp.service_interval_months AS "cpServiceIntervalMonths",
         p.service_interval_months AS "prodServiceIntervalMonths",
         p.warranty_months AS "prodWarrantyMonths",
         w.duration AS "warrantyMasterDuration",
         w.visits AS "warrantyMasterVisits",
         COALESCE(wvc.completed_count, 0)::int AS "warrantyCompletedVisits",
         COALESCE(wvc.total_count, 0)::int AS "warrantyScheduledVisits",
         cp.created_date AS "createdDate",
         aa.amc_contract_id AS "amcContractId",
         aa.contract_number AS "amcContractNumber",
         aa.plan_name AS "amcPlanName",
         aa.start_date AS "amcStartDate",
         aa.end_date AS "amcEndDate",
         aa.plan_visits AS "amcVisitsTotal",
         aa.plan_validity_months AS "amcValidityMonths",
         COALESCE(avc.completed_count, 0)::int AS "amcCompletedVisits",
         cs.service_date AS "lastServiceDate",
         cs.service_number AS "lastServiceNumber",
         os.scheduled_date AS "openServiceDate",
         os.service_number AS "openServiceNumber",
         os.status AS "openServiceStatus"
       FROM customer_products cp
       INNER JOIN customers c ON c.customer_id = cp.customer_id AND c.is_deleted = FALSE
       LEFT JOIN locations z ON z.location_id = c.zone_id
       LEFT JOIN customer_categories cc ON cc.customer_category_id = c.customer_category_id
       LEFT JOIN customer_types ct ON ct.customer_type_id = c.customer_type_id
       LEFT JOIN products p ON p.product_id = cp.product_id
       LEFT JOIN product_categories pc ON pc.product_category_id = COALESCE(cp.category_id, p.category_id)
       LEFT JOIN warranties w ON w.warranty_id = p.warranty_id
       LEFT JOIN warranty_visit_counts wvc ON wvc.customer_product_id = cp.customer_product_id
       LEFT JOIN active_amc aa ON aa.customer_product_id = cp.customer_product_id
       LEFT JOIN amc_visit_counts avc ON avc.customer_product_id = cp.customer_product_id
       LEFT JOIN completed_srv cs ON cs.customer_product_id = cp.customer_product_id
       LEFT JOIN open_srv os ON os.customer_product_id = cp.customer_product_id
       WHERE cp.organization_id = $1
         AND cp.is_deleted = FALSE
         AND (
           COALESCE(cp.service_required, TRUE) = TRUE
           OR cs.service_date IS NOT NULL
           OR os.scheduled_date IS NOT NULL
         )
         AND (
           COALESCE(c.is_guest, FALSE) = FALSE
           OR cs.service_date IS NOT NULL
           OR NULLIF(TRIM(cp.next_service_date), '') IS NOT NULL
           OR NULLIF(TRIM(cp.last_completed_service_date), '') IS NOT NULL
         )
       ORDER BY cp.created_date DESC`,
      [organizationId, todayIso],
    )) as RawServiceScheduleRow[];

    const computed = rawRows.map((row) => computeProductServiceSchedule(row, todayIso));

    const zoneMap = new Map<string, string>();
    const areaMap = new Map<string, { label: string; zoneId: string | null }>();
    const productSet = new Set<string>();
    const productCategoryMap = new Map<string, string>();
    const categoryMap = new Map<string, string>();
    const typeMap = new Map<string, string>();

    for (const item of computed) {
      if (item.zoneId && item.zoneName !== 'Unassigned') {
        zoneMap.set(item.zoneId, item.zoneName);
      }
      if (item.area && item.area !== 'Unassigned') {
        areaMap.set(item.area, { label: item.area, zoneId: item.zoneId });
      }
      if (item.productName) {
        productSet.add(item.productName);
      }
      if (item.productCategoryId && item.productCategoryName && item.productCategoryName !== 'Uncategorized') {
        productCategoryMap.set(item.productCategoryId, item.productCategoryName);
      }
      if (item.categoryId && item.categoryName !== 'Uncategorized') {
        categoryMap.set(item.categoryId, item.categoryName);
      }
      if (item.customerTypeId && item.customerTypeName !== 'Standard') {
        typeMap.set(item.customerTypeId, item.customerTypeName);
      }
    }

    const toSortedOptions = (entries: Iterable<[string, string]>): ServiceScheduleFilterOption[] =>
      Array.from(entries)
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label));

    const baseFiltered = computed.filter((item) => {
      if (query.zoneId && item.zoneId !== query.zoneId) return false;
      if (query.area && item.area.toLowerCase() !== query.area.toLowerCase()) return false;
      if (query.productName && item.productName.toLowerCase() !== query.productName.toLowerCase()) return false;
      if (query.productCategoryId && item.productCategoryId !== query.productCategoryId) return false;
      if (query.categoryId && item.categoryId !== query.categoryId) return false;
      if (query.customerTypeId && item.customerTypeId !== query.customerTypeId) return false;
      if (query.search) {
        const q = query.search.toLowerCase();
        const hay = [
          item.customerName,
          item.customerCode,
          item.customerPhone,
          item.productName,
          item.serialNumber ?? '',
          item.zoneName,
          item.area,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (!matchesDuePeriod(item.nextServiceDate, todayIso, query.duePeriod ?? 'all', query.fromDate, query.toDate, item.isPendingMissed)) {
        return false;
      }
      return true;
    });

    const tabCounts = {
      all: baseFiltered.length,
      amc: baseFiltered.filter((x) => x.coverageTag === 'AMC').length,
      warranty: baseFiltered.filter((x) => x.coverageTag === 'Warranty').length,
      paid: baseFiltered.filter((x) => x.coverageTag === 'Paid').length,
      pending: baseFiltered.filter((x) => x.isPendingMissed).length,
    };

    const tab = query.tab ?? 'all';
    const tabFiltered = baseFiltered.filter((item) => {
      if (tab === 'amc') return item.coverageTag === 'AMC';
      if (tab === 'warranty') return item.coverageTag === 'Warranty';
      if (tab === 'paid') return item.coverageTag === 'Paid';
      if (tab === 'pending') return item.isPendingMissed;
      return true;
    });

    tabFiltered.sort((a, b) => {
      const aActive = Boolean(a.openServiceNumber);
      const bActive = Boolean(b.openServiceNumber);
      if (aActive !== bActive) return aActive ? -1 : 1;
      if (!a.nextServiceDate && !b.nextServiceDate) return 0;
      if (!a.nextServiceDate) return 1;
      if (!b.nextServiceDate) return -1;
      return a.nextServiceDate.localeCompare(b.nextServiceDate);
    });

    const total = tabFiltered.length;
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.max(1, query.limit ?? 25);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const items = query.exportAll
      ? tabFiltered
      : tabFiltered.slice((page - 1) * limit, page * limit);

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
      tabCounts,
      filterOptions: {
        zones: toSortedOptions(zoneMap.entries()),
        areas: Array.from(areaMap.entries())
          .map(([value, info]) => ({ value, label: info.label, zoneId: info.zoneId }))
          .sort((a, b) => a.label.localeCompare(b.label)),
        products: Array.from(productSet)
          .sort((a, b) => a.localeCompare(b))
          .map((name) => ({ value: name, label: name })),
        productCategories: toSortedOptions(productCategoryMap.entries()),
        categories: toSortedOptions(categoryMap.entries()),
        customerTypes: toSortedOptions(typeMap.entries()),
      },
    };
  }
}

export interface RawServiceScheduleRow {
  customerProductId: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  customerPhone: string;
  customerAddress?: string | null;
  customerSegment: string;
  zoneId: string | null;
  zoneName: string;
  area: string;
  categoryId: string | null;
  categoryName: string;
  customerTypeId: string | null;
  customerTypeName: string;
  isGuest?: boolean;
  productId: string | null;
  productCategoryId?: string | null;
  productCategoryName?: string | null;
  productType: 'catalog' | 'existing';
  productName: string;
  brand: string | null;
  modelName: string | null;
  serialNumber: string | null;
  purchaseDate: string | null;
  installationDate: string | null;
  firstServiceDate: string | null;
  cpNextServiceDate?: string | null;
  cpLastCompletedServiceDate?: string | null;
  warrantyStartDate?: string | null;
  warrantyEndDate: string | null;
  warrantyTimeline?: string | null;
  cpServiceIntervalMonths: number | null;
  prodServiceIntervalMonths: number | null;
  prodWarrantyMonths?: number | null;
  warrantyMasterDuration?: string | null;
  warrantyMasterVisits?: number | null;
  warrantyCompletedVisits?: number | null;
  warrantyScheduledVisits?: number | null;
  createdDate: number | string;
  amcContractId: string | null;
  amcContractNumber: string | null;
  amcPlanName: string | null;
  amcStartDate?: string | null;
  amcEndDate: string | null;
  amcVisitsTotal: number | null;
  amcValidityMonths: number | null;
  amcCompletedVisits: number | null;
  lastServiceDate: string | null;
  lastServiceNumber: string | null;
  openServiceDate: string | null;
  openServiceNumber: string | null;
  openServiceStatus: string | null;
}

export function toIstIsoDateStr(date: Date = new Date()): string {
  const ist = new Date(date.getTime() + 19800 * 1000);
  return ist.toISOString().slice(0, 10);
}

function extractIsoDateOnly(val?: string | number | null): string | null {
  if (val === undefined || val === null || val === '') return null;
  if (typeof val === 'number') {
    const ms = val < 10000000000 ? val * 1000 : val;
    const d = new Date(ms);
    return !isNaN(d.getTime()) ? toIstIsoDateStr(d) : null;
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    const ms = n < 10000000000 ? n * 1000 : n;
    const d = new Date(ms);
    return !isNaN(d.getTime()) ? toIstIsoDateStr(d) : null;
  }
  const d = new Date(s);
  return !isNaN(d.getTime()) ? toIstIsoDateStr(d) : null;
}

export function addMonthsToIso(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const totalMonths = (m - 1) + months;
  const targetYear = y + Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, lastDayOfTargetMonth);
  return new Date(Date.UTC(targetYear, targetMonth, clampedDay)).toISOString().slice(0, 10);
}

function diffIsoDays(targetIso: string, baseIso: string): number {
  const t = Date.parse(`${targetIso}T00:00:00Z`);
  const b = Date.parse(`${baseIso}T00:00:00Z`);
  return Math.round((t - b) / 86400000);
}

function parseDurationMonths(
  durationStr?: string | null,
  startIso?: string | null,
  endIso?: string | null,
  fallbackMonths?: number | null,
): number {
  if (durationStr) {
    const match = durationStr.match(/(\d+)\s*(year|yr|month|mo)/i);
    if (match) {
      const n = Number(match[1]);
      if (n > 0) {
        return /year|yr/i.test(match[2]) ? n * 12 : n;
      }
    }
    const bare = durationStr.match(/\d+/);
    if (bare && Number(bare[0]) > 0) {
      return Number(bare[0]);
    }
  }
  if (fallbackMonths && fallbackMonths > 0) return fallbackMonths;
  if (startIso && endIso && endIso > startIso) {
    const days = diffIsoDays(endIso, startIso);
    const approxMonths = Math.max(1, Math.round(days / 30.4375));
    return approxMonths;
  }
  return 12;
}

export function matchesDuePeriod(
  nextServiceDate: string | null,
  todayIso: string,
  duePeriod: NonNullable<ServiceScheduleQuery['duePeriod']>,
  fromDate?: string,
  toDate?: string,
  isPendingMissed?: boolean,
): boolean {
  if (duePeriod === 'all') return true;
  if (!nextServiceDate) return duePeriod === 'overdue' && Boolean(isPendingMissed);
  if (duePeriod === 'overdue') return nextServiceDate < todayIso || Boolean(isPendingMissed);
  if (duePeriod === 'today') return nextServiceDate === todayIso;
  if (duePeriod === 'this_week') {
    const diff = diffIsoDays(nextServiceDate, todayIso);
    return diff >= 0 && diff <= 7;
  }
  if (duePeriod === 'this_month') {
    return nextServiceDate.slice(0, 7) === todayIso.slice(0, 7);
  }
  if (duePeriod === 'last_month') {
    const [y, m] = todayIso.split('-').map(Number);
    const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
    return nextServiceDate.slice(0, 7) === prev;
  }
  if (duePeriod === 'custom') {
    if (fromDate && nextServiceDate < fromDate) return false;
    if (toDate && nextServiceDate > toDate) return false;
    return true;
  }
  return true;
}

export function computeProductServiceSchedule(
  row: RawServiceScheduleRow,
  todayIso: string,
): ServiceScheduleItemDto {
  const warrantyStartIso = extractIsoDateOnly(row.warrantyStartDate);
  let warrantyEndIso = extractIsoDateOnly(row.warrantyEndDate);
  if (!warrantyEndIso && warrantyStartIso && row.warrantyTimeline) {
    const tl = String(row.warrantyTimeline).trim().toLowerCase();
    if (tl && tl !== 'none' && tl !== 'no warranty' && tl !== '0' && tl !== '0 months') {
      const derivedMonths = parseDurationMonths(row.warrantyTimeline, warrantyStartIso, null, 0);
      if (derivedMonths > 0) {
        const d = new Date(`${warrantyStartIso}T00:00:00Z`);
        if (!isNaN(d.getTime())) {
          d.setUTCMonth(d.getUTCMonth() + derivedMonths);
          warrantyEndIso = d.toISOString().slice(0, 10);
        }
      }
    }
  }
  const amcStartIso = extractIsoDateOnly(row.amcStartDate);
  const amcEndIso = extractIsoDateOnly(row.amcEndDate);
  const hasActiveAmc = Boolean(row.amcContractId);
  const hasActiveWarranty = !hasActiveAmc && Boolean(warrantyEndIso && warrantyEndIso >= todayIso);
  const coverageTag: CoverageTag = hasActiveAmc ? 'AMC' : hasActiveWarranty ? 'Warranty' : 'Paid';

  const amcVisitsTotal = Number(row.amcVisitsTotal ?? 0);
  const amcValidityMonths = parseDurationMonths(
    null,
    amcStartIso,
    amcEndIso,
    row.amcValidityMonths ?? 12,
  );
  const amcCompletedVisits = Number(row.amcCompletedVisits ?? 0);

  const warrantyVisitsTotal = Number(row.warrantyMasterVisits ?? row.warrantyScheduledVisits ?? 0);
  const warrantyCompletedVisits = Number(row.warrantyCompletedVisits ?? 0);
  const warrantyDurationMonths = parseDurationMonths(
    row.warrantyMasterDuration ?? row.warrantyTimeline,
    warrantyStartIso,
    warrantyEndIso,
    row.prodWarrantyMonths ?? 12,
  );

  const explicitInterval =
    row.cpServiceIntervalMonths && row.cpServiceIntervalMonths > 0
      ? Number(row.cpServiceIntervalMonths)
      : row.prodServiceIntervalMonths && row.prodServiceIntervalMonths > 0
        ? Number(row.prodServiceIntervalMonths)
        : null;

  const intervalMonths: number | null = null;
  let serviceLimitLabel = 'Manual Next Date';

  if (coverageTag === 'AMC') {
    serviceLimitLabel =
      amcVisitsTotal > 0 ? `${amcVisitsTotal} Services · ${amcValidityMonths} Mo` : `AMC · ${amcValidityMonths} Mo`;
  } else if (coverageTag === 'Warranty') {
    serviceLimitLabel =
      warrantyVisitsTotal > 0
        ? `${warrantyVisitsTotal} Services · ${warrantyDurationMonths} Mo`
        : `Warranty · ${warrantyDurationMonths} Mo`;
  } else if (explicitInterval) {
    serviceLimitLabel = 'Manual Next Date';
  }

  const lastServiceIso =
    extractIsoDateOnly(row.cpLastCompletedServiceDate) ?? extractIsoDateOnly(row.lastServiceDate);
  const openServiceIso = extractIsoDateOnly(row.openServiceDate);
  const manualNextIso = extractIsoDateOnly(row.cpNextServiceDate);

  const isValidUpcomingOpenService =
    Boolean(openServiceIso) &&
    (!lastServiceIso || openServiceIso! >= lastServiceIso);

  const nextServiceDate: string | null =
    manualNextIso ?? (isValidUpcomingOpenService && openServiceIso ? openServiceIso : null);
  const missedCyclesCount = nextServiceDate && nextServiceDate < todayIso ? 1 : 0;
  const missedCycleDates: string[] =
    nextServiceDate && nextServiceDate < todayIso ? [nextServiceDate] : [];

  let expiredEntitlementNote: string | null = null;
  if (!hasActiveAmc && !hasActiveWarranty && warrantyEndIso && warrantyEndIso < todayIso) {
    const unused = warrantyVisitsTotal > 0 ? Math.max(0, warrantyVisitsTotal - warrantyCompletedVisits) : 0;
    expiredEntitlementNote =
      unused > 0
        ? `Warranty Expired (${unused} unused service${unused > 1 ? 's' : ''} expired)`
        : 'Warranty Expired';
  }

  const daysUntilDue = nextServiceDate ? diffIsoDays(nextServiceDate, todayIso) : null;
  const isOverdue = daysUntilDue !== null && daysUntilDue < 0;
  const isPendingMissed = isOverdue || missedCyclesCount > 0;

  const pastServiceStatus: PastServiceStatus = lastServiceIso
    ? isPendingMissed
      ? 'Missed'
      : 'Given'
    : isPendingMissed
      ? 'Not Taken'
      : 'Initial Due';

  const dueStatus: ServiceDueStatus =
    daysUntilDue === null
      ? 'Not Scheduled'
      : daysUntilDue < 0
        ? 'Overdue'
        : daysUntilDue === 0
          ? 'Due Today'
          : daysUntilDue <= 15
            ? 'Due Soon'
            : 'Upcoming';

  const completedVisitsCount =
    coverageTag === 'AMC'
      ? Number(row.amcCompletedVisits ?? 0)
      : coverageTag === 'Warranty'
        ? Number(row.warrantyCompletedVisits ?? 0)
        : undefined;
  const totalVisitsCount =
    coverageTag === 'AMC'
      ? amcVisitsTotal
      : coverageTag === 'Warranty'
        ? warrantyVisitsTotal
        : undefined;
  const remainingVisitsCount =
    totalVisitsCount !== undefined && completedVisitsCount !== undefined
      ? Math.max(0, totalVisitsCount - completedVisitsCount)
      : undefined;

  return {
    customerProductId: row.customerProductId,
    customerId: row.customerId,
    customerCode: row.customerCode,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    customerAddress: row.customerAddress ?? null,
    customerSegment: row.customerSegment,
    zoneId: row.zoneId,
    zoneName: row.zoneName,
    area: row.area,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    customerTypeId: row.customerTypeId,
    customerTypeName: row.customerTypeName,
    isGuest: Boolean(row.isGuest),
    productId: row.productId,
    productCategoryId: row.productCategoryId ?? null,
    productCategoryName: row.productCategoryName ?? null,
    productType: row.productType,
    productName: row.productName,
    brand: row.brand,
    modelName: row.modelName,
    serialNumber: row.serialNumber,
    coverageTag,
    amcContractNumber: row.amcContractNumber,
    amcPlanName: row.amcPlanName,
    amcEndDate: amcEndIso,
    warrantyEndDate: warrantyEndIso,
    intervalMonths,
    serviceLimitLabel,
    completedVisitsCount,
    totalVisitsCount,
    remainingVisitsCount,
    lastServiceDate: lastServiceIso,
    lastServiceNumber: row.lastServiceNumber,
    pastServiceStatus,
    nextServiceDate,
    openServiceNumber: row.openServiceNumber,
    openServiceStatus: row.openServiceStatus,
    dueStatus,
    daysUntilDue,
    missedCyclesCount,
    missedCycleDates,
    expiredEntitlementNote,
    isPendingMissed,
  };
}

