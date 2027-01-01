import { Container, Service } from 'typedi';
import { InventoryBatchService } from '../inventory/inventory-batch.service';
import { InventorySettingsService } from '../inventory/inventory-settings.service';
import {
  Between,
  EntityManager,
  FindOperator,
  FindOptionsOrder,
  FindOptionsWhere,
  In,
  LessThanOrEqual,
  MoreThanOrEqual,
} from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { PaymentMode } from '../../models/entities/payment-mode';
import { Product } from '../../models/entities/product';
import { PurchaseOrder } from '../../models/entities/purchase-order';
import { PurchaseOrderItem } from '../../models/entities/purchase-order-item';
import { PurchaseOrderPayment } from '../../models/entities/purchase-order-payment';
import { SparePart } from '../../models/entities/spare-part';
import { Supplier } from '../../models/entities/supplier';
import { Tax } from '../../models/entities/tax';
import {
  PurchaseOrderItemInput,
  PurchaseOrderItemType,
  PurchaseOrderListFilter,
  PurchaseOrderPaymentInput,
  PurchaseOrderStatus,
} from './purchase-orders.schema';

/** Purchase order codes (PO00001 style) are allocated per organization. */
const PURCHASE_ORDER_CODE_PREFIX = 'PO';
const PURCHASE_ORDER_TABLE = 'purchase_orders';

export const DRAFT_STATUS: PurchaseOrderStatus = 'Draft';
export const COMPLETED_STATUS: PurchaseOrderStatus = 'Completed';

const SORT_COLUMNS: Record<string, string> = {
  createdAt: 'po.createdDate',
  poDate: 'po.poDate',
  code: 'po.code',
  grandTotal: 'po.grandTotal',
  supplierName: 'po.supplierName',
};

/** Entity property names accepted by find options order (no alias prefix). */
const SORT_FIELDS: Record<string, keyof PurchaseOrder> = {
  createdAt: 'createdDate',
  poDate: 'poDate',
  code: 'code',
  grandTotal: 'grandTotal',
  supplierName: 'supplierName',
};

/** Fully-validated create payload handed to create(); nulls normalized. */
export interface CreatePurchaseOrderRow {
  supplierId: string | null;
  supplierName: string;
  supplierPhone: string | null;
  supplierGstin: string | null;
  poDate: number;
  grossAmount: number;
  discountAmount: number;
  taxableAmount: number;
  taxAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  otherCharges: number;
  roundOff: number;
  grandTotal: number;
  status: PurchaseOrderStatus;
  notes: string | null;
  items: PurchaseOrderItemInput[];
  payments: PurchaseOrderPaymentInput[];
}

/** Raw aggregates for GET /api/purchase-orders/stats. */
export interface PurchaseOrderStatsRaw {
  total: number;
  draftCount: number;
  completedCount: number;
  totalValue: number;
  totalPaid: number;
  totalBalanceDue: number;
}

/** Rounds to paise so JS float sums match NUMERIC(12,2). */
function toMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

@Service()
export class PurchaseOrderRepository {
  // -------------------------------------------------------------- list + stats

  async list(filter: PurchaseOrderListFilter): Promise<{ rows: PurchaseOrder[]; total: number }> {
    // Free-text search ORs three ILIKE columns, which find options cannot
    // express - only that path needs the query builder.
    if (filter.search) {
      return this.listWithSearch(filter);
    }

    const where: FindOptionsWhere<PurchaseOrder> = {
      organizationId: filter.organizationId,
      isDeleted: false,
    };
    if (filter.status) where.status = filter.status;
    if (filter.supplierId) where.supplierId = filter.supplierId;

    const poDate = this.poDateRange(filter);
    if (poDate) where.poDate = poDate;

    const order: FindOptionsOrder<PurchaseOrder> = {};
    order[SORT_FIELDS[filter.sortBy] ?? SORT_FIELDS.createdAt] =
      filter.sortOrder === 'asc' ? 'ASC' : 'DESC';

    const [rows, total] = await dbConfig.getRepository(PurchaseOrder).findAndCount({
      where,
      order,
      skip: (filter.page - 1) * filter.limit,
      take: filter.limit,
    });

    return { rows, total };
  }

  /** Search path (OR of three ILIKE columns) using the query builder. */
  private async listWithSearch(
    filter: PurchaseOrderListFilter,
  ): Promise<{ rows: PurchaseOrder[]; total: number }> {
    const qb = dbConfig
      .getRepository(PurchaseOrder)
      .createQueryBuilder('po')
      .where('po.organizationId = :organizationId', { organizationId: filter.organizationId })
      .andWhere('po.isDeleted = false')
      .andWhere(
        `(
          po.code ILIKE :search
          OR po.supplierName ILIKE :search
          OR po.supplierPhone ILIKE :search
        )`,
        { search: `%${filter.search}%` },
      );

    if (filter.status) qb.andWhere('po.status = :status', { status: filter.status });
    if (filter.supplierId) {
      qb.andWhere('po.supplierId = :supplierId', { supplierId: filter.supplierId });
    }
    if (filter.poDateFrom !== undefined) {
      qb.andWhere('po.poDate >= :poDateFrom', { poDateFrom: filter.poDateFrom });
    }
    if (filter.poDateTo !== undefined) {
      qb.andWhere('po.poDate <= :poDateTo', { poDateTo: filter.poDateTo });
    }

    qb.orderBy(
      SORT_COLUMNS[filter.sortBy] ?? SORT_COLUMNS.createdAt,
      filter.sortOrder === 'asc' ? 'ASC' : 'DESC',
    );

    const total = await qb.getCount();
    const rows = await qb
      .skip((filter.page - 1) * filter.limit)
      .take(filter.limit)
      .getMany();

    return { rows, total };
  }

  /** Builds the po_date range operator used by the find options path. */
  private poDateRange(filter: PurchaseOrderListFilter): FindOperator<number> | undefined {
    const from = filter.poDateFrom;
    const to = filter.poDateTo;
    if (from !== undefined && to !== undefined) return Between(from, to);
    if (from !== undefined) return MoreThanOrEqual(from);
    if (to !== undefined) return LessThanOrEqual(to);
    return undefined;
  }

  /** Raw aggregates for GET /api/purchase-orders/stats (excludes soft-deleted rows). */
  async statsRaw(organizationId: string): Promise<PurchaseOrderStatsRaw> {
    const row = (await dbConfig
      .getRepository(PurchaseOrder)
      .createQueryBuilder('po')
      .select('COUNT(*)', 'total')
      .addSelect('COUNT(*) FILTER (WHERE po.status = :draft)', 'draftCount')
      .addSelect('COUNT(*) FILTER (WHERE po.status = :completed)', 'completedCount')
      .addSelect('COALESCE(SUM(po.grandTotal), 0)', 'totalValue')
      .addSelect('COALESCE(SUM(po.amountPaid), 0)', 'totalPaid')
      .addSelect('COALESCE(SUM(po.balanceDue), 0)', 'totalBalanceDue')
      .where('po.organizationId = :organizationId', { organizationId })
      .andWhere('po.isDeleted = false')
      .setParameters({ draft: DRAFT_STATUS, completed: COMPLETED_STATUS })
      .getRawOne()) as Record<string, string | number | null>;

    return {
      total: Number(row?.total ?? 0),
      draftCount: Number(row?.draftCount ?? 0),
      completedCount: Number(row?.completedCount ?? 0),
      totalValue: Number(row?.totalValue ?? 0),
      totalPaid: Number(row?.totalPaid ?? 0),
      totalBalanceDue: Number(row?.totalBalanceDue ?? 0),
    };
  }

  /** Item counts per purchase order for the list view (single grouped query). */
  async countItemsByPurchaseOrderIds(
    organizationId: string,
    purchaseOrderIds: string[],
  ): Promise<Map<string, number>> {
    if (purchaseOrderIds.length === 0) {
      return new Map();
    }

    const rows = (await dbConfig
      .getRepository(PurchaseOrderItem)
      .createQueryBuilder('poi')
      .select('poi.purchaseOrderId', 'purchaseOrderId')
      .addSelect('COUNT(*)', 'count')
      .where('poi.organizationId = :organizationId', { organizationId })
      .andWhere('poi.purchaseOrderId IN (:...purchaseOrderIds)', { purchaseOrderIds })
      .groupBy('poi.purchaseOrderId')
      .getRawMany()) as Array<Record<string, string | number>>;

    return new Map(rows.map((row) => [String(row.purchaseOrderId), Number(row.count)]));
  }

  // ------------------------------------------------------------------ lookups

  /** Existing purchase order row (deleted rows included). */
  async findById(organizationId: string, purchaseOrderId: string): Promise<PurchaseOrder | null> {
    return dbConfig.getRepository(PurchaseOrder).findOneBy({ organizationId, purchaseOrderId });
  }

  /** Lines ordered by line_no (used by the detail payload). */
  async findItems(purchaseOrderId: string): Promise<PurchaseOrderItem[]> {
    return dbConfig.getRepository(PurchaseOrderItem).find({
      where: { purchaseOrderId },
      order: { lineNo: 'ASC' },
    });
  }

  /** Payments ordered oldest first (used by the detail payload). */
  async findPayments(purchaseOrderId: string): Promise<PurchaseOrderPayment[]> {
    return dbConfig.getRepository(PurchaseOrderPayment).find({
      where: { purchaseOrderId },
      order: { paymentDate: 'ASC', createdDate: 'ASC' },
    });
  }

  async findPayment(
    organizationId: string,
    purchaseOrderId: string,
    purchaseOrderPaymentId: string,
  ): Promise<PurchaseOrderPayment | null> {
    return dbConfig
      .getRepository(PurchaseOrderPayment)
      .findOneBy({ organizationId, purchaseOrderId, purchaseOrderPaymentId });
  }

  async findSupplier(organizationId: string, supplierId: string): Promise<Supplier | null> {
    return dbConfig.getRepository(Supplier).findOneBy({ organizationId, supplierId });
  }

  /** Payment modes for a batch of ids (existence checks and detail refs). */
  async findPaymentModes(
    organizationId: string,
    paymentModeIds: string[],
  ): Promise<Map<string, PaymentMode>> {
    const unique = [...new Set(paymentModeIds)];
    if (unique.length === 0) {
      return new Map();
    }
    const rows = await dbConfig.getRepository(PaymentMode).find({
      where: { organizationId, paymentModeId: In(unique) },
    });
    return new Map(rows.map((row) => [row.paymentModeId, row]));
  }

  /** Catalog products referenced by the item lines (batched existence check). */
  async findProducts(organizationId: string, productIds: string[]): Promise<Product[]> {
    if (productIds.length === 0) {
      return [];
    }
    return dbConfig.getRepository(Product).find({
      where: { organizationId, productId: In(productIds) },
    });
  }

  /** Spare parts referenced by the item lines (batched existence check). */
  async findSpareParts(organizationId: string, sparePartIds: string[]): Promise<SparePart[]> {
    if (sparePartIds.length === 0) {
      return [];
    }
    return dbConfig.getRepository(SparePart).find({
      where: { organizationId, sparePartId: In(sparePartIds) },
    });
  }

  /** Taxes master rows referenced by the item lines (batched existence check). */
  async findTaxes(organizationId: string, taxIds: string[]): Promise<Tax[]> {
    if (taxIds.length === 0) {
      return [];
    }
    return dbConfig.getRepository(Tax).find({
      where: { organizationId, taxId: In(taxIds) },
    });
  }

  // ------------------------------------------------------------------- writes

  /**
   * Creates the purchase order with its lines and optional payments in a
   * single transaction. When created as Completed, line quantities are posted
   * into stock in the same transaction. line_no is assigned here (1..N in
   * payload order) - clients never send it.
   */
  async create(
    organizationId: string,
    userId: string,
    now: number,
    row: CreatePurchaseOrderRow,
  ): Promise<PurchaseOrder> {
    return dbConfig.transaction(async (manager) => {
      const code = await this.allocateNextPurchaseOrderCode(manager, organizationId, now);
      const isCompleted = row.status === COMPLETED_STATUS;
      const amountPaid = toMoney(row.payments.reduce((sum, payment) => sum + payment.amount, 0));

      const purchaseOrder = await manager.getRepository(PurchaseOrder).save(
        manager.getRepository(PurchaseOrder).create({
          organizationId,
          code,
          supplierId: row.supplierId,
          supplierName: row.supplierName,
          supplierPhone: row.supplierPhone,
          supplierGstin: row.supplierGstin,
          poDate: row.poDate,
          grossAmount: row.grossAmount,
          discountAmount: row.discountAmount,
          taxableAmount: row.taxableAmount,
          taxAmount: row.taxAmount,
          cgstAmount: row.cgstAmount,
          sgstAmount: row.sgstAmount,
          igstAmount: row.igstAmount,
          otherCharges: row.otherCharges,
          roundOff: row.roundOff,
          grandTotal: row.grandTotal,
          amountPaid,
          balanceDue: toMoney(row.grandTotal - amountPaid),
          status: row.status,
          completedDate: isCompleted ? now : null,
          notes: row.notes,
          isDeleted: false,
          createdDate: now,
          updatedDate: now,
          createdBy: userId,
          updatedBy: userId,
        }),
      );

      await this.insertItems(manager, organizationId, purchaseOrder.purchaseOrderId, now, row.items);

      if (row.payments.length > 0) {
        await manager.getRepository(PurchaseOrderPayment).insert(
          row.payments.map((payment) => ({
            organizationId,
            purchaseOrderId: purchaseOrder.purchaseOrderId,
            ...this.toPaymentRow(payment),
            createdDate: now,
            updatedDate: now,
            createdBy: userId,
            updatedBy: userId,
          })),
        );
      }

      if (isCompleted) {
        const savedItems = await manager.getRepository(PurchaseOrderItem).find({
          where: { organizationId, purchaseOrderId: purchaseOrder.purchaseOrderId },
          order: { lineNo: 'ASC' },
        });
        await this.postStock(
          manager,
          organizationId,
          savedItems,
          {
            supplierId: row.supplierId,
            purchaseOrderId: purchaseOrder.purchaseOrderId,
            userId,
          },
        );
      }

      return purchaseOrder;
    });
  }

  /**
   * Applies a partial header patch and (optionally) replaces the whole item
   * set, in one transaction. Only Draft rows are touched, so a concurrent
   * completion cannot be overwritten; returns false when nothing was updated.
   * amountPaid / balanceDue are recomputed in case grandTotal changed.
   */
  async update(
    organizationId: string,
    userId: string,
    now: number,
    purchaseOrderId: string,
    patch: Partial<PurchaseOrder>,
    items: PurchaseOrderItemInput[] | null,
    payments: PurchaseOrderPaymentInput[] | null = null,
  ): Promise<boolean> {
    return dbConfig.transaction(async (manager) => {
      const existing = await manager.getRepository(PurchaseOrder).findOne({
        where: { organizationId, purchaseOrderId, isDeleted: false },
      });
      if (!existing) {
        return false;
      }

      if (existing.status === COMPLETED_STATUS && items !== null) {
        const oldItems = await manager.getRepository(PurchaseOrderItem).find({
          where: { organizationId, purchaseOrderId },
        });
        const oldProdQty = new Map<string, number>();
        const oldSpareQty = new Map<string, number>();
        for (const item of oldItems) {
          if (item.productId) {
            oldProdQty.set(item.productId, (oldProdQty.get(item.productId) ?? 0) + item.quantity);
          } else if (item.sparePartId) {
            oldSpareQty.set(item.sparePartId, (oldSpareQty.get(item.sparePartId) ?? 0) + item.quantity);
          }
        }

        const newProdQty = new Map<string, number>();
        const newSpareQty = new Map<string, number>();
        for (const item of items) {
          if (item.productId) {
            newProdQty.set(item.productId, (newProdQty.get(item.productId) ?? 0) + item.quantity);
          } else if (item.sparePartId) {
            newSpareQty.set(item.sparePartId, (newSpareQty.get(item.sparePartId) ?? 0) + item.quantity);
          }
        }

        const affectedProdIds = Array.from(new Set([...oldProdQty.keys(), ...newProdQty.keys()]));
        if (affectedProdIds.length > 0) {
          const prodRows = await manager.getRepository(Product).find({
            where: { organizationId, productId: In(affectedProdIds) },
          });
          for (const p of prodRows) {
            const nextStock =
              Number(p.stock || 0) - (oldProdQty.get(p.productId) ?? 0) + (newProdQty.get(p.productId) ?? 0);
            if (nextStock < 0 && !p.negativeStockAllowed) {
              throw new ApiError(
                'PurchaseOrders.update',
                `Cannot reduce quantity for "${p.name}" because ${Math.abs(nextStock)} unit(s) have already been sold or issued`,
              );
            }
          }
        }

        const affectedSpareIds = Array.from(new Set([...oldSpareQty.keys(), ...newSpareQty.keys()]));
        if (affectedSpareIds.length > 0) {
          const spareRows = await manager.getRepository(SparePart).find({
            where: { organizationId, sparePartId: In(affectedSpareIds) },
          });
          for (const s of spareRows) {
            const nextStock =
              Number(s.stock || 0) - (oldSpareQty.get(s.sparePartId) ?? 0) + (newSpareQty.get(s.sparePartId) ?? 0);
            if (nextStock < 0 && !s.negativeStockAllowed) {
              throw new ApiError(
                'PurchaseOrders.update',
                `Cannot reduce quantity for "${s.name}" because ${Math.abs(nextStock)} unit(s) have already been sold or issued`,
              );
            }
          }
        }

        for (const [productId, quantity] of oldProdQty) {
          await manager.decrement(Product, { organizationId, productId }, 'stock', quantity);
        }
        for (const [sparePartId, quantity] of oldSpareQty) {
          await manager.decrement(SparePart, { organizationId, sparePartId }, 'stock', quantity);
        }
      }

      const nextGrandTotal =
        patch.grandTotal !== undefined ? Number(patch.grandTotal) : Number(existing.grandTotal || 0);
      const nextAmountPaid =
        payments !== null
          ? toMoney(payments.reduce((sum, p) => sum + Number(p.amount || 0), 0))
          : toMoney(Number(existing.amountPaid || 0));

      await manager
        .getRepository(PurchaseOrder)
        .update(
          { organizationId, purchaseOrderId, isDeleted: false },
          {
            ...patch,
            amountPaid: nextAmountPaid,
            balanceDue: Math.max(0, toMoney(nextGrandTotal - nextAmountPaid)),
            updatedBy: userId,
          },
        );

      if (items !== null) {
        await manager.getRepository(PurchaseOrderItem).delete({ organizationId, purchaseOrderId });
        await this.insertItems(manager, organizationId, purchaseOrderId, now, items);

        if (existing.status === COMPLETED_STATUS) {
          await this.postStock(manager, organizationId, items);
        }
      }

      if (payments !== null) {
        await manager
          .getRepository(PurchaseOrderPayment)
          .delete({ organizationId, purchaseOrderId });
        if (payments.length > 0) {
          await manager.getRepository(PurchaseOrderPayment).insert(
            payments.map((payment) => ({
              organizationId,
              purchaseOrderId,
              ...this.toPaymentRow(payment),
              createdDate: now,
              updatedDate: now,
              createdBy: userId,
              updatedBy: userId,
            })),
          );
        }
      }

      await this.recalculatePaymentTotals(manager, organizationId, purchaseOrderId);
      return true;
    });
  }

  /**
   * Draft -> Completed: stamps completed_date and posts every line quantity
   * into products.stock / spare_parts.stock in one transaction. The status
   * update is guarded on status = Draft so two concurrent calls can never post
   * stock twice; returns false when the PO was not in Draft.
   */
  async complete(
    organizationId: string,
    userId: string,
    now: number,
    purchaseOrderId: string,
  ): Promise<boolean> {
    return dbConfig.transaction(async (manager) => {
      const result = await manager.getRepository(PurchaseOrder).update(
        { organizationId, purchaseOrderId, status: DRAFT_STATUS, isDeleted: false },
        { status: COMPLETED_STATUS, completedDate: now, updatedBy: userId },
      );
      if (!result.affected) {
        return false;
      }

      const po = await manager.getRepository(PurchaseOrder).findOneBy({ organizationId, purchaseOrderId });
      const items = await manager.getRepository(PurchaseOrderItem).find({
        where: { organizationId, purchaseOrderId },
      });
      await this.postStock(manager, organizationId, items, {
        supplierId: po?.supplierId ?? null,
        purchaseOrderId,
        userId,
      });
      return true;
    });
  }

  /** Soft delete; guarded on Draft so stock never needs reversing. */
  async softDelete(organizationId: string, userId: string, purchaseOrderId: string): Promise<boolean> {
    const result = await dbConfig
      .getRepository(PurchaseOrder)
      .update(
        { organizationId, purchaseOrderId, status: DRAFT_STATUS, isDeleted: false },
        { isDeleted: true, updatedBy: userId },
      );
    return Boolean(result.affected);
  }

  /**
   * Adds a payment and recomputes the header roll-ups. The header row is
   * locked first so concurrent payments cannot together overpay; returns
   * false (nothing written) when the amount exceeds the outstanding balance.
   */
  async addPayment(
    organizationId: string,
    userId: string,
    now: number,
    purchaseOrderId: string,
    payment: PurchaseOrderPaymentInput,
  ): Promise<boolean> {
    return dbConfig.transaction(async (manager) => {
      const header = await manager
        .getRepository(PurchaseOrder)
        .createQueryBuilder('po')
        .setLock('pessimistic_write')
        .where('po.organizationId = :organizationId', { organizationId })
        .andWhere('po.purchaseOrderId = :purchaseOrderId', { purchaseOrderId })
        .getOneOrFail();

      const paid = await this.sumPayments(manager, organizationId, purchaseOrderId);
      if (toMoney(paid + payment.amount) > header.grandTotal) {
        return false;
      }

      await manager.getRepository(PurchaseOrderPayment).insert({
        organizationId,
        purchaseOrderId,
        ...this.toPaymentRow(payment),
        createdDate: now,
        updatedDate: now,
        createdBy: userId,
        updatedBy: userId,
      });

      await this.recalculatePaymentTotals(manager, organizationId, purchaseOrderId);
      return true;
    });
  }

  /** Removes a payment and recomputes the header roll-ups. */
  async deletePayment(
    organizationId: string,
    userId: string,
    purchaseOrderId: string,
    purchaseOrderPaymentId: string,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      await manager
        .getRepository(PurchaseOrderPayment)
        .delete({ organizationId, purchaseOrderId, purchaseOrderPaymentId });
      await this.recalculatePaymentTotals(manager, organizationId, purchaseOrderId);
      await manager
        .getRepository(PurchaseOrder)
        .update({ organizationId, purchaseOrderId }, { updatedBy: userId });
    });
  }

  // ------------------------------------------------------------------ helpers

  private async insertItems(
    manager: EntityManager,
    organizationId: string,
    purchaseOrderId: string,
    now: number,
    items: PurchaseOrderItemInput[],
  ): Promise<void> {
    await manager.getRepository(PurchaseOrderItem).insert(
      items.map((item, index) => ({
        organizationId,
        purchaseOrderId,
        lineNo: index + 1,
        ...this.toItemRow(item),
        createdDate: now,
        updatedDate: now,
      })),
    );
  }

  /** Maps a validated item input onto purchase_order_items columns. */
  private toItemRow(item: PurchaseOrderItemInput) {
    return {
      itemType: item.itemType,
      productId: item.itemType === 'product' ? (item.productId ?? null) : null,
      sparePartId: item.itemType === 'spare_part' ? (item.sparePartId ?? null) : null,
      itemName: item.itemName,
      sku: item.sku ?? null,
      hsn: item.hsn ?? null,
      taxId: item.taxId ?? null,
      quantity: item.quantity,
      unitCost: item.unitCost,
      unitMrp: item.unitMrp,
      discountAmount: item.discountAmount,
      gstRate: item.gstRate,
      taxableAmount: item.taxableAmount,
      taxAmount: item.taxAmount,
      lineTotal: item.lineTotal,
      batchNumber: item.batchNumber?.trim() || null,
      manufacturingDate: item.manufacturingDate || null,
      expiryDate: item.expiryDate || null,
    };
  }

  private toPaymentRow(payment: PurchaseOrderPaymentInput) {
    return {
      paymentModeId: payment.paymentModeId,
      amount: payment.amount,
      paymentDate: payment.paymentDate,
      referenceNo: payment.referenceNo ?? null,
      notes: payment.notes ?? null,
    };
  }

  /**
   * Adds line quantities to products.stock / spare_parts.stock. Quantities are
   * aggregated per item first so each catalog row is updated once.
   * When Batch-wise Inventory is enabled for the organization, also creates
   * or merges inventory_batches rows inside the same transaction.
   */
  private async postStock(
    manager: EntityManager,
    organizationId: string,
    items: Array<{
      itemType?: PurchaseOrderItemType | string;
      productId?: string | null;
      sparePartId?: string | null;
      quantity: number;
      unitCost?: number;
      unitMrp?: number;
      batchNumber?: string | null;
      manufacturingDate?: string | null;
      expiryDate?: string | null;
      purchaseOrderItemId?: string | null;
    }>,
    batchContext?: {
      supplierId?: string | null;
      purchaseOrderId?: string | null;
      userId?: string | null;
    },
  ): Promise<void> {
    const isBatchMode = await Container.get(InventorySettingsService).isBatchModeEnabled(
      organizationId,
      manager,
    );

    if (isBatchMode) {
      const batchService = Container.get(InventoryBatchService);
      for (const item of items) {
        const batchNo = String(item.batchNumber ?? '').trim();
        if (!batchNo) {
          throw new ApiError(
            'PurchaseOrders.batch',
            'Batch number is required for all purchase items when Batch-wise Inventory is enabled.',
            400,
          );
        }
        const itemType = item.sparePartId ? 'spare_part' : 'product';
        const batch = await batchService.upsertBatchInTransaction(
          manager,
          organizationId,
          batchContext?.userId ?? '',
          {
            itemType,
            productId: itemType === 'product' ? (item.productId ?? null) : null,
            sparePartId: itemType === 'spare_part' ? (item.sparePartId ?? null) : null,
            batchNumber: batchNo,
            supplierId: batchContext?.supplierId ?? null,
            purchaseOrderId: batchContext?.purchaseOrderId ?? null,
            purchaseOrderItemId: item.purchaseOrderItemId ?? null,
            manufacturingDate: item.manufacturingDate ?? null,
            expiryDate: item.expiryDate ?? null,
            purchasePrice: Number(item.unitCost ?? 0),
            mrp: Number(item.unitMrp ?? 0),
            quantity: item.quantity,
          },
        );
        if (item.purchaseOrderItemId) {
          await manager.update(
            PurchaseOrderItem,
            { organizationId, purchaseOrderItemId: item.purchaseOrderItemId },
            { batchId: batch.batchId },
          );
        }
      }
    }

    const productQty = new Map<string, number>();
    const sparePartQty = new Map<string, number>();
    for (const item of items) {
      if (item.productId) {
        productQty.set(item.productId, (productQty.get(item.productId) ?? 0) + item.quantity);
      } else if (item.sparePartId) {
        sparePartQty.set(
          item.sparePartId,
          (sparePartQty.get(item.sparePartId) ?? 0) + item.quantity,
        );
      }
    }

    for (const [productId, quantity] of productQty) {
      await manager.increment(Product, { organizationId, productId }, 'stock', quantity);
    }
    for (const [sparePartId, quantity] of sparePartQty) {
      await manager.increment(SparePart, { organizationId, sparePartId }, 'stock', quantity);
    }
  }

  private async sumPayments(
    manager: EntityManager,
    organizationId: string,
    purchaseOrderId: string,
  ): Promise<number> {
    const row = (await manager
      .getRepository(PurchaseOrderPayment)
      .createQueryBuilder('pop')
      .select('COALESCE(SUM(pop.amount), 0)', 'paid')
      .where('pop.organizationId = :organizationId', { organizationId })
      .andWhere('pop.purchaseOrderId = :purchaseOrderId', { purchaseOrderId })
      .getRawOne()) as Record<string, string | number | null>;
    return Number(row?.paid ?? 0);
  }

  /** Re-derives amount_paid / balance_due from the payment rows. */
  private async recalculatePaymentTotals(
    manager: EntityManager,
    organizationId: string,
    purchaseOrderId: string,
  ): Promise<void> {
    const header = await manager
      .getRepository(PurchaseOrder)
      .findOneByOrFail({ organizationId, purchaseOrderId });
    const amountPaid = toMoney(await this.sumPayments(manager, organizationId, purchaseOrderId));

    await manager.getRepository(PurchaseOrder).update(
      { organizationId, purchaseOrderId },
      { amountPaid, balanceDue: toMoney(header.grandTotal - amountPaid) },
    );
  }

  /**
   * Reserves the next org-scoped purchase order code inside the caller's
   * transaction (row lock on organization_code_sequences).
   */
  private async allocateNextPurchaseOrderCode(
    manager: EntityManager,
    organizationId: string,
    now: number,
  ): Promise<string> {
    await manager
      .createQueryBuilder()
      .insert()
      .into(OrganizationCodeSequence)
      .values({
        organizationId,
        masterTable: PURCHASE_ORDER_TABLE,
        codePrefix: PURCHASE_ORDER_CODE_PREFIX,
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
      .andWhere('s.masterTable = :masterTable', { masterTable: PURCHASE_ORDER_TABLE })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.codePrefix = PURCHASE_ORDER_CODE_PREFIX;
    seq.updatedDate = now;
    await manager.save(seq);

    return `${PURCHASE_ORDER_CODE_PREFIX}${String(nextNumber).padStart(5, '0')}`;
  }
}
