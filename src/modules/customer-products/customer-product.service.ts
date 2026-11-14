import { Container, Service } from 'typedi';
import { In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { CustomerProduct } from '../../models/entities/customer-product';
import { CustomerSparePart } from '../../models/entities/customer-spare-part';
import { Product } from '../../models/entities/product';
import { SparePart } from '../../models/entities/spare-part';
import { unixSeconds } from '../../utils/unix-time';
import { CustomerWarrantyRepository } from '../customer-warranties/customer-warranty.repository';
import { CustomerProductRepository } from './customer-product.repository';
import {
  CreateCustomerProductInput,
  CustomerProductDto,
  CustomerProductListResult,
  ListCustomerProductsQuery,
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
    return {
      id: entity.customerProductId,
      customerId: entity.customerId,
      customerName: entity.customer?.name,
      customerPhone: entity.customer?.phone,
      productType: entity.productType,
      productId: entity.productId,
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
      referenceBy: entity.referenceBy,
      warrantyCode: entity.warrantyCode,
      warrantyTimeline: entity.warrantyTimeline,
      warrantyStartDate: entity.warrantyStartDate,
      warrantyEndDate: entity.warrantyEndDate,
      firstServiceDate: entity.firstServiceDate,
      installationRequired: entity.installationRequired,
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

    const instRequired = input.installationRequired ?? false;
    const instStatus = input.installationStatus ?? (instRequired ? 'Pending' : 'Not Required');
    const regStatus = input.registrationStatus ?? (input.serialNumber && input.serialNumber.trim() ? 'Completed' : 'Pending');
    const status = input.status ?? computeOverallSetupStatus(instStatus, regStatus, instRequired);

    const created = await this.customerProductRepo.create({
      organizationId,
      customerId: input.customerId,
      productType,
      productId: input.productId ?? null,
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
      referenceBy: input.referenceBy ?? null,
      warrantyCode: input.warrantyCode ?? null,
      warrantyTimeline: input.warrantyTimeline ?? null,
      warrantyStartDate: input.warrantyStartDate ?? null,
      warrantyEndDate: input.warrantyEndDate ?? null,
      firstServiceDate: input.firstServiceDate ?? null,
      installationRequired: instRequired,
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
      isDeleted: false,
      createdBy: userId ?? null,
      updatedBy: userId ?? null,
      createdDate: now,
      updatedDate: now,
    });

    // Update customer products count
    const totalCount = await this.customerProductRepo.countByCustomer(organizationId, input.customerId);
    await this.customerProductRepo.updateCustomerProductsCount(organizationId, input.customerId, totalCount);

    // If product has compatible spares configured in master, automatically map them to the customer profile
    if (input.productId) {
      try {
        const prodRepo = dbConfig.getRepository(Product);
        const masterProduct = await prodRepo.findOne({
          where: { organizationId, productId: input.productId },
        });

        if (masterProduct && Array.isArray(masterProduct.spares) && masterProduct.spares.length > 0) {
          const cspRepo = dbConfig.getRepository(CustomerSparePart);
          const rawSpareIds: string[] = [];
          const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

          for (const spItem of masterProduct.spares) {
            let partIdentifier = '';
            if (Array.isArray(spItem)) {
              partIdentifier = String(spItem[0] || '').trim();
            } else if (spItem && typeof spItem === 'object') {
              const spObj = spItem as Record<string, unknown>;
              partIdentifier = String(
                spObj.partName || spObj.name || spObj.spareId || spObj.sparePartId || ''
              ).trim();
            }
            if (partIdentifier && uuidRegex.test(partIdentifier)) {
              rawSpareIds.push(partIdentifier);
            }
          }

          const spareMasterMap = new Map<string, SparePart>();
          if (rawSpareIds.length > 0) {
            const distinctSpareIds = Array.from(new Set(rawSpareIds));
            const masterSpares = await dbConfig.getRepository(SparePart).find({
              where: { organizationId, sparePartId: In(distinctSpareIds) },
            });
            masterSpares.forEach((ms) => spareMasterMap.set(ms.sparePartId, ms));
          }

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
                spObj.partName || spObj.name || spObj.spareId || spObj.sparePartId || ''
              ).trim();
              qty = Math.max(1, Number(spObj.quantity || spObj.qty) || 1);
              warrantyMonths = parseWarrantyMonthsSafe(spObj.warrantyMonths ?? spObj.warranty);
            }

            if (!partIdentifier) continue;

            const spareFromMaster = spareMasterMap.get(partIdentifier);
            const partName = spareFromMaster ? spareFromMaster.name : partIdentifier;
            const partCode = spareFromMaster ? spareFromMaster.code : null;
            const sku = spareFromMaster ? spareFromMaster.sku : null;
            const sparePartId = spareFromMaster
              ? spareFromMaster.sparePartId
              : uuidRegex.test(partIdentifier)
              ? partIdentifier
              : null;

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
              invoiceNumber: created.invoiceNumber ?? null,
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

    try {
      const warrantyRepo = Container.get(CustomerWarrantyRepository);
      await warrantyRepo.generateScheduleForProduct(organizationId, created, userId);
    } catch (wErr: unknown) {
      console.warn('Could not auto-generate warranty schedule for customer product:', wErr);
    }

    const reloaded = await this.customerProductRepo.findById(organizationId, created.customerProductId);
    return this.toDto(reloaded || created);
  }

  async getById(organizationId: string, id: string): Promise<CustomerProductDto> {
    const scope = 'CustomerProduct.getById';
    const found = await this.customerProductRepo.findById(organizationId, id);
    if (!found) {
      throw new ApiError(scope, 'Customer product not found');
    }
    return this.toDto(found);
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
    if (input.warrantyCode !== undefined) patch.warrantyCode = input.warrantyCode;
    if (input.warrantyTimeline !== undefined) patch.warrantyTimeline = input.warrantyTimeline;
    if (input.warrantyStartDate !== undefined) patch.warrantyStartDate = input.warrantyStartDate;
    if (input.warrantyEndDate !== undefined) patch.warrantyEndDate = input.warrantyEndDate;
    if (input.firstServiceDate !== undefined) patch.firstServiceDate = input.firstServiceDate;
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
    return this.toDto(updated);
  }

  async softDelete(id: string, organizationId: string, userId?: string): Promise<{ success: boolean }> {
    const success = await this.customerProductRepo.softDelete(organizationId, id, userId);
    return { success };
  }
}

