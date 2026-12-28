import { Service } from 'typedi';
import { EntityManager, EntityTarget, FindOptionsWhere, In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { MasterAuditLog, MasterFieldChanges } from '../../models/entities/master-audit-log';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { Product } from '../../models/entities/product';
import { Brand, Color, ProductCategory, Unit, WarrantyType } from '../../models/entities/simple-masters';
import { SparePart } from '../../models/entities/spare-part';
import { Tax } from '../../models/entities/tax';
import { Warranty } from '../../models/entities/warranty';
import { unixSeconds } from '../../utils/unix-time';
import { MasterEntity, MasterResourceConfig } from './masters.config';
import { AUDIT_FIELDS, buildCreateRow } from './masters.mapper';
import { CreateMasterInput, MasterOption, MasterOptionOrderBy, MasterTableCount } from './masters.schema';
import {
  BrandRef,
  ColorRef,
  ProductCategoryRef,
  TaxRef,
  UnitRef,
  WarrantyRef,
  WarrantyTypeRef,
} from './specialized-masters.dto';

export interface MasterListFilter {
  organizationId: string;
  page: number;
  limit: number;
  search?: string;
  isActive?: boolean;
  orderByDisplayOrder?: boolean;
  searchSku?: boolean;
  searchSupplierFields?: boolean;
}

/** Filter for the lightweight dropdown `/options` query. */
export interface MasterOptionsFilter {
  organizationId: string;
  search?: string;
  orderBy?: MasterOptionOrderBy;
}

export interface MasterAuditWrite {
  organizationId: string;
  masterTable: string;
  recordId: string;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  fieldChanges: MasterFieldChanges | null;
  performedBy: string;
  performedDate: number;
}

@Service()
export class MasterRepository {
  findById(
    entity: EntityTarget<MasterEntity>,
    pk: string,
    organizationId: string,
    id: string,
  ): Promise<MasterEntity | null> {
    return dbConfig.getRepository(entity).findOne({
      where: { organizationId, [pk]: id } as FindOptionsWhere<MasterEntity>,
    });
  }

  async list(
    entity: EntityTarget<MasterEntity>,
    filter: MasterListFilter,
  ): Promise<{ data: MasterEntity[]; totalElements: number }> {
    const qb = dbConfig
      .getRepository(entity)
      .createQueryBuilder('e')
      .where('e.organizationId = :organizationId', { organizationId: filter.organizationId });

    if (filter.isActive !== undefined) {
      qb.andWhere('e.isActive = :isActive', { isActive: filter.isActive });
    }
    if (filter.search) {
      if (filter.searchSku) {
        qb.andWhere('(e.name ILIKE :search OR e.code ILIKE :search OR e.sku ILIKE :search)', {
          search: `%${filter.search}%`,
        });
      } else if (filter.searchSupplierFields) {
        qb.andWhere(
          '(e.name ILIKE :search OR e.code ILIKE :search OR e.contactPerson ILIKE :search OR e.phone ILIKE :search)',
          {
            search: `%${filter.search}%`,
          },
        );
      } else {
        qb.andWhere('(e.name ILIKE :search OR e.code ILIKE :search)', {
          search: `%${filter.search}%`,
        });
      }
    }

    if (filter.orderByDisplayOrder === false) {
      qb.orderBy('e.name', 'ASC').addOrderBy('e.code', 'ASC');
    } else {
      qb.orderBy('e.displayOrder', 'ASC').addOrderBy('e.name', 'ASC');
    }

    const totalElements = await qb.getCount();
    const data = await qb
      .skip((filter.page - 1) * filter.limit)
      .take(filter.limit)
      .getMany();

    return { data, totalElements };
  }

  /**
   * Lightweight, unpaginated query that returns only the columns needed to
   * populate a UI dropdown. Always scoped to active rows for the given
   * organization. Maps to a minimal {@link MasterOption} payload, so the
   * response stays small even when a table has hundreds of rows.
   */
  async listOptions(
    entity: EntityTarget<MasterEntity>,
    config: MasterResourceConfig,
    filter: MasterOptionsFilter,
  ): Promise<MasterOption[]> {
    const qb = dbConfig
      .getRepository(entity)
      .createQueryBuilder('e')
      .where('e.organizationId = :organizationId', { organizationId: filter.organizationId })
      .andWhere('e.isActive = :isActive', { isActive: true });

    if (filter.search) {
      if (config.searchSku) {
        qb.andWhere('(e.name ILIKE :search OR e.code ILIKE :search OR e.sku ILIKE :search)', {
          search: `%${filter.search}%`,
        });
      } else if (config.searchSupplierFields) {
        qb.andWhere(
          '(e.name ILIKE :search OR e.code ILIKE :search OR e.contactPerson ILIKE :search OR e.phone ILIKE :search)',
          {
            search: `%${filter.search}%`,
          },
        );
      } else {
        qb.andWhere('(e.name ILIKE :search OR e.code ILIKE :search)', {
          search: `%${filter.search}%`,
        });
      }
    }

    const orderBy = filter.orderBy ?? 'displayOrder';
    if (orderBy === 'name') {
      qb.orderBy('e.name', 'ASC').addOrderBy('e.code', 'ASC');
    } else if (orderBy === 'createdDate') {
      qb.orderBy('e.createdDate', 'DESC');
    } else if (config.hasDisplayOrder) {
      qb.orderBy('e.displayOrder', 'ASC').addOrderBy('e.name', 'ASC');
    } else {
      qb.orderBy('e.name', 'ASC').addOrderBy('e.code', 'ASC');
    }

    const rows = await qb.getMany();
    const categoryNameMap = new Map<string, string>();
    const taxMetaMap = new Map<string, { name: string; rate: number }>();
    if (config.extraKind === 'product-category' && rows.length > 0) {
      const taxIds = Array.from(
        new Set(
          rows
            .map((row) => {
              const tid = (row as Record<string, unknown>).taxId;
              return typeof tid === 'string' && tid ? tid : null;
            })
            .filter((id): id is string => Boolean(id)),
        ),
      );
      if (taxIds.length > 0) {
        const taxes = await dbConfig.getRepository(Tax).find({
          where: {
            organizationId: filter.organizationId,
            taxId: In(taxIds),
          },
          select: { taxId: true, name: true, rate: true },
        });
        for (const t of taxes) {
          taxMetaMap.set(t.taxId, { name: t.name, rate: Number(t.rate ?? 0) });
        }
      }
    }
    if ((config.extraKind === 'product' || config.extraKind === 'spare-part') && rows.length > 0) {
      const catIds = Array.from(
        new Set(
          rows
            .map((row) => {
              const cid = (row as Record<string, unknown>).categoryId;
              return typeof cid === 'string' && cid ? cid : null;
            })
            .filter((id): id is string => Boolean(id)),
        ),
      );
      if (catIds.length > 0) {
        const cats = await dbConfig.getRepository(ProductCategory).find({
          where: {
            organizationId: filter.organizationId,
            productCategoryId: In(catIds),
          },
          select: { productCategoryId: true, name: true },
        });
        for (const c of cats) {
          categoryNameMap.set(c.productCategoryId, c.name);
        }
      }
    }

    return rows.map((row) => {
      const option: MasterOption = {
        id: String(row[config.pk]),
        code: row.code,
        name: row.name,
      };
      if (config.hasIsDefault) {
        option.isDefault = row.isDefault;
      }
      if (config.hasDisplayOrder) {
        option.displayOrder = row.displayOrder;
      }
      if (config.hasColor) {
        option.color = row.color ?? null;
      }
      if (config.extraKind === 'supplier') {
        option.phone = row.phone ?? null;
      }
      if (config.extraKind === 'expense-for-person') {
        const r = row as Record<string, unknown>;
        option.phone = typeof r.phone === 'string' ? r.phone : null;
        option.reasonCategory =
          typeof r.reasonCategory === 'string' ? r.reasonCategory : null;
      }
      if (config.extraKind === 'location' && 'mainAreas' in row) {
        option.mainAreas = (row as any).mainAreas ?? [];
      }
      if ('hsn' in row && (row as { hsn?: string | null }).hsn) {
        option.hsn = (row as { hsn?: string | null }).hsn ?? null;
      }
      if (config.extraKind === 'product-category') {
        const tid = (row as Record<string, unknown>).taxId;
        if (typeof tid === 'string' && tid) {
          const tMeta = taxMetaMap.get(tid);
          option.taxId = tid;
          option.taxName = tMeta?.name ?? null;
          option.taxRate = tMeta ? tMeta.rate : null;
        }
      }
      if (config.extraKind === 'tax' && 'rate' in row) {
        option.rate = Number((row as Record<string, unknown>).rate ?? 0);
      }
      if (config.extraKind === 'warranty' && 'duration' in row) {
        const d = (row as Record<string, unknown>).duration;
        option.duration = typeof d === 'string' ? d : null;
      }
      if (config.extraKind === 'product' || config.extraKind === 'spare-part') {
        const r = row as Record<string, unknown>;
        if ('stock' in r) option.stock = Number(r.stock ?? 0);
        if ('negativeStockAllowed' in r) option.negativeStockAllowed = Boolean(r.negativeStockAllowed);
        if ('reorderLevel' in r) option.reorderLevel = Number(r.reorderLevel ?? 0);
        if ('mrp' in r) option.mrp = Number(r.mrp ?? 0);
        if ('sellPrice' in r) option.sellPrice = Number(r.sellPrice ?? 0);
        if ('cost' in r) option.cost = Number(r.cost ?? 0);
        if ('sku' in r) option.sku = typeof r.sku === 'string' ? r.sku : undefined;
        if ('warrantyMonths' in r) {
          option.warrantyMonths =
            r.warrantyMonths !== null && r.warrantyMonths !== undefined
              ? Number(r.warrantyMonths)
              : null;
        }
        if ('taxId' in r) {
          option.taxId = typeof r.taxId === 'string' ? r.taxId : null;
        }
        if ('categoryId' in r) {
          const cid = typeof r.categoryId === 'string' && r.categoryId ? r.categoryId : null;
          option.categoryId = cid;
          option.categoryName = cid ? categoryNameMap.get(cid) ?? null : null;
        }
      }
      if (config.extraKind === 'service-type') {
        const r = row as Record<string, unknown>;
        if ('price' in r) option.price = Number(r.price ?? 0);
        if ('description' in r) option.description = typeof r.description === 'string' ? r.description : null;
      }
      if (config.extraKind === 'amc-plan') {
        const r = row as Record<string, unknown>;
        if ('visits' in r) option.visits = Number(r.visits ?? 0);
        if ('price' in r) option.price = Number(r.price ?? 0);
        if ('coverage' in r) option.coverage = typeof r.coverage === 'string' ? r.coverage : null;
        if ('validityMonths' in r) option.validityMonths = Number(r.validityMonths ?? 12);
        if ('description' in r) option.description = typeof r.description === 'string' ? r.description : null;
      }
      return option;
    });


  }

  /**
   * Resolves the lightweight brand/color/unit/tax references for a page of
   * `spare_parts` rows. Each lookup table is queried once, scoped to the
   * organization and filtered to the distinct foreign-key ids present on the
   * page, so the cost is bounded by the page size. Returns four maps keyed by
   * the row's primary-key id.
   *
   * Rows whose foreign key is null (brand/color/tax are nullable) simply won't
   * have an entry in the corresponding map; the caller treats a missing entry
   * as `null`. `unit_id` is NOT NULL, so every spare-part id is expected to be
   * present in `unitsById` for a consistent database state.
   */
  async findFieldStockMap(
    organizationId: string,
    sparePartIds: string[],
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (!sparePartIds || sparePartIds.length === 0) return map;
    try {
      const raw: Array<{ spare_part_id: string; total_field_stock: string | number }> =
        await dbConfig.query(
          `SELECT spare_part_id, COALESCE(SUM(quantity), 0) AS total_field_stock
           FROM staff_spare_parts
           WHERE organization_id = $1 AND spare_part_id = ANY($2) AND quantity > 0
           GROUP BY spare_part_id`,
          [organizationId, sparePartIds],
        );
      raw.forEach((r) => {
        map.set(r.spare_part_id, Number(r.total_field_stock) || 0);
      });
    } catch {
      // Table might be unseeded or empty
    }
    return map;
  }

  async findSparePartRelations(
    organizationId: string,
    spareParts: SparePart[],
  ): Promise<{
    brandsById: Map<string, BrandRef>;
    categoriesById: Map<string, ProductCategoryRef>;
    colorsById: Map<string, ColorRef>;
    unitsById: Map<string, UnitRef>;
    taxesById: Map<string, TaxRef>;
    fieldStockBySparePartId: Map<string, number>;
  }> {
    const brandIds = new Set<string>();
    const categoryIds = new Set<string>();
    const colorIds = new Set<string>();
    const unitIds = new Set<string>();
    const taxIds = new Set<string>();
    const sparePartIds = spareParts.map((sp) => sp.sparePartId).filter(Boolean);
    for (const sp of spareParts) {
      if (sp.brandId) brandIds.add(sp.brandId);
      if (sp.categoryId) categoryIds.add(sp.categoryId);
      if (sp.colorId) colorIds.add(sp.colorId);
      if (sp.unitId) unitIds.add(sp.unitId);
      if (sp.taxId) taxIds.add(sp.taxId);
    }
    const [brandsById, categoriesById, colorsById, unitsById, taxesById, fieldStockBySparePartId] = await Promise.all([
      this.findBrandRefs(organizationId, brandIds),
      this.findProductCategoryRefs(organizationId, categoryIds),
      this.findColorRefs(organizationId, colorIds),
      this.findUnitRefs(organizationId, unitIds),
      this.findTaxRefs(organizationId, taxIds),
      this.findFieldStockMap(organizationId, sparePartIds),
    ]);
    return { brandsById, categoriesById, colorsById, unitsById, taxesById, fieldStockBySparePartId };
  }

  /**
   * Resolves the lightweight brand/category/color/unit/tax/warranty-type
   * references for a page of `products` rows. Each lookup table is queried
   * once, scoped to the organization and filtered to the distinct foreign-key
   * ids present on the page, so the cost is bounded by the page size. Returns
   * six maps keyed by the row's primary-key id.
   *
   * Rows whose foreign key is null (brand/category/color/tax/warrantyType are
   * nullable) simply won't have an entry in the corresponding map; the caller
   * treats a missing entry as `null`. `unit_id` is NOT NULL, so every product
   * id is expected to be present in `unitsById` for a consistent state.
   */
  async findProductRelations(
    organizationId: string,
    products: Product[],
  ): Promise<{
    brandsById: Map<string, BrandRef>;
    categoriesById: Map<string, ProductCategoryRef>;
    colorsById: Map<string, ColorRef>;
    unitsById: Map<string, UnitRef>;
    taxesById: Map<string, TaxRef>;
    warrantyTypesById: Map<string, WarrantyTypeRef>;
    warrantiesById: Map<string, WarrantyRef>;
  }> {
    const brandIds = new Set<string>();
    const categoryIds = new Set<string>();
    const colorIds = new Set<string>();
    const unitIds = new Set<string>();
    const taxIds = new Set<string>();
    const warrantyTypeIds = new Set<string>();
    const warrantyIds = new Set<string>();
    for (const p of products) {
      if (p.brandId) brandIds.add(p.brandId);
      if (p.categoryId) categoryIds.add(p.categoryId);
      if (p.colorId) colorIds.add(p.colorId);
      if (p.unitId) unitIds.add(p.unitId);
      if (p.taxId) taxIds.add(p.taxId);
      if (p.warrantyTypeId) warrantyTypeIds.add(p.warrantyTypeId);
      if (p.warrantyId) warrantyIds.add(p.warrantyId);
    }
    const [
      brandsById,
      categoriesById,
      colorsById,
      unitsById,
      taxesById,
      warrantyTypesById,
      warrantiesById,
    ] = await Promise.all([
      this.findBrandRefs(organizationId, brandIds),
      this.findProductCategoryRefs(organizationId, categoryIds),
      this.findColorRefs(organizationId, colorIds),
      this.findUnitRefs(organizationId, unitIds),
      this.findTaxRefs(organizationId, taxIds),
      this.findWarrantyTypeRefs(organizationId, warrantyTypeIds),
      this.findWarrantyRefs(organizationId, warrantyIds),
    ]);
    return {
      brandsById,
      categoriesById,
      colorsById,
      unitsById,
      taxesById,
      warrantyTypesById,
      warrantiesById,
    };
  }

  /** Shared helper: minimal brand refs by id (empty map when no ids). */
  private async findBrandRefs(
    organizationId: string,
    ids: Set<string>,
  ): Promise<Map<string, BrandRef>> {
    const map = new Map<string, BrandRef>();
    if (!ids.size) return map;
    const rows = await dbConfig.getRepository(Brand).find({
      where: { organizationId, brandId: In([...ids]) },
      select: { brandId: true, code: true, name: true },
    });
    for (const b of rows) {
      map.set(b.brandId, { id: b.brandId, code: b.code, name: b.name });
    }
    return map;
  }

  /** Shared helper: minimal color refs by id, including hex (empty map when no ids). */
  private async findColorRefs(
    organizationId: string,
    ids: Set<string>,
  ): Promise<Map<string, ColorRef>> {
    const map = new Map<string, ColorRef>();
    if (!ids.size) return map;
    const rows = await dbConfig.getRepository(Color).find({
      where: { organizationId, colorId: In([...ids]) },
      select: { colorId: true, code: true, name: true, color: true },
    });
    for (const c of rows) {
      map.set(c.colorId, { id: c.colorId, code: c.code, name: c.name, color: c.color });
    }
    return map;
  }

  /** Shared helper: minimal unit refs by id (empty map when no ids). */
  private async findUnitRefs(
    organizationId: string,
    ids: Set<string>,
  ): Promise<Map<string, UnitRef>> {
    const map = new Map<string, UnitRef>();
    if (!ids.size) return map;
    const rows = await dbConfig.getRepository(Unit).find({
      where: { organizationId, unitId: In([...ids]) },
      select: { unitId: true, code: true, name: true },
    });
    for (const u of rows) {
      map.set(u.unitId, { id: u.unitId, code: u.code, name: u.name });
    }
    return map;
  }

  /** Shared helper: minimal tax refs by id, including GST split (empty map when no ids). */
  private async findTaxRefs(
    organizationId: string,
    ids: Set<string>,
  ): Promise<Map<string, TaxRef>> {
    const map = new Map<string, TaxRef>();
    if (!ids.size) return map;
    const rows = await dbConfig.getRepository(Tax).find({
      where: { organizationId, taxId: In([...ids]) },
      select: { taxId: true, code: true, name: true, rate: true, cgst: true, sgst: true, igst: true },
    });
    for (const t of rows) {
      map.set(t.taxId, {
        id: t.taxId,
        code: t.code,
        name: t.name,
        rate: t.rate,
        cgst: t.cgst,
        sgst: t.sgst,
        igst: t.igst,
      });
    }
    return map;
  }

  /** Product helper: minimal product-category refs by id, including HSN (empty map when no ids). */
  private async findProductCategoryRefs(
    organizationId: string,
    ids: Set<string>,
  ): Promise<Map<string, ProductCategoryRef>> {
    const map = new Map<string, ProductCategoryRef>();
    if (!ids.size) return map;
    const rows = await dbConfig.getRepository(ProductCategory).find({
      where: { organizationId, productCategoryId: In([...ids]) },
      select: { productCategoryId: true, code: true, name: true, hsn: true, taxId: true },
    });
    for (const c of rows) {
      map.set(c.productCategoryId, {
        id: c.productCategoryId,
        code: c.code,
        name: c.name,
        hsn: c.hsn,
        taxId: c.taxId ?? null,
      });
    }
    return map;
  }

  /** Product helper: minimal warranty-type refs by id (empty map when no ids). */
  private async findWarrantyTypeRefs(
    organizationId: string,
    ids: Set<string>,
  ): Promise<Map<string, WarrantyTypeRef>> {
    const map = new Map<string, WarrantyTypeRef>();
    if (!ids.size) return map;
    const rows = await dbConfig.getRepository(WarrantyType).find({
      where: { organizationId, warrantyTypeId: In([...ids]) },
      select: { warrantyTypeId: true, code: true, name: true },
    });
    for (const w of rows) {
      map.set(w.warrantyTypeId, { id: w.warrantyTypeId, code: w.code, name: w.name });
    }
    return map;
  }

  /** Product helper: minimal warranty refs by id, including duration/coverage/visits (empty map when no ids). */
  private async findWarrantyRefs(
    organizationId: string,
    ids: Set<string>,
  ): Promise<Map<string, WarrantyRef>> {
    const map = new Map<string, WarrantyRef>();
    if (!ids.size) return map;
    const rows = await dbConfig.getRepository(Warranty).find({
      where: { organizationId, warrantyId: In([...ids]) },
      select: {
        warrantyId: true,
        code: true,
        name: true,
        duration: true,
        coverage: true,
        visits: true,
      },
    });
    for (const w of rows) {
      map.set(w.warrantyId, {
        id: w.warrantyId,
        code: w.code,
        name: w.name,
        duration: w.duration,
        coverage: w.coverage,
        visits: w.visits,
      });
    }
    return map;
  }



  /**
   * Returns aggregate counts for a master resource scoped to the given
   * organization. When the table has no `is_default` column the `default`
   * count is reported as 0.
   */
  async counts(
    entity: EntityTarget<MasterEntity>,
    organizationId: string,
    hasIsDefault: boolean,
  ): Promise<{ total: number; active: number; inactive: number; defaultCount: number }> {
    const qb = dbConfig
      .getRepository(entity)
      .createQueryBuilder('e')
      .select('COUNT(*)', 'total')
      .addSelect(
        `SUM(CASE WHEN e.isActive = TRUE THEN 1 ELSE 0 END)`,
        'active',
      )
      .addSelect(
        `SUM(CASE WHEN e.isActive = FALSE THEN 1 ELSE 0 END)`,
        'inactive',
      )
      .where('e.organizationId = :organizationId', { organizationId });

    if (hasIsDefault) {
      qb.addSelect(
        `SUM(CASE WHEN e.isDefault = TRUE THEN 1 ELSE 0 END)`,
        'defaultCount',
      );
    }

    const raw = (await qb.getRawOne()) as {
      total: string;
      active: string | null;
      inactive: string | null;
      defaultCount?: string | null;
    };

    return {
      total: Number(raw.total) || 0,
      active: Number(raw.active) || 0,
      inactive: Number(raw.inactive) || 0,
      defaultCount: hasIsDefault ? Number(raw.defaultCount) || 0 : 0,
    };
  }

  /**
   * Returns the total row count for every master table scoped to the given
   * organization in a single round-trip, via the
   * `fn_get_organization_master_counts` Postgres function. No active/inactive
   * or other filters are applied — only the organization_id filter.
   */
  async allCounts(organizationId: string): Promise<MasterTableCount[]> {
    const rows = (await dbConfig.query(
      'SELECT resource, table_name AS "tableName", count FROM fn_get_organization_master_counts($1)',
      [organizationId],
    )) as Array<{ resource: string; tableName: string; count: string }>;
    return rows.map((row) => ({
      resource: row.resource,
      tableName: row.tableName,
      count: Number(row.count) || 0,
    }));
  }

  createWithAudit(
    config: MasterResourceConfig,
    organizationId: string,
    userId: string,
    now: number,
    input: CreateMasterInput,
  ): Promise<MasterEntity> {
    return dbConfig.transaction(async (manager) => {
      const code = await this.allocateNextMasterCode(manager, config, organizationId);
      const row = buildCreateRow(config, organizationId, userId, now, input, code);
      const saved = await manager.getRepository(config.entity).save(row as MasterEntity);
      const fieldChanges: MasterFieldChanges = { code: { old: null, new: code } };
      for (const { prop, col } of AUDIT_FIELDS) {
        if (prop === 'code') {
          continue;
        }
        const value = row[String(prop)];
        if (value !== undefined) {
          fieldChanges[col] = { old: null, new: value ?? null };
        }
      }
      await manager.getRepository(MasterAuditLog).save({
        organizationId,
        masterTable: config.tableName,
        action: 'INSERT',
        fieldChanges,
        performedBy: userId,
        performedDate: now,
        recordId: String(saved[config.pk]),
      });
      return saved;
    });
  }

  updateWithAudit(
    entity: EntityTarget<MasterEntity>,
    pk: string,
    organizationId: string,
    id: string,
    patch: Partial<MasterEntity>,
    audit: MasterAuditWrite | null,
    options?: { clearOtherDefaults?: boolean },
  ): Promise<MasterEntity> {
    return dbConfig.transaction(async (manager) => {
      if (options?.clearOtherDefaults) {
        await this.clearOtherDefaults(manager, entity, organizationId, { pk, id });
      }
      await manager.getRepository(entity).update(
        { organizationId, [pk]: id } as FindOptionsWhere<MasterEntity>,
        patch,
      );
      const updated = await manager.getRepository(entity).findOneOrFail({
        where: { organizationId, [pk]: id } as FindOptionsWhere<MasterEntity>,
      });
      if (audit) {
        await manager.getRepository(MasterAuditLog).save(audit);
      }
      return updated;
    });
  }

  /**
   * Ensures at most one default per organization by clearing is_default on
   * every other row. When `except` is omitted (create), all current defaults
   * in the org are cleared.
   */
  private async clearOtherDefaults(
    manager: EntityManager,
    entity: EntityTarget<MasterEntity>,
    organizationId: string,
    except?: { pk: string; id: string },
  ): Promise<void> {
    const metadata = manager.getRepository(entity).metadata;
    const tableName = metadata.tableName;
    const params: unknown[] = [organizationId];
    let sql = `UPDATE "${tableName}" SET is_default = FALSE WHERE organization_id = $1 AND is_default = TRUE`;
    if (except) {
      const pkName = metadata.findColumnWithPropertyName(except.pk)?.databaseName ?? except.pk;
      params.push(except.id);
      sql += ` AND "${pkName}" <> $2`;
    }
    await manager.query(sql, params);
  }

  /**
   * Reserves the next org-scoped code for a master table inside the caller's
   * transaction (row lock on organization_code_sequences).
   */
  private async allocateNextMasterCode(
    manager: EntityManager,
    config: MasterResourceConfig,
    organizationId: string,
  ): Promise<string> {
    const now = unixSeconds();

    await manager
      .createQueryBuilder()
      .insert()
      .into(OrganizationCodeSequence)
      .values({
        organizationId,
        masterTable: config.tableName,
        codePrefix: config.codePrefix,
        lastNumber: 0,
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
      .andWhere('s.masterTable = :masterTable', { masterTable: config.tableName })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.codePrefix = config.codePrefix;
    seq.updatedDate = now;
    await manager.save(seq);
    
    return `${config.codePrefix}${String(nextNumber).padStart(3, '0')}`;
  }
}
