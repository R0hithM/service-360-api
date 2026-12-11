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
      sourceType: entity.sourceType ?? 'lead_source',
      leadSourceId: entity.leadSourceId ?? null,
      referralId: entity.referralId ?? null,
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
    const instStatus = input.installationStatus ?? (instRequired ? 'Pending' : 'Not Required');
    const regStatus = input.registrationStatus ?? (input.serialNumber && input.serialNumber.trim() ? 'Completed' : 'Pending');
    const status = input.status ?? computeOverallSetupStatus(instStatus, regStatus, instRequired);

    const inputTl = (input.warrantyTimeline || '').trim().toLowerCase();
    const isNoWarranty = inputTl === 'none' || inputTl === 'no warranty' || inputTl === '0' || inputTl === '0 months';
    const finalWarrantyCode = isNoWarranty ? null : (input.warrantyCode ?? null);
    const finalWarrantyTimeline = isNoWarranty ? 'None' : (input.warrantyTimeline ?? null);
    const finalWarrantyStartDate = isNoWarranty ? null : (input.warrantyStartDate ?? null);
    const finalWarrantyEndDate = isNoWarranty ? null : (input.warrantyEndDate ?? null);
    const finalFirstServiceDate = isNoWarranty ? null : (input.firstServiceDate ?? null);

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
      sourceType: input.sourceType ?? (input.referralId ? 'referral' : 'lead_source'),
      leadSourceId: input.leadSourceId ?? null,
      referralId: input.referralId ?? null,
      referenceBy: input.referenceBy ?? null,
      warrantyCode: finalWarrantyCode,
      warrantyTimeline: finalWarrantyTimeline,
      warrantyStartDate: finalWarrantyStartDate,
      warrantyEndDate: finalWarrantyEndDate,
      firstServiceDate: finalFirstServiceDate,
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
    if (input.productId) {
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

      const serviceType =
        product.warrantyTimeline && product.warrantyTimeline !== 'None'
          ? 'Warranty'
          : 'Paid Service';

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
      if (input.firstServiceDate !== undefined) patch.firstServiceDate = input.firstServiceDate;
    }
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
}

