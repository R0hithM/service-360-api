import { Service } from 'typedi';
import { In, QueryFailedError } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { MasterFieldChanges } from '../../models/entities/master-audit-log';
import { Product } from '../../models/entities/product';
import { SparePart } from '../../models/entities/spare-part';
import { Tax } from '../../models/entities/tax';
import { unixSeconds } from '../../utils/unix-time';
import { MasterAuditRepository } from './master-audit.repository';
import { MasterRepository } from './master.repository';
import {
  MASTER_CONFIGS,
  MasterEntity,
  MasterResourceKey,
} from './masters.config';
import { AUDIT_FIELDS, buildUpdatePatch, generateAutoBarcode } from './masters.mapper';
import { MediaService } from '../media/media.service';
import { MediaRef } from '../media/media.schema';
import {
  CreateMasterInput,
  ListMastersQuery,
  MasterAuditRecord,
  MasterCounts,
  MasterListResult,
  MasterOption,
  MasterOptionOrderBy,
  MasterRecord,
  MasterTableCount,
  UpdateMasterInput,
} from './masters.schema';
import {
  BrandRef,
  ColorRef,
  ProductCategoryRef,
  ProductListResult,
  ProductRecord,
  SparePartListResult,
  SparePartRecord,
  TaxRef,
  UnitRef,
  WarrantyRef,
  WarrantyTypeRef,
} from './specialized-masters.dto';

function isUniqueConflict(error: unknown, fragment: string): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }
  const driverError = error.driverError as { code?: string; constraint?: string };
  return driverError.code === '23505' && Boolean(driverError.constraint?.includes(fragment));
}

function isForeignKeyViolation(error: unknown): boolean {
  return error instanceof QueryFailedError && (error.driverError as { code?: string }).code === '23503';
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right) || (left && typeof left === 'object')) {
    return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
  }
  return left === right;
}

function diffMasterFields(
  before: Partial<MasterEntity>,
  after: Partial<MasterEntity>,
): MasterFieldChanges | null {
  const changes: MasterFieldChanges = {};
  for (const { prop, col } of AUDIT_FIELDS) {
    const key = String(prop);
    if (!(key in after)) {
      continue;
    }
    const oldVal = before[key];
    const newVal = after[key];
    if (!valuesEqual(oldVal, newVal)) {
      changes[col] = { old: oldVal ?? null, new: newVal ?? null };
    }
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

function toRecord(row: MasterEntity): MasterRecord {
  return row as MasterRecord;
}

/**
 * Builds a {@link SparePartRecord} from a raw `SparePart` row plus the four
 * resolved reference maps produced by
 * {@link MasterRepository.findSparePartRelations}. Foreign keys that are null
 * (or whose target row no longer exists) yield `null` for the corresponding
 * ref; `unit` is always set because `unit_id` is NOT NULL.
 */
function toSparePartRecord(
  row: SparePart,
  refs: {
    brandsById: Map<string, BrandRef>;
    categoriesById?: Map<string, ProductCategoryRef>;
    colorsById: Map<string, ColorRef>;
    unitsById: Map<string, UnitRef>;
    taxesById: Map<string, TaxRef>;
    fieldStockBySparePartId?: Map<string, number>;
  },
): SparePartRecord {
  const record = row as unknown as SparePartRecord;
  record.brand = row.brandId ? (refs.brandsById.get(row.brandId) ?? null) : null;
  record.category = row.categoryId ? (refs.categoriesById?.get(row.categoryId) ?? null) : null;
  record.color = row.colorId ? (refs.colorsById.get(row.colorId) ?? null) : null;
  // `unit_id` is NOT NULL on spare_parts, so a unit should always resolve.
  // Guard with a fallback to keep the response shape non-null for `unit`.
  const unitRef = row.unitId ? refs.unitsById.get(row.unitId) : undefined;
  record.unit = unitRef ?? ({ id: row.unitId, code: '', name: '' } as UnitRef);
  record.tax = row.taxId ? (refs.taxesById.get(row.taxId) ?? null) : null;
  const fieldUnits = refs.fieldStockBySparePartId?.get(row.sparePartId) ?? 0;
  record.storeStock = Number(row.stock) || 0;
  record.fieldStock = fieldUnits;
  record.totalStock = (Number(row.stock) || 0) + fieldUnits;
  return record;
}

/**
 * Builds a {@link ProductRecord} from a raw `Product` row plus the seven resolved
 * reference maps produced by {@link MasterRepository.findProductRelations}.
 * Nullable foreign keys (brand/category/color/tax/warrantyType/warranty) yield
 * `null` when the FK is null or the target row was deleted; `unit` is always
 * set because `unit_id` is NOT NULL.
 */
function toProductRecord(
  row: Product,
  refs: {
    brandsById: Map<string, BrandRef>;
    categoriesById: Map<string, ProductCategoryRef>;
    colorsById: Map<string, ColorRef>;
    unitsById: Map<string, UnitRef>;
    taxesById: Map<string, TaxRef>;
    warrantyTypesById: Map<string, WarrantyTypeRef>;
    warrantiesById: Map<string, WarrantyRef>;
  },
  imagesByProductId?: Map<string, MediaRef[]>,
): ProductRecord {
  const record = row as unknown as ProductRecord;
  record.brand = row.brandId ? (refs.brandsById.get(row.brandId) ?? null) : null;
  record.category = row.categoryId ? (refs.categoriesById.get(row.categoryId) ?? null) : null;
  record.color = row.colorId ? (refs.colorsById.get(row.colorId) ?? null) : null;
  // `unit_id` is NOT NULL on products, so a unit should always resolve.
  // Guard with a fallback to keep the response shape non-null for `unit`.
  const unitRef = row.unitId ? refs.unitsById.get(row.unitId) : undefined;
  record.unit = unitRef ?? ({ id: row.unitId, code: '', name: '' } as UnitRef);
  record.tax = row.taxId ? (refs.taxesById.get(row.taxId) ?? null) : null;
  record.warrantyType = row.warrantyTypeId
    ? (refs.warrantyTypesById.get(row.warrantyTypeId) ?? null)
    : null;
  record.warranty = row.warrantyId ? (refs.warrantiesById.get(row.warrantyId) ?? null) : null;
  const images = imagesByProductId?.get(row.productId) ?? [];
  record.images = images;
  record.imageUrl = (images.find((img) => img.isPrimary) ?? images[0])?.url ?? null;
  return record;
}

@Service()
export class MasterService {
  constructor(
    private readonly masterRepository: MasterRepository,
    private readonly masterAuditRepository: MasterAuditRepository,
    private readonly mediaService: MediaService,
  ) {}

  private async hydrateProductCategoryTaxes(
    organizationId: string,
    records: MasterRecord[],
  ): Promise<MasterRecord[]> {
    const taxIds = Array.from(
      new Set(
        records
          .map((r) => (typeof r.taxId === 'string' && r.taxId ? r.taxId : null))
          .filter((id): id is string => Boolean(id)),
      ),
    );
    if (taxIds.length === 0) return records;
    const taxes = await dbConfig.getRepository(Tax).find({
      where: { organizationId, taxId: In(taxIds) },
      select: { taxId: true, name: true, rate: true },
    });
    const taxMap = new Map(taxes.map((t) => [t.taxId, { name: t.name, rate: Number(t.rate ?? 0) }]));
    return records.map((r) => {
      const tid = typeof r.taxId === 'string' && r.taxId ? r.taxId : null;
      const meta = tid ? taxMap.get(tid) : undefined;
      return {
        ...r,
        taxName: meta?.name ?? null,
        taxRate: meta ? meta.rate : null,
      };
    });
  }

  async list(
    resource: MasterResourceKey,
    organizationId: string,
    query: ListMastersQuery,
  ): Promise<MasterListResult> {
    const config = MASTER_CONFIGS[resource];
    const { data, totalElements } = await this.masterRepository.list(config.entity, {
      organizationId,
      page: query.page,
      limit: query.limit,
      search: query.search,
      isActive: query.isActive,
      orderByDisplayOrder: config.hasDisplayOrder,
      searchSku: config.searchSku,
      searchSupplierFields: config.searchSupplierFields,
    });
    const totalPages = totalElements === 0 ? 0 : Math.ceil(totalElements / query.limit);
    let records = data.map(toRecord);
    if (config.extraKind === 'product-category' && records.length > 0) {
      records = await this.hydrateProductCategoryTaxes(organizationId, records);
    }
    return {
      totalPages,
      totalElements,
      pageOffset: query.page,
      pageSize: query.limit,
      data: records,
    };
  }

  /**
   * Paginated spare-parts list with the brand/color/unit/tax references
   * resolved inline so the UI can render each row without extra `/options`
   * calls. The spare-parts page is fetched first, then the distinct foreign-key
   * ids on that page are batch-resolved against the four lookup tables in
   * parallel (one query each), keeping the per-request cost bounded by the
   * page size.
   */
  async listSpareParts(
    organizationId: string,
    query: ListMastersQuery,
  ): Promise<SparePartListResult> {
    const config = MASTER_CONFIGS['spare-parts'];
    const { data, totalElements } = await this.masterRepository.list(config.entity, {
      organizationId,
      page: query.page,
      limit: query.limit,
      search: query.search,
      isActive: query.isActive,
      orderByDisplayOrder: config.hasDisplayOrder,
      searchSku: config.searchSku,
      searchSupplierFields: config.searchSupplierFields,
    });
    const spareParts = data as SparePart[];
    const refs = await this.masterRepository.findSparePartRelations(organizationId, spareParts);
    const totalPages = totalElements === 0 ? 0 : Math.ceil(totalElements / query.limit);
    return {
      totalPages,
      totalElements,
      pageOffset: query.page,
      pageSize: query.limit,
      data: spareParts.map((row) => toSparePartRecord(row, refs)),
    };
  }

  /**
   * Single spare-part record by id, with the brand/color/unit/tax references
   * resolved inline (same shape as {@link listSpareParts}) so the detail view
   * and the list view stay consistent.
   */
  async getSparePartById(
    organizationId: string,
    id: string,
  ): Promise<SparePartRecord> {
    const config = MASTER_CONFIGS['spare-parts'];
    const row = (await this.masterRepository.findById(
      config.entity,
      config.pk,
      organizationId,
      id,
    )) as SparePart | null;
    if (!row) {
      throw new ApiError('Masters.getById', 'Master record not found');
    }
    const refs = await this.masterRepository.findSparePartRelations(organizationId, [row]);
    return toSparePartRecord(row, refs);
  }

  /**
   * Paginated products list with the brand/category/color/unit/tax/warranty-type
   * references resolved inline so the UI can render each row without extra
   * `/options` calls. The products page is fetched first, then the distinct
   * foreign-key ids on that page are batch-resolved against the six lookup
   * tables in parallel (one query each), keeping the per-request cost bounded
   * by the page size.
   */
  async listProducts(
    organizationId: string,
    query: ListMastersQuery,
  ): Promise<ProductListResult> {
    const config = MASTER_CONFIGS['products'];
    const { data, totalElements } = await this.masterRepository.list(config.entity, {
      organizationId,
      page: query.page,
      limit: query.limit,
      search: query.search,
      isActive: query.isActive,
      orderByDisplayOrder: config.hasDisplayOrder,
      searchSku: config.searchSku,
      searchSupplierFields: config.searchSupplierFields,
    });
    const products = data as Product[];
    const [refs, images] = await Promise.all([
      this.masterRepository.findProductRelations(organizationId, products),
      this.mediaService.findRefsByEntities(
        organizationId,
        'product',
        products.map((p) => p.productId),
      ),
    ]);
    const totalPages = totalElements === 0 ? 0 : Math.ceil(totalElements / query.limit);
    return {
      totalPages,
      totalElements,
      pageOffset: query.page,
      pageSize: query.limit,
      data: products.map((row) => toProductRecord(row, refs, images)),
    };
  }

  /**
   * Single product record by id, with the brand/category/color/unit/tax/
   * warranty-type references resolved inline (same shape as
   * {@link listProducts}) so the detail view and the list view stay consistent.
   */
  async getProductById(
    organizationId: string,
    id: string,
  ): Promise<ProductRecord> {
    const config = MASTER_CONFIGS['products'];
    const row = (await this.masterRepository.findById(
      config.entity,
      config.pk,
      organizationId,
      id,
    )) as Product | null;
    if (!row) {
      throw new ApiError('Masters.getById', 'Master record not found');
    }
    const [refs, images] = await Promise.all([
      this.masterRepository.findProductRelations(organizationId, [row]),
      this.mediaService.findRefsByEntities(organizationId, 'product', [row.productId]),
    ]);
    return toProductRecord(row, refs, images);
  }



  /**
   * Returns a lightweight, unpaginated list of active rows for populating UI
   * dropdowns. Only `id`, `code`, `name`, `isDefault` (when applicable) and
   * `displayOrder` (when applicable) are returned.
   */
  async listOptions(
    resource: MasterResourceKey,
    organizationId: string,
    search?: string,
    orderBy?: MasterOptionOrderBy,
  ): Promise<MasterOption[]> {
    const config = MASTER_CONFIGS[resource];
    return this.masterRepository.listOptions(config.entity, config, {
      organizationId,
      search,
      orderBy,
    });
  }

  /**
   * Returns the total row count for every master table scoped to the caller's
   * organization in a single round-trip. No active/inactive or other filters.
   */
  async allCounts(organizationId: string): Promise<MasterTableCount[]> {
    return this.masterRepository.allCounts(organizationId);
  }

  async counts(resource: MasterResourceKey, organizationId: string): Promise<MasterCounts> {
    const config = MASTER_CONFIGS[resource];
    const result = await this.masterRepository.counts(
      config.entity,
      organizationId,
      config.hasIsDefault,
    );
    return { total: result.total, active: result.active, inactive: result.inactive, default: result.defaultCount };
  }

  async getById(
    resource: MasterResourceKey,
    organizationId: string,
    id: string,
  ): Promise<MasterRecord> {
    const config = MASTER_CONFIGS[resource];
    const row = await this.masterRepository.findById(config.entity, config.pk, organizationId, id);
    if (!row) {
      throw new ApiError('Masters.getById', 'Master record not found');
    }
    const record = toRecord(row);
    if (config.extraKind === 'product-category') {
      const [hydrated] = await this.hydrateProductCategoryTaxes(organizationId, [record]);
      return hydrated;
    }
    return record;
  }

  async getAudit(
    resource: MasterResourceKey,
    organizationId: string,
    id: string,
  ): Promise<MasterAuditRecord[]> {
    const config = MASTER_CONFIGS[resource];
    const row = await this.masterRepository.findById(config.entity, config.pk, organizationId, id);
    if (!row) {
      throw new ApiError('Masters.getAudit', 'Master record not found');
    }
    const auditRows = await this.masterAuditRepository.listByRecord(
      organizationId,
      config.tableName,
      id,
    );
    return auditRows.map((a) => ({
      auditId: a.auditId,
      organizationId: a.organizationId,
      masterTable: a.masterTable,
      recordId: a.recordId,
      action: a.action,
      fieldChanges: a.fieldChanges,
      performedBy: a.performedBy,
      performedByName: a.performedByFullName ?? null,
      performedDate: a.performedDate,
    }));
  }

  async create(
    resource: MasterResourceKey,
    organizationId: string,
    userId: string,
    input: CreateMasterInput,
  ): Promise<MasterRecord> {
    const config = MASTER_CONFIGS[resource];
    if (config.extraKind === 'product-category' && input.taxId) {
      const tax = await this.masterRepository.findById(Tax, 'taxId', organizationId, input.taxId);
      if (!tax) {
        throw new ApiError('Masters.create', 'Tax not found in this organization', 404);
      }
    }
    const now = unixSeconds();
    const isBarcodeResource = resource === 'products' || resource === 'spare-parts';
    const isAutoBarcode =
      isBarcodeResource &&
      (input.barcodeOption ?? 'auto') === 'auto' &&
      !(typeof input.barcode === 'string' && input.barcode.trim());
    const maxAttempts = isAutoBarcode ? 3 : 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const attemptInput =
        attempt === 1 || !isAutoBarcode
          ? input
          : { ...input, barcode: generateAutoBarcode() };
      try {
        const saved = await this.masterRepository.createWithAudit(
          config,
          organizationId,
          userId,
          now,
          attemptInput,
        );
        const record = toRecord(saved);
        if (config.extraKind === 'product-category') {
          const [hydrated] = await this.hydrateProductCategoryTaxes(organizationId, [record]);
          return hydrated;
        }
        return record;
      } catch (error) {
        if (isAutoBarcode && attempt < maxAttempts && isUniqueConflict(error, '_org_barcode')) {
          continue;
        }
        this.rethrowUniqueConflict('Masters.create', error);
      }
    }
    throw new ApiError('Masters.create', 'Failed to generate a unique barcode');
  }

  async update(
    resource: MasterResourceKey,
    organizationId: string,
    userId: string,
    id: string,
    input: UpdateMasterInput,
  ): Promise<MasterRecord> {
    const config = MASTER_CONFIGS[resource];
    const existing = await this.masterRepository.findById(
      config.entity,
      config.pk,
      organizationId,
      id,
    );
    if (!existing) {
      throw new ApiError('Masters.update', 'Master record not found');
    }
    if (config.extraKind === 'product-category' && input.taxId) {
      const tax = await this.masterRepository.findById(Tax, 'taxId', organizationId, input.taxId);
      if (!tax) {
        throw new ApiError('Masters.update', 'Tax not found in this organization', 404);
      }
    }

    const isBarcodeResource = resource === 'products' || resource === 'spare-parts';
    const isAutoBarcode =
      isBarcodeResource &&
      input.barcodeOption === 'auto' &&
      !(typeof input.barcode === 'string' && input.barcode.trim());
    const maxAttempts = isAutoBarcode ? 3 : 1;
    const now = unixSeconds();

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const attemptInput =
        attempt === 1 || !isAutoBarcode
          ? input
          : { ...input, barcode: generateAutoBarcode() };
      const patch = buildUpdatePatch(config, userId, attemptInput);
      const after = { ...existing, ...patch };
      const fieldChanges = diffMasterFields(existing, after);

      try {
        const saved = await this.masterRepository.updateWithAudit(
          config.entity,
          config.pk,
          organizationId,
          id,
          patch,
          fieldChanges
            ? {
                organizationId,
                masterTable: config.tableName,
                recordId: id,
                action: 'UPDATE',
                fieldChanges,
                performedBy: userId,
                performedDate: now,
              }
            : null,
          { clearOtherDefaults: Boolean(config.hasIsDefault && patch.isDefault === true) },
        );
        const record = toRecord(saved);
        if (config.extraKind === 'product-category') {
          const [hydrated] = await this.hydrateProductCategoryTaxes(organizationId, [record]);
          return hydrated;
        }
        return record;
      } catch (error) {
        if (isAutoBarcode && attempt < maxAttempts && isUniqueConflict(error, '_org_barcode')) {
          continue;
        }
        this.rethrowUniqueConflict('Masters.update', error);
      }
    }
    throw new ApiError('Masters.update', 'Failed to generate a unique barcode');
  }

  async softDelete(
    resource: MasterResourceKey,
    organizationId: string,
    userId: string,
    id: string,
  ): Promise<boolean> {
    const config = MASTER_CONFIGS[resource];
    const existing = await this.masterRepository.findById(
      config.entity,
      config.pk,
      organizationId,
      id,
    );
    if (!existing) {
      throw new ApiError('Masters.softDelete', 'Master record not found');
    }
    if (!existing.isActive) {
      return true;
    }

    const now = unixSeconds();
    const patch: Partial<MasterEntity> = { isActive: false, updatedBy: userId };
    await this.masterRepository.updateWithAudit(
      config.entity,
      config.pk,
      organizationId,
      id,
      patch,
      {
        organizationId,
        masterTable: config.tableName,
        recordId: id,
        action: 'UPDATE',
        fieldChanges: { is_active: { old: true, new: false } },
        performedBy: userId,
        performedDate: now,
      },
    );
    return true;
  }

  private rethrowUniqueConflict(type: string, error: unknown): never {
    if (isUniqueConflict(error, '_org_name')) {
      throw new ApiError(type, 'Name already exists for this organization');
    }
    if (isUniqueConflict(error, '_org_sku')) {
      throw new ApiError(type, 'SKU already exists for this organization');
    }
    if (isUniqueConflict(error, '_org_code')) {
      throw new ApiError(type, 'Code already exists for this organization');
    }
    if (isUniqueConflict(error, '_org_barcode')) {
      throw new ApiError(type, 'Barcode already exists for this organization');
    }
    if (isForeignKeyViolation(error)) {
      throw new ApiError(type, 'Referenced record not found in this organization');
    }
    throw error;
  }
}
