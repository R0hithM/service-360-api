import { Service } from 'typedi';
import { EntityManager } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { InventoryBatch, InventoryBatchItemType } from '../../models/entities/inventory-batch';
import { Product } from '../../models/entities/product';
import { SparePart } from '../../models/entities/spare-part';
import { StockAdjustment } from '../../models/entities/stock-adjustment';
import { unixSeconds } from '../../utils/unix-time';
import { InventorySettingsService } from './inventory-settings.service';

export interface InventoryBatchDto {
  batchId: string;
  itemType: InventoryBatchItemType;
  productId: string | null;
  sparePartId: string | null;
  itemName: string;
  itemCode: string | null;
  sku: string | null;
  batchNumber: string;
  supplierId: string | null;
  supplierName: string | null;
  purchaseOrderId: string | null;
  poCode: string | null;
  manufacturingDate: string | null;
  expiryDate: string | null;
  purchasePrice: number;
  mrp: number;
  initialQuantity: number;
  availableQuantity: number;
  reservedQuantity: number;
  damagedQuantity: number;
  status: string;
  isExpired: boolean;
  daysToExpiry: number | null;
  notes: string | null;
  createdDate: number;
  updatedDate: number;
}

export interface BatchListFilter {
  organizationId: string;
  page: number;
  limit: number;
  search?: string;
  itemType?: InventoryBatchItemType;
  productId?: string;
  sparePartId?: string;
  supplierId?: string;
  status?: string;
  expiringWithinDays?: number;
  includeExpired?: boolean;
  includeDepleted?: boolean;
}

export interface BatchSummaryDto {
  activeBatches: number;
  totalAvailableQty: number;
  expiringSoonBatches: number;
  expiringSoonQty: number;
  expiredBatches: number;
  expiredQty: number;
  expiryAlertDays: number;
}

export interface ReconcileBatchInput {
  newAvailableQuantity: number;
  reason: string;
  adjustmentType?: 'CORRECTION' | 'DAMAGED' | 'EXPIRED' | 'MISSING' | 'INTERNAL_USE';
  remarks?: string | null;
}

export interface OpeningBatchAllocationInput {
  itemType: InventoryBatchItemType;
  productId?: string | null;
  sparePartId?: string | null;
  batchNumber: string;
  manufacturingDate?: string | null;
  expiryDate?: string | null;
  quantity: number;
  purchasePrice?: number;
  mrp?: number;
  notes?: string | null;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function computeDaysToExpiry(expiryDate: string | null): number | null {
  if (!expiryDate) return null;
  const exp = new Date(`${expiryDate}T00:00:00Z`).getTime();
  const today = new Date(`${todayIso()}T00:00:00Z`).getTime();
  if (!Number.isFinite(exp)) return null;
  return Math.floor((exp - today) / 86_400_000);
}

function normalizeDateStr(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  const s = String(val).trim();
  return s ? s.slice(0, 10) : null;
}

@Service()
export class InventoryBatchService {
  constructor(private readonly settingsService: InventorySettingsService) {}

  private mapRow(r: Record<string, unknown>): InventoryBatchDto {
    const expiryDate = normalizeDateStr(r.expiryDate);
    const daysToExpiry = computeDaysToExpiry(expiryDate);
    const isExpired = daysToExpiry !== null && daysToExpiry < 0;
    const avail = Number(r.availableQuantity ?? 0);
    const rawStatus = String(r.status ?? 'ACTIVE');
    const derivedStatus =
      avail <= 0
        ? 'DEPLETED'
        : isExpired && rawStatus === 'ACTIVE'
          ? 'EXPIRED'
          : rawStatus;

    return {
      batchId: String(r.batchId),
      itemType: (r.itemType === 'spare_part' ? 'spare_part' : 'product') as InventoryBatchItemType,
      productId: r.productId ? String(r.productId) : null,
      sparePartId: r.sparePartId ? String(r.sparePartId) : null,
      itemName: String(r.itemName ?? ''),
      itemCode: r.itemCode ? String(r.itemCode) : null,
      sku: r.sku ? String(r.sku) : null,
      batchNumber: String(r.batchNumber ?? ''),
      supplierId: r.supplierId ? String(r.supplierId) : null,
      supplierName: r.supplierName ? String(r.supplierName) : null,
      purchaseOrderId: r.purchaseOrderId ? String(r.purchaseOrderId) : null,
      poCode: r.poCode ? String(r.poCode) : null,
      manufacturingDate: normalizeDateStr(r.manufacturingDate),
      expiryDate,
      purchasePrice: Number(r.purchasePrice ?? 0),
      mrp: Number(r.mrp ?? 0),
      initialQuantity: Number(r.initialQuantity ?? 0),
      availableQuantity: avail,
      reservedQuantity: Number(r.reservedQuantity ?? 0),
      damagedQuantity: Number(r.damagedQuantity ?? 0),
      status: derivedStatus,
      isExpired,
      daysToExpiry,
      notes: r.notes ? String(r.notes) : null,
      createdDate: Number(r.createdDate ?? 0),
      updatedDate: Number(r.updatedDate ?? 0),
    };
  }

  /**
   * Lists batches with item, supplier, and PO metadata.
   */
  async listBatches(filter: BatchListFilter) {
    const params: unknown[] = [filter.organizationId];
    const conds: string[] = ['b.organization_id = $1', 'b.is_deleted = FALSE'];

    if (filter.itemType) {
      params.push(filter.itemType);
      conds.push(`b.item_type = $${params.length}`);
    }
    if (filter.productId) {
      params.push(filter.productId);
      conds.push(`b.product_id = $${params.length}`);
    }
    if (filter.sparePartId) {
      params.push(filter.sparePartId);
      conds.push(`b.spare_part_id = $${params.length}`);
    }
    if (filter.supplierId) {
      params.push(filter.supplierId);
      conds.push(`b.supplier_id = $${params.length}`);
    }
    if (filter.status === 'EXPIRED') {
      conds.push(`b.available_quantity > 0 AND b.expiry_date IS NOT NULL AND b.expiry_date < CURRENT_DATE`);
    } else if (filter.status === 'DEPLETED') {
      conds.push(`b.available_quantity = 0`);
    } else if (filter.status === 'ACTIVE') {
      conds.push(`b.available_quantity > 0 AND (b.expiry_date IS NULL OR b.expiry_date >= CURRENT_DATE) AND b.status = 'ACTIVE'`);
    }
    if (filter.expiringWithinDays !== undefined && filter.expiringWithinDays >= 0) {
      params.push(filter.expiringWithinDays);
      conds.push(
        `b.available_quantity > 0 AND b.expiry_date IS NOT NULL AND b.expiry_date >= CURRENT_DATE AND b.expiry_date <= CURRENT_DATE + ($${params.length}::int)`,
      );
    }
    if (filter.includeDepleted === false) {
      conds.push(`b.available_quantity > 0`);
    }
    if (filter.includeExpired === false) {
      conds.push(`(b.expiry_date IS NULL OR b.expiry_date >= CURRENT_DATE)`);
    }
    if (filter.search?.trim()) {
      params.push(`%${filter.search.trim()}%`);
      const idx = params.length;
      conds.push(
        `(b.batch_number ILIKE $${idx} OR COALESCE(p.name, sp.name, '') ILIKE $${idx} OR COALESCE(p.sku, sp.sku, '') ILIKE $${idx} OR COALESCE(s.name, '') ILIKE $${idx})`,
      );
    }

    const whereSql = conds.join(' AND ');
    const countRows = (await dbConfig.query(
      `SELECT COUNT(*)::int AS total
       FROM inventory_batches b
       LEFT JOIN products p ON p.product_id = b.product_id
       LEFT JOIN spare_parts sp ON sp.spare_part_id = b.spare_part_id
       LEFT JOIN suppliers s ON s.supplier_id = b.supplier_id
       WHERE ${whereSql}`,
      params,
    )) as Array<{ total: number }>;
    const total = Number(countRows[0]?.total ?? 0);

    const offset = (filter.page - 1) * filter.limit;
    params.push(filter.limit, offset);
    const rows = (await dbConfig.query(
      `SELECT
         b.batch_id AS "batchId",
         b.item_type AS "itemType",
         b.product_id AS "productId",
         b.spare_part_id AS "sparePartId",
         COALESCE(p.name, sp.name, '') AS "itemName",
         COALESCE(p.code, sp.code) AS "itemCode",
         COALESCE(p.sku, sp.sku) AS "sku",
         b.batch_number AS "batchNumber",
         b.supplier_id AS "supplierId",
         s.name AS "supplierName",
         b.purchase_order_id AS "purchaseOrderId",
         po.code AS "poCode",
         b.manufacturing_date AS "manufacturingDate",
         b.expiry_date AS "expiryDate",
         b.purchase_price AS "purchasePrice",
         b.mrp AS "mrp",
         b.initial_quantity AS "initialQuantity",
         b.available_quantity AS "availableQuantity",
         b.reserved_quantity AS "reservedQuantity",
         b.damaged_quantity AS "damagedQuantity",
         b.status AS "status",
         b.notes AS "notes",
         b.created_date AS "createdDate",
         b.updated_date AS "updatedDate"
       FROM inventory_batches b
       LEFT JOIN products p ON p.product_id = b.product_id
       LEFT JOIN spare_parts sp ON sp.spare_part_id = b.spare_part_id
       LEFT JOIN suppliers s ON s.supplier_id = b.supplier_id
       LEFT JOIN purchase_orders po ON po.purchase_order_id = b.purchase_order_id
       WHERE ${whereSql}
       ORDER BY b.expiry_date ASC NULLS LAST, b.created_date DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    )) as Array<Record<string, unknown>>;

    return {
      data: rows.map((r) => this.mapRow(r)),
      total,
      page: filter.page,
      limit: filter.limit,
      totalPages: Math.max(1, Math.ceil(total / filter.limit)),
    };
  }

  /**
   * Returns batches ordered by FEFO for a specific product or spare part during billing.
   */
  async getEligibleBatches(
    organizationId: string,
    itemType: InventoryBatchItemType,
    itemId: string,
  ): Promise<InventoryBatchDto[]> {
    const idCol = itemType === 'spare_part' ? 'b.spare_part_id' : 'b.product_id';
    const rows = (await dbConfig.query(
      `SELECT
         b.batch_id AS "batchId",
         b.item_type AS "itemType",
         b.product_id AS "productId",
         b.spare_part_id AS "sparePartId",
         COALESCE(p.name, sp.name, '') AS "itemName",
         COALESCE(p.code, sp.code) AS "itemCode",
         COALESCE(p.sku, sp.sku) AS "sku",
         b.batch_number AS "batchNumber",
         b.supplier_id AS "supplierId",
         s.name AS "supplierName",
         b.purchase_order_id AS "purchaseOrderId",
         po.code AS "poCode",
         b.manufacturing_date AS "manufacturingDate",
         b.expiry_date AS "expiryDate",
         b.purchase_price AS "purchasePrice",
         b.mrp AS "mrp",
         b.initial_quantity AS "initialQuantity",
         b.available_quantity AS "availableQuantity",
         b.reserved_quantity AS "reservedQuantity",
         b.damaged_quantity AS "damagedQuantity",
         b.status AS "status",
         b.notes AS "notes",
         b.created_date AS "createdDate",
         b.updated_date AS "updatedDate"
       FROM inventory_batches b
       LEFT JOIN products p ON p.product_id = b.product_id
       LEFT JOIN spare_parts sp ON sp.spare_part_id = b.spare_part_id
       LEFT JOIN suppliers s ON s.supplier_id = b.supplier_id
       LEFT JOIN purchase_orders po ON po.purchase_order_id = b.purchase_order_id
       WHERE b.organization_id = $1
         AND b.item_type = $2
         AND ${idCol} = $3
         AND b.is_deleted = FALSE
         AND b.available_quantity > 0
       ORDER BY b.expiry_date ASC NULLS LAST, b.created_date ASC`,
      [organizationId, itemType, itemId],
    )) as Array<Record<string, unknown>>;

    return rows.map((r) => this.mapRow(r));
  }

  /**
   * Returns KPI summary counts for Batch Management and Inventory Expiry Alerts.
   */
  async getSummary(organizationId: string): Promise<BatchSummaryDto> {
    const settings = await this.settingsService.getSettings(organizationId);
    const rows = (await dbConfig.query(
      `SELECT
         COUNT(*) FILTER (WHERE available_quantity > 0 AND (expiry_date IS NULL OR expiry_date >= CURRENT_DATE) AND status = 'ACTIVE')::int AS "activeBatches",
         COALESCE(SUM(available_quantity) FILTER (WHERE available_quantity > 0), 0)::int AS "totalAvailableQty",
         COUNT(*) FILTER (WHERE available_quantity > 0 AND expiry_date IS NOT NULL AND expiry_date >= CURRENT_DATE AND expiry_date <= CURRENT_DATE + $2::int)::int AS "expiringSoonBatches",
         COALESCE(SUM(available_quantity) FILTER (WHERE available_quantity > 0 AND expiry_date IS NOT NULL AND expiry_date >= CURRENT_DATE AND expiry_date <= CURRENT_DATE + $2::int), 0)::int AS "expiringSoonQty",
         COUNT(*) FILTER (WHERE available_quantity > 0 AND expiry_date IS NOT NULL AND expiry_date < CURRENT_DATE)::int AS "expiredBatches",
         COALESCE(SUM(available_quantity) FILTER (WHERE available_quantity > 0 AND expiry_date IS NOT NULL AND expiry_date < CURRENT_DATE), 0)::int AS "expiredQty"
       FROM inventory_batches
       WHERE organization_id = $1
         AND is_deleted = FALSE`,
      [organizationId, settings.expiryAlertDays],
    )) as Array<Record<string, unknown>>;

    const r = rows[0] ?? {};
    return {
      activeBatches: Number(r.activeBatches ?? 0),
      totalAvailableQty: Number(r.totalAvailableQty ?? 0),
      expiringSoonBatches: Number(r.expiringSoonBatches ?? 0),
      expiringSoonQty: Number(r.expiringSoonQty ?? 0),
      expiredBatches: Number(r.expiredBatches ?? 0),
      expiredQty: Number(r.expiredQty ?? 0),
      expiryAlertDays: settings.expiryAlertDays,
    };
  }

  /**
   * Returns batches expiring within expiryAlertDays plus already-expired open stock.
   */
  async getExpiryAlerts(organizationId: string, withinDays?: number): Promise<InventoryBatchDto[]> {
    const settings = await this.settingsService.getSettings(organizationId);
    const days = withinDays ?? settings.expiryAlertDays;
    const rows = (await dbConfig.query(
      `SELECT
         b.batch_id AS "batchId",
         b.item_type AS "itemType",
         b.product_id AS "productId",
         b.spare_part_id AS "sparePartId",
         COALESCE(p.name, sp.name, '') AS "itemName",
         COALESCE(p.code, sp.code) AS "itemCode",
         COALESCE(p.sku, sp.sku) AS "sku",
         b.batch_number AS "batchNumber",
         b.supplier_id AS "supplierId",
         s.name AS "supplierName",
         b.purchase_order_id AS "purchaseOrderId",
         po.code AS "poCode",
         b.manufacturing_date AS "manufacturingDate",
         b.expiry_date AS "expiryDate",
         b.purchase_price AS "purchasePrice",
         b.mrp AS "mrp",
         b.initial_quantity AS "initialQuantity",
         b.available_quantity AS "availableQuantity",
         b.reserved_quantity AS "reservedQuantity",
         b.damaged_quantity AS "damagedQuantity",
         b.status AS "status",
         b.notes AS "notes",
         b.created_date AS "createdDate",
         b.updated_date AS "updatedDate"
       FROM inventory_batches b
       LEFT JOIN products p ON p.product_id = b.product_id
       LEFT JOIN spare_parts sp ON sp.spare_part_id = b.spare_part_id
       LEFT JOIN suppliers s ON s.supplier_id = b.supplier_id
       LEFT JOIN purchase_orders po ON po.purchase_order_id = b.purchase_order_id
       WHERE b.organization_id = $1
         AND b.is_deleted = FALSE
         AND b.available_quantity > 0
         AND b.expiry_date IS NOT NULL
         AND b.expiry_date <= CURRENT_DATE + $2::int
       ORDER BY b.expiry_date ASC, b.created_date ASC`,
      [organizationId, days],
    )) as Array<Record<string, unknown>>;

    return rows.map((r) => this.mapRow(r));
  }

  /**
   * Explicitly allocates legacy unbatched stock into an opening batch.
   * Does NOT double-count aggregated products.stock / spare_parts.stock.
   */
  async allocateOpeningStockToBatch(
    organizationId: string,
    userId: string,
    input: OpeningBatchAllocationInput,
  ): Promise<InventoryBatchDto> {
    const scope = 'InventoryBatch.openingAllocation';
    const batchNumber = input.batchNumber.trim();
    if (!batchNumber) {
      throw new ApiError(scope, 'Batch number is required', 400);
    }
    if (input.quantity <= 0) {
      throw new ApiError(scope, 'Quantity must be greater than 0', 400);
    }
    if (input.manufacturingDate && input.expiryDate && input.expiryDate < input.manufacturingDate) {
      throw new ApiError(scope, 'Expiry date cannot be before manufacturing date', 400);
    }

    const batchId = await dbConfig.transaction(async (manager) => {
      let itemPrice = input.purchasePrice ?? 0;
      let itemMrp = input.mrp ?? 0;
      if (input.itemType === 'product') {
        if (!input.productId) throw new ApiError(scope, 'productId is required', 400);
        const prod = await manager.findOne(Product, {
          where: { organizationId, productId: input.productId },
        });
        if (!prod) throw new ApiError(scope, 'Product not found', 404);
        if (!itemPrice) itemPrice = Number(prod.cost ?? 0);
        if (!itemMrp) itemMrp = Number(prod.mrp ?? 0);
      } else {
        if (!input.sparePartId) throw new ApiError(scope, 'sparePartId is required', 400);
        const spare = await manager.findOne(SparePart, {
          where: { organizationId, sparePartId: input.sparePartId },
        });
        if (!spare) throw new ApiError(scope, 'Spare part not found', 404);
        if (!itemPrice) itemPrice = Number(spare.cost ?? 0);
        if (!itemMrp) itemMrp = Number(spare.mrp ?? 0);
      }

      const batch = await this.upsertBatchInTransaction(manager, organizationId, userId, {
        itemType: input.itemType,
        productId: input.itemType === 'product' ? input.productId! : null,
        sparePartId: input.itemType === 'spare_part' ? input.sparePartId! : null,
        batchNumber,
        supplierId: null,
        purchaseOrderId: null,
        purchaseOrderItemId: null,
        manufacturingDate: input.manufacturingDate ?? null,
        expiryDate: input.expiryDate ?? null,
        purchasePrice: itemPrice,
        mrp: itemMrp,
        quantity: input.quantity,
        notes: input.notes ?? 'Opening stock migration',
      });
      return batch.batchId;
    });

    const list = await this.listBatches({ organizationId, page: 1, limit: 1, search: batchNumber });
    const found = list.data.find((b) => b.batchId === batchId) ?? list.data[0];
    if (!found) {
      throw new ApiError(scope, 'Created batch could not be loaded', 500);
    }
    return found;
  }

  /**
   * Reconciles a batch's available quantity to an explicit value and adjusts
   * the aggregated product/spare stock by the exact same delta atomically.
   */
  async reconcileBatch(
    organizationId: string,
    userId: string,
    batchId: string,
    input: ReconcileBatchInput,
  ): Promise<InventoryBatchDto> {
    const scope = 'InventoryBatch.reconcile';
    if (!Number.isInteger(input.newAvailableQuantity) || input.newAvailableQuantity < 0) {
      throw new ApiError(scope, 'New available quantity must be a non-negative integer', 400);
    }

    await dbConfig.transaction(async (manager) => {
      const locked = await manager
        .getRepository(InventoryBatch)
        .createQueryBuilder('b')
        .setLock('pessimistic_write')
        .where('b.batch_id = :batchId AND b.organization_id = :organizationId AND b.is_deleted = FALSE', {
          batchId,
          organizationId,
        })
        .getOne();

      if (!locked) {
        throw new ApiError(scope, 'Batch not found for this organization', 404);
      }

      const prevAvail = Number(locked.availableQuantity ?? 0);
      const nextAvail = input.newAvailableQuantity;
      const delta = nextAvail - prevAvail;
      const now = unixSeconds();

      locked.availableQuantity = nextAvail;
      if (input.adjustmentType === 'DAMAGED' && delta < 0) {
        locked.damagedQuantity = Number(locked.damagedQuantity ?? 0) + Math.abs(delta);
      }
      locked.status = nextAvail === 0 ? 'DEPLETED' : 'ACTIVE';
      locked.updatedDate = now;
      await manager.save(InventoryBatch, locked);

      let prevStock = 0;
      let nextStock = 0;
      if (delta !== 0) {
        if (locked.itemType === 'product' && locked.productId) {
          const prod = await manager.findOne(Product, {
            where: { organizationId, productId: locked.productId },
          });
          if (prod) {
            prevStock = Number(prod.stock ?? 0);
            nextStock = Math.max(0, prevStock + delta);
            await manager.update(Product, { organizationId, productId: locked.productId }, { stock: nextStock });
          }
        } else if (locked.itemType === 'spare_part' && locked.sparePartId) {
          const spare = await manager.findOne(SparePart, {
            where: { organizationId, sparePartId: locked.sparePartId },
          });
          if (spare) {
            prevStock = Number(spare.stock ?? 0);
            nextStock = Math.max(0, prevStock + delta);
            await manager.update(SparePart, { organizationId, sparePartId: locked.sparePartId }, { stock: nextStock });
          }
        }
      }

      const adjNumber = `BR-${now}-${Math.floor(Math.random() * 900 + 100)}`;
      const adj = manager.create(StockAdjustment, {
        organizationId,
        adjustmentNumber: adjNumber,
        itemType: locked.itemType,
        productId: locked.productId,
        sparePartId: locked.sparePartId,
        batchId: locked.batchId,
        adjustmentType: input.adjustmentType ?? 'CORRECTION',
        quantity: Math.abs(delta),
        reason: input.reason.trim() || 'Batch stock reconciliation',
        remarks: input.remarks ?? `Batch ${locked.batchNumber}: ${prevAvail} → ${nextAvail}`,
        attachmentUrl: null,
        previousOnHandQuantity: prevStock,
        newOnHandQuantity: nextStock,
        previousAvailableQuantity: prevAvail,
        newAvailableQuantity: nextAvail,
        previousDamagedQuantity: 0,
        newDamagedQuantity: input.adjustmentType === 'DAMAGED' && delta < 0 ? Math.abs(delta) : 0,
        status: 'COMPLETED',
        createdBy: userId,
        approvedBy: userId,
        createdDate: now,
        updatedDate: now,
      });
      await manager.save(StockAdjustment, adj);
    });

    const list = await this.listBatches({ organizationId, page: 1, limit: 50, includeDepleted: true });
    const updated = list.data.find((b) => b.batchId === batchId);
    if (!updated) throw new ApiError(scope, 'Updated batch not found', 404);
    return updated;
  }

  /**
   * Shared transactional upsert used by Purchase Order completion and Opening Allocation.
   * Per confirmed rule: merges quantity when organization + item + batchNumber + expiryDate match;
   * creates a separate batch row otherwise.
   */
  async upsertBatchInTransaction(
    manager: EntityManager,
    organizationId: string,
    userId: string,
    input: {
      itemType: InventoryBatchItemType;
      productId: string | null;
      sparePartId: string | null;
      batchNumber: string;
      supplierId: string | null;
      purchaseOrderId: string | null;
      purchaseOrderItemId: string | null;
      manufacturingDate: string | null;
      expiryDate: string | null;
      purchasePrice: number;
      mrp: number;
      quantity: number;
      notes?: string | null;
    },
  ): Promise<InventoryBatch> {
    const repo = manager.getRepository(InventoryBatch);
    const qb = repo
      .createQueryBuilder('b')
      .setLock('pessimistic_write')
      .where('b.organization_id = :organizationId', { organizationId })
      .andWhere('b.item_type = :itemType', { itemType: input.itemType })
      .andWhere('LOWER(b.batch_number) = LOWER(:batchNumber)', { batchNumber: input.batchNumber.trim() })
      .andWhere('b.is_deleted = FALSE');

    if (input.itemType === 'product') {
      qb.andWhere('b.product_id = :productId', { productId: input.productId });
    } else {
      qb.andWhere('b.spare_part_id = :sparePartId', { sparePartId: input.sparePartId });
    }

    if (input.expiryDate) {
      qb.andWhere('b.expiry_date = :expiryDate', { expiryDate: input.expiryDate });
    } else {
      qb.andWhere('b.expiry_date IS NULL');
    }

    const existing = await qb.getOne();
    const now = unixSeconds();

    if (existing) {
      existing.initialQuantity = Number(existing.initialQuantity ?? 0) + input.quantity;
      existing.availableQuantity = Number(existing.availableQuantity ?? 0) + input.quantity;
      if (input.purchasePrice > 0) existing.purchasePrice = input.purchasePrice;
      if (input.mrp > 0) existing.mrp = input.mrp;
      if (input.manufacturingDate && !existing.manufacturingDate) {
        existing.manufacturingDate = input.manufacturingDate;
      }
      if (input.supplierId && !existing.supplierId) existing.supplierId = input.supplierId;
      existing.status = existing.availableQuantity > 0 ? 'ACTIVE' : 'DEPLETED';
      existing.updatedDate = now;
      return repo.save(existing);
    }

    const created = repo.create({
      organizationId,
      itemType: input.itemType,
      productId: input.productId,
      sparePartId: input.sparePartId,
      batchNumber: input.batchNumber.trim(),
      supplierId: input.supplierId,
      purchaseOrderId: input.purchaseOrderId,
      purchaseOrderItemId: input.purchaseOrderItemId,
      manufacturingDate: input.manufacturingDate,
      expiryDate: input.expiryDate,
      purchasePrice: input.purchasePrice,
      mrp: input.mrp,
      initialQuantity: input.quantity,
      availableQuantity: input.quantity,
      reservedQuantity: 0,
      damagedQuantity: 0,
      status: 'ACTIVE',
      notes: input.notes ?? null,
      isDeleted: false,
      createdBy: userId,
      createdDate: now,
      updatedDate: now,
    });
    return repo.save(created);
  }
}
