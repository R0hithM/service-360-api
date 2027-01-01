import { Container, Service } from 'typedi';
import { CustomerWarrantyRepository, parseDurationMonths } from '../customer-warranties/customer-warranty.repository';
import { InventoryBatch } from '../../models/entities/inventory-batch';
import { SalesOrderItemBatch } from '../../models/entities/sales-order-item-batch';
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
import { consumeCustomerAdvanceFifo } from '../../utils/advance-balance';
import { ApiError } from '../../models/api-error';
import { Customer } from '../../models/entities/customer';
import { CustomerProduct } from '../../models/entities/customer-product';
import { CustomerSparePart } from '../../models/entities/customer-spare-part';
import { InventoryTransaction } from '../../models/entities/inventory-transaction';
import { Invoice } from '../../models/entities/invoice';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { PaymentMode } from '../../models/entities/payment-mode';
import { Product } from '../../models/entities/product';
import { SalesOrder } from '../../models/entities/sales-order';
import { SalesOrderItem } from '../../models/entities/sales-order-item';
import { SalesOrderPayment } from '../../models/entities/sales-order-payment';
import { SalesReturn } from '../../models/entities/sales-return';
import { SalesReturnItem } from '../../models/entities/sales-return-item';
import { Brand, ServiceType } from '../../models/entities/simple-masters';
import { SparePart } from '../../models/entities/spare-part';
import { Tax } from '../../models/entities/tax';
import { Warranty } from '../../models/entities/warranty';
import {
  SalesOrderItemInput,
  SalesOrderListFilter,
  SalesOrderPaymentInput,
  SalesOrderStatus,
  CreateSalesReturnInput,
  SalesReturnDto,
} from './sales-orders.schema';

/** Sales order codes (INV00001 style) are allocated per organization. */
const SALES_ORDER_CODE_PREFIX = 'INV';
const SALES_ORDER_TABLE = 'sales_orders';
const SALES_RETURN_CODE_PREFIX = 'SRTN';
const SALES_RETURN_TABLE = 'sales_returns';

export const DRAFT_STATUS: SalesOrderStatus = 'Draft';
export const COMPLETED_STATUS: SalesOrderStatus = 'Completed';

const SORT_COLUMNS: Record<string, string> = {
  createdAt: 'so.createdDate',
  orderDate: 'so.orderDate',
  code: 'so.code',
  grandTotal: 'so.grandTotal',
  customerName: 'so.customerName',
};

/** Entity property names accepted by find options order (no alias prefix). */
const SORT_FIELDS: Record<string, keyof SalesOrder> = {
  createdAt: 'createdDate',
  orderDate: 'orderDate',
  code: 'code',
  grandTotal: 'grandTotal',
  customerName: 'customerName',
};

/** Fully-validated create payload handed to create(); nulls normalized. */
export interface CreateSalesOrderRow {
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  customerGstin: string | null;
  customerSegment?: 'B2B' | 'B2C' | null;
  orderDate: number;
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
  advanceAppliedAmount?: number;
  status: SalesOrderStatus;
  notes: string | null;
  items: SalesOrderItemInput[];
  payments: SalesOrderPaymentInput[];
}

/** Raw aggregates for GET /api/sales-orders/stats. */
export interface SalesOrderStatsRaw {
  total: number;
  draftCount: number;
  completedCount: number;
  totalValue: number;
  totalPaid: number;
  totalBalanceDue: number;
}

function parseWarrantyMonthsSafe(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const match = String(val).match(/\d+/);
  if (!match) return null;
  const n = parseInt(match[0], 10);
  return !isNaN(n) && n > 0 ? n : null;
}

/** Rounds to paise so JS float sums match NUMERIC(12,2). */
function toMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The line fields that matter for stock (service lines carry neither id). */
type StockLine = { productId?: string | null; sparePartId?: string | null; quantity: number };

/** Aggregates quantities per catalog row so each row is updated once. */
function aggregateStockLines(items: StockLine[]) {
  const productQty = new Map<string, number>();
  const sparePartQty = new Map<string, number>();
  for (const item of items) {
    if (item.productId) {
      productQty.set(item.productId, (productQty.get(item.productId) ?? 0) + item.quantity);
    } else if (item.sparePartId) {
      sparePartQty.set(item.sparePartId, (sparePartQty.get(item.sparePartId) ?? 0) + item.quantity);
    }
  }
  return { productQty, sparePartQty };
}

@Service()
export class SalesOrderRepository {
  // -------------------------------------------------------------- list + stats

  private async overlayInvoicePaymentState(
    organizationId: string,
    rows: SalesOrder[],
  ): Promise<SalesOrder[]> {
    if (rows.length === 0) return rows;
    const ids = rows.map((r) => r.salesOrderId);
    const invRows = (await dbConfig.query(
      `SELECT source_id AS "salesOrderId",
              amount_paid AS "amountPaid",
              balance_due AS "balanceDue"
       FROM invoices
       WHERE organization_id = $1
         AND source_type = 'sales_order'
         AND source_id = ANY($2::text[])
         AND is_deleted = FALSE`,
      [organizationId, ids],
    )) as Array<{ salesOrderId: string; amountPaid: string | number; balanceDue: string | number }>;

    if (invRows.length === 0) return rows;
    const byOrderId = new Map<string, { amountPaid: number; balanceDue: number }>();
    for (const inv of invRows) {
      byOrderId.set(String(inv.salesOrderId), {
        amountPaid: toMoney(Number(inv.amountPaid ?? 0)),
        balanceDue: Math.max(0, toMoney(Number(inv.balanceDue ?? 0))),
      });
    }

    for (const row of rows) {
      const live = byOrderId.get(row.salesOrderId);
      if (!live) continue;
      row.amountPaid = live.amountPaid;
      row.balanceDue = live.balanceDue;
    }
    return rows;
  }

  async list(filter: SalesOrderListFilter): Promise<{ rows: SalesOrder[]; total: number }> {
    // Free-text search, paymentStatus, customerSegment, or categoryId require QueryBuilder.
    if (filter.search || filter.paymentStatus || filter.customerSegment || filter.categoryId) {
      return this.listWithSearch(filter);
    }

    const where: FindOptionsWhere<SalesOrder> = {
      organizationId: filter.organizationId,
      isDeleted: false,
    };
    if (filter.status) where.status = filter.status;
    if (filter.customerId) where.customerId = filter.customerId;

    const orderDate = this.orderDateRange(filter);
    if (orderDate) where.orderDate = orderDate;

    const order: FindOptionsOrder<SalesOrder> = {};
    order[SORT_FIELDS[filter.sortBy] ?? SORT_FIELDS.createdAt] =
      filter.sortOrder === 'asc' ? 'ASC' : 'DESC';

    const [rows, total] = await dbConfig.getRepository(SalesOrder).findAndCount({
      where,
      order,
      skip: (filter.page - 1) * filter.limit,
      take: filter.limit,
    });

    await this.overlayInvoicePaymentState(filter.organizationId, rows);
    return { rows, total };
  }

  /** Search path (OR of three ILIKE columns) using the query builder. */
  private async listWithSearch(
    filter: SalesOrderListFilter,
  ): Promise<{ rows: SalesOrder[]; total: number }> {
    const qb = dbConfig
      .getRepository(SalesOrder)
      .createQueryBuilder('so')
      .where('so.organizationId = :organizationId', { organizationId: filter.organizationId })
      .andWhere('so.isDeleted = false');

    if (filter.search) {
      qb.andWhere(
        `(
          so.code ILIKE :search
          OR so.customerName ILIKE :search
          OR so.customerPhone ILIKE :search
        )`,
        { search: `%${filter.search}%` },
      );
    }

    if (filter.paymentStatus === 'paid') {
      qb.leftJoin(
        'invoices',
        'inv_ps',
        "inv_ps.organization_id = so.organization_id AND inv_ps.source_type = 'sales_order' AND inv_ps.source_id = so.sales_order_id::text AND inv_ps.is_deleted = FALSE",
      ).andWhere('COALESCE(inv_ps.balance_due, so.balanceDue, 0) <= 0');
    } else if (filter.paymentStatus === 'due') {
      qb.leftJoin(
        'invoices',
        'inv_ps',
        "inv_ps.organization_id = so.organization_id AND inv_ps.source_type = 'sales_order' AND inv_ps.source_id = so.sales_order_id::text AND inv_ps.is_deleted = FALSE",
      ).andWhere('COALESCE(inv_ps.balance_due, so.balanceDue, 0) > 0');
    }

    if (filter.customerSegment) {
      qb.leftJoin(
        Customer,
        'cust',
        'cust.customer_id = so.customer_id AND cust.organization_id = so.organization_id',
      ).andWhere(
        "UPPER(COALESCE(so.customer_segment, cust.customer_segment, CASE WHEN NULLIF(TRIM(so.customer_gstin), '') IS NOT NULL THEN 'B2B' ELSE 'B2C' END)) = :customerSegment",
        {
          customerSegment: filter.customerSegment,
        },
      );
    }

    if (filter.categoryId) {
      qb.andWhere(
        `EXISTS (
          SELECT 1
          FROM sales_order_items soi
          INNER JOIN products p
            ON p.product_id = soi.product_id
           AND p.organization_id = soi.organization_id
          WHERE soi.sales_order_id = so.sales_order_id
            AND soi.organization_id = so.organization_id
            AND p.category_id = :categoryId
        )`,
        { categoryId: filter.categoryId },
      );
    }

    if (filter.status) qb.andWhere('so.status = :status', { status: filter.status });
    if (filter.customerId) {
      qb.andWhere('so.customerId = :customerId', { customerId: filter.customerId });
    }
    if (filter.orderDateFrom !== undefined) {
      qb.andWhere('so.orderDate >= :orderDateFrom', { orderDateFrom: filter.orderDateFrom });
    }
    if (filter.orderDateTo !== undefined) {
      qb.andWhere('so.orderDate <= :orderDateTo', { orderDateTo: filter.orderDateTo });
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

    await this.overlayInvoicePaymentState(filter.organizationId, rows);
    return { rows, total };
  }

  /** Builds the order_date range operator used by the find options path. */
  private orderDateRange(filter: SalesOrderListFilter): FindOperator<number> | undefined {
    const from = filter.orderDateFrom;
    const to = filter.orderDateTo;
    if (from !== undefined && to !== undefined) return Between(from, to);
    if (from !== undefined) return MoreThanOrEqual(from);
    if (to !== undefined) return LessThanOrEqual(to);
    return undefined;
  }

  /** Raw aggregates for GET /api/sales-orders/stats (excludes soft-deleted rows). */
  async statsRaw(organizationId: string): Promise<SalesOrderStatsRaw> {
    const row = (await dbConfig
      .getRepository(SalesOrder)
      .createQueryBuilder('so')
      .leftJoin(
        'invoices',
        'inv',
        "inv.organization_id = so.organization_id AND inv.source_type = 'sales_order' AND inv.source_id = so.sales_order_id::text AND inv.is_deleted = FALSE",
      )
      .select('COUNT(*)', 'total')
      .addSelect('COUNT(*) FILTER (WHERE so.status = :draft)', 'draftCount')
      .addSelect('COUNT(*) FILTER (WHERE so.status = :completed)', 'completedCount')
      .addSelect('COALESCE(SUM(so.grandTotal), 0)', 'totalValue')
      .addSelect('COALESCE(SUM(COALESCE(inv.amount_paid, so.amountPaid)), 0)', 'totalPaid')
      .addSelect('COALESCE(SUM(COALESCE(inv.balance_due, so.balanceDue)), 0)', 'totalBalanceDue')
      .where('so.organizationId = :organizationId', { organizationId })
      .andWhere('so.isDeleted = false')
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

  /** Item counts per sales order for the list view (single grouped query). */
  async countItemsBySalesOrderIds(
    organizationId: string,
    salesOrderIds: string[],
  ): Promise<Map<string, number>> {
    if (salesOrderIds.length === 0) {
      return new Map();
    }

    const rows = (await dbConfig
      .getRepository(SalesOrderItem)
      .createQueryBuilder('soi')
      .select('soi.salesOrderId', 'salesOrderId')
      .addSelect('COUNT(*)', 'count')
      .where('soi.organizationId = :organizationId', { organizationId })
      .andWhere('soi.salesOrderId IN (:...salesOrderIds)', { salesOrderIds })
      .groupBy('soi.salesOrderId')
      .getRawMany()) as Array<Record<string, string | number>>;

    return new Map(rows.map((row) => [String(row.salesOrderId), Number(row.count)]));
  }

  // ------------------------------------------------------------------ lookups

  /** Existing sales order row (deleted rows included). */
  async findById(organizationId: string, salesOrderId: string): Promise<SalesOrder | null> {
    const row = await dbConfig.getRepository(SalesOrder).findOneBy({ organizationId, salesOrderId });
    if (!row) return null;
    await this.overlayInvoicePaymentState(organizationId, [row]);
    return row;
  }

  /** Lines ordered by line_no (used by the detail payload). */
  async findItems(salesOrderId: string): Promise<SalesOrderItem[]> {
    return dbConfig.getRepository(SalesOrderItem).find({
      where: { salesOrderId },
      order: { lineNo: 'ASC' },
    });
  }

  /** Payments ordered oldest first (used by the detail payload). */
  async findPayments(salesOrderId: string): Promise<SalesOrderPayment[]> {
    return dbConfig.getRepository(SalesOrderPayment).find({
      where: { salesOrderId },
      order: { paymentDate: 'ASC', createdDate: 'ASC' },
    });
  }

  async findPayment(
    organizationId: string,
    salesOrderId: string,
    salesOrderPaymentId: string,
  ): Promise<SalesOrderPayment | null> {
    return dbConfig
      .getRepository(SalesOrderPayment)
      .findOneBy({ organizationId, salesOrderId, salesOrderPaymentId });
  }

  async findCustomer(organizationId: string, customerId: string): Promise<Customer | null> {
    return dbConfig.getRepository(Customer).findOneBy({ organizationId, customerId });
  }

  /** Service types referenced by the item lines (batched existence check). */
  async findServiceTypes(organizationId: string, serviceTypeIds: string[]): Promise<ServiceType[]> {
    if (serviceTypeIds.length === 0) {
      return [];
    }
    return dbConfig.getRepository(ServiceType).find({
      where: { organizationId, serviceTypeId: In(serviceTypeIds) },
    });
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
   * Creates the sales order with its lines and optional payments in a
   * single transaction. When created as Completed, stock is deducted and the
   * customer roll-ups are updated in the same transaction (an insufficient
   * stock ApiError rolls everything back). line_no is assigned here (1..N in
   * payload order) - clients never send it.
   */
  async create(
    organizationId: string,
    userId: string,
    now: number,
    row: CreateSalesOrderRow,
  ): Promise<SalesOrder> {
    return dbConfig.transaction((manager) =>
      this.createWithManager(manager, organizationId, userId, now, row),
    );
  }

  /**
   * Transaction-participating variant of create() so parent workflows (such as
   * Credit Note -> Tax Invoice conversion) execute atomically inside one ACID transaction.
   */
  async createWithManager(
    manager: EntityManager,
    organizationId: string,
    userId: string | null,
    now: number,
    row: CreateSalesOrderRow,
  ): Promise<SalesOrder> {
    const safeUserId =
      userId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)
        ? userId
        : null;
    const code = await this.allocateNextSalesOrderCode(manager, organizationId, now);
    const isCompleted = row.status === COMPLETED_STATUS;
    const amountPaid = toMoney(row.payments.reduce((sum, payment) => sum + payment.amount, 0));
    const advanceApplied = toMoney(Math.max(0, Number(row.advanceAppliedAmount ?? 0)));

    // Consume eligible customer advance sources FIFO inside this transaction
    // (strictly excluding active product-linked credit notes).
    if (advanceApplied > 0) {
      if (!row.customerId) {
        throw new Error('Customer ID is required to apply advance payment balance');
      }
      await consumeCustomerAdvanceFifo(manager, organizationId, row.customerId, advanceApplied, now);
    }

    const salesOrder = await manager.getRepository(SalesOrder).save(
      manager.getRepository(SalesOrder).create({
        organizationId,
        code,
        customerId: row.customerId,
        customerName: row.customerName,
        customerPhone: row.customerPhone,
        customerGstin: row.customerGstin,
        customerSegment: row.customerSegment ?? (row.customerGstin?.trim() ? 'B2B' : 'B2C'),
        orderDate: row.orderDate,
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
        advanceAppliedAmount: advanceApplied,
        balanceDue: Math.max(0, toMoney(row.grandTotal - amountPaid - advanceApplied)),
        status: row.status,
        completedDate: isCompleted ? now : null,
        notes: row.notes,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
        createdBy: safeUserId,
        updatedBy: safeUserId,
      }),
    );

    const isB2BSale =
      row.customerSegment === 'B2B' || Boolean(row.customerGstin && row.customerGstin.trim());
    await this.insertItems(manager, organizationId, salesOrder.salesOrderId, now, row.items, isB2BSale);

    if (row.payments.length > 0) {
      await manager.getRepository(SalesOrderPayment).insert(
        row.payments.map((payment) => ({
          organizationId,
          salesOrderId: salesOrder.salesOrderId,
          ...this.toPaymentRow(payment),
          createdDate: now,
          updatedDate: now,
          createdBy: safeUserId,
          updatedBy: safeUserId,
        })),
      );
    }

    if (isCompleted) {
      await this.applyCompletion(manager, organizationId, salesOrder, row.items, now, safeUserId);
    }

    return salesOrder;
  }

  /** Public wrapper for callers allocating an INV code inside their own transaction. */
  async allocateNextInvoiceCode(
    manager: EntityManager,
    organizationId: string,
    now: number,
  ): Promise<string> {
    return this.allocateNextSalesOrderCode(manager, organizationId, now);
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
    salesOrderId: string,
    patch: Partial<SalesOrder>,
    items: SalesOrderItemInput[] | null,
    payments: SalesOrderPaymentInput[] | null = null,
  ): Promise<boolean> {
    return dbConfig.transaction(async (manager) => {
      const existing = await manager.getRepository(SalesOrder).findOne({
        where: { organizationId, salesOrderId, isDeleted: false },
      });
      if (!existing) {
        return false;
      }

      const oldItems =
        items !== null
          ? await manager.getRepository(SalesOrderItem).find({
              where: { organizationId, salesOrderId },
              order: { lineNo: 'ASC' },
            })
          : [];

      if (existing.status === COMPLETED_STATUS && items !== null) {
        const oldQty = aggregateStockLines(oldItems);
        for (const [productId, quantity] of oldQty.productQty) {
          await manager.increment(Product, { organizationId, productId }, 'stock', quantity);
        }
        for (const [sparePartId, quantity] of oldQty.sparePartQty) {
          await manager.increment(SparePart, { organizationId, sparePartId }, 'stock', quantity);
        }
      }

      const nextGrandTotal =
        patch.grandTotal !== undefined ? Number(patch.grandTotal) : Number(existing.grandTotal || 0);
      const nextAmountPaid =
        payments !== null
          ? toMoney(payments.reduce((sum, p) => sum + Number(p.amount || 0), 0))
          : toMoney(Number(existing.amountPaid || 0));

      await manager
        .getRepository(SalesOrder)
        .update(
          { organizationId, salesOrderId, isDeleted: false },
          {
            ...patch,
            amountPaid: nextAmountPaid,
            balanceDue: Math.max(0, toMoney(nextGrandTotal - nextAmountPaid)),
            updatedBy: userId,
          },
        );

      if (items !== null) {
        const oldItemIds = oldItems.map((it) => it.salesOrderItemId);
        const returnedByItemId = new Map<string, number>();
        if (oldItemIds.length > 0) {
          const returnRows = (await manager
            .getRepository(SalesReturnItem)
            .createQueryBuilder('sri')
            .select('sri.salesOrderItemId', 'salesOrderItemId')
            .addSelect('COALESCE(SUM(sri.quantity), 0)', 'returnedQty')
            .where('sri.organizationId = :organizationId', { organizationId })
            .andWhere('sri.salesOrderItemId IN (:...oldItemIds)', { oldItemIds })
            .groupBy('sri.salesOrderItemId')
            .getRawMany()) as Array<{ salesOrderItemId: string; returnedQty: string | number }>;
          for (const r of returnRows) {
            returnedByItemId.set(r.salesOrderItemId, Number(r.returnedQty || 0));
          }
        }

        const matchedOldIds = new Set<string>();
        const matchPlan: Array<{
          incoming: SalesOrderItemInput;
          index: number;
          existingItem: SalesOrderItem | null;
        }> = items.map((incoming, index) => {
          let existingItem: SalesOrderItem | null = null;
          if (incoming.salesOrderItemId) {
            existingItem =
              oldItems.find(
                (o) =>
                  o.salesOrderItemId === incoming.salesOrderItemId &&
                  !matchedOldIds.has(o.salesOrderItemId),
              ) ?? null;
          }
          if (!existingItem) {
            const refId =
              incoming.itemType === 'product'
                ? incoming.productId
                : incoming.itemType === 'spare_part'
                  ? incoming.sparePartId
                  : incoming.serviceTypeId;
            existingItem =
              oldItems.find((o) => {
                if (matchedOldIds.has(o.salesOrderItemId)) return false;
                if (o.itemType !== incoming.itemType) return false;
                const oldRefId =
                  o.itemType === 'product'
                    ? o.productId
                    : o.itemType === 'spare_part'
                      ? o.sparePartId
                      : o.serviceTypeId;
                return Boolean(refId && oldRefId && refId === oldRefId);
              }) ?? null;
          }
          if (existingItem) {
            matchedOldIds.add(existingItem.salesOrderItemId);
          }
          return { incoming, index, existingItem };
        });

        const itemsToRemove = oldItems.filter((o) => !matchedOldIds.has(o.salesOrderItemId));
        for (const removed of itemsToRemove) {
          const retQty = returnedByItemId.get(removed.salesOrderItemId) ?? 0;
          if (retQty > 0) {
            throw new ApiError(
              'SalesOrders.update',
              `Cannot remove "${removed.itemName}" because ${retQty} unit(s) already have a Sales Return`,
            );
          }
        }

        for (const entry of matchPlan) {
          if (entry.existingItem) {
            const retQty = returnedByItemId.get(entry.existingItem.salesOrderItemId) ?? 0;
            if (entry.incoming.quantity < retQty) {
              throw new ApiError(
                'SalesOrders.update',
                `Quantity for "${entry.incoming.itemName}" cannot be less than returned quantity (${retQty})`,
              );
            }
          }
        }

        if (itemsToRemove.length > 0) {
          await manager.getRepository(SalesOrderItem).delete({
            organizationId,
            salesOrderItemId: In(itemsToRemove.map((r) => r.salesOrderItemId)),
          });
        }

        // Shift remaining existing items to a high temporary lineNo offset so
        // reordering never collides with uq_sales_order_items_line (sales_order_id, line_no).
        for (let idx = 0; idx < matchPlan.length; idx++) {
          const entry = matchPlan[idx];
          if (entry.existingItem) {
            await manager.getRepository(SalesOrderItem).update(
              { organizationId, salesOrderItemId: entry.existingItem.salesOrderItemId },
              { lineNo: 100000 + idx + 1 },
            );
          }
        }

        const effectiveSegment = patch.customerSegment ?? existing.customerSegment;
        const effectiveGstin = patch.customerGstin !== undefined ? patch.customerGstin : existing.customerGstin;
        const isB2BSale =
          effectiveSegment === 'B2B' || Boolean(effectiveGstin && effectiveGstin.trim());

        for (const entry of matchPlan) {
          if (entry.existingItem) {
            await manager.getRepository(SalesOrderItem).update(
              { organizationId, salesOrderItemId: entry.existingItem.salesOrderItemId },
              {
                lineNo: entry.index + 1,
                ...this.toItemRow(entry.incoming, isB2BSale),
                updatedDate: now,
              },
            );
          } else {
            await manager.getRepository(SalesOrderItem).insert({
              organizationId,
              salesOrderId,
              lineNo: entry.index + 1,
              ...this.toItemRow(entry.incoming, isB2BSale),
              createdDate: now,
              updatedDate: now,
            });
          }
        }

        if (existing.status === COMPLETED_STATUS) {
          const newQty = aggregateStockLines(items);
          await this.deductStock(
            manager,
            organizationId,
            Product,
            'productId',
            newQty.productQty,
            salesOrderId,
            existing.code,
            now,
            userId,
          );
          await this.deductStock(
            manager,
            organizationId,
            SparePart,
            'sparePartId',
            newQty.sparePartQty,
            salesOrderId,
            existing.code,
            now,
            userId,
          );
          const refreshedHeader = await manager
            .getRepository(SalesOrder)
            .findOneByOrFail({ organizationId, salesOrderId });
          await this.reconcileCustomerAssetsOnUpdate(
            manager,
            organizationId,
            refreshedHeader,
            now,
            userId,
          );
        }
      }

      if (payments !== null) {
        await manager.getRepository(SalesOrderPayment).delete({ organizationId, salesOrderId });
        if (payments.length > 0) {
          await manager.getRepository(SalesOrderPayment).insert(
            payments.map((payment) => ({
              organizationId,
              salesOrderId,
              ...this.toPaymentRow(payment),
              createdDate: now,
              updatedDate: now,
              createdBy: userId,
              updatedBy: userId,
            })),
          );
        }
      }

      await this.recalculatePaymentTotals(manager, organizationId, salesOrderId);

      if (existing.status === COMPLETED_STATUS) {
        const updatedHeader = await manager
          .getRepository(SalesOrder)
          .findOneByOrFail({ organizationId, salesOrderId });
        const linkedInvoice = await manager.getRepository(Invoice).findOne({
          where: { organizationId, sourceType: 'sales_order', sourceId: salesOrderId },
        });
        if (linkedInvoice) {
          const nextSubtotal =
            patch.taxableAmount !== undefined
              ? Number(patch.taxableAmount)
              : Number(linkedInvoice.subtotal);
          const nextTax =
            patch.taxAmount !== undefined
              ? Number(patch.taxAmount)
              : Number(linkedInvoice.taxAmount);
          const nextDiscount =
            patch.discountAmount !== undefined
              ? Number(patch.discountAmount)
              : Number(linkedInvoice.discountAmount);
          const nextGrand = Number(updatedHeader.grandTotal || 0);
          const nextAmountPaid = toMoney(Number(updatedHeader.amountPaid || 0));
          const nextAdvanceApplied = toMoney(Number(updatedHeader.advanceAppliedAmount || 0));
          const nextBalance = Math.max(0, toMoney(nextGrand - nextAmountPaid - nextAdvanceApplied));

          await manager.getRepository(Invoice).update(
            { organizationId, invoiceId: linkedInvoice.invoiceId },
            {
              customerId:
                patch.customerId !== undefined ? patch.customerId : linkedInvoice.customerId,
              customerName: patch.customerName ?? linkedInvoice.customerName,
              customerPhone:
                patch.customerPhone !== undefined
                  ? patch.customerPhone
                  : linkedInvoice.customerPhone,
              subtotal: nextSubtotal,
              taxAmount: nextTax,
              discountAmount: nextDiscount,
              grandTotal: nextGrand,
              amountPaid: nextAmountPaid,
              advanceAppliedAmount: nextAdvanceApplied,
              balanceDue: nextBalance,
              notes: patch.notes !== undefined ? patch.notes : linkedInvoice.notes,
              status:
                nextBalance <= 0
                  ? 'Paid'
                  : nextAmountPaid + nextAdvanceApplied > 0
                    ? 'Partially Paid'
                    : 'Unpaid',
              updatedDate: now,
            },
          );
        }
      }

      if (
        existing.status === COMPLETED_STATUS &&
        existing.customerId &&
        patch.grandTotal !== undefined
      ) {
        const delta = Number(patch.grandTotal) - Number(existing.grandTotal || 0);
        if (Math.abs(delta) > 0.001) {
          const cust = await manager.getRepository(Customer).findOne({
            where: { organizationId, customerId: existing.customerId },
          });
          if (cust) {
            cust.totalSpent = Math.max(0, Number(cust.totalSpent || 0) + delta);
            await manager.save(cust);
          }
        }
      }

      return true;
    });
  }

  /**
   * Draft -> Completed: stamps completed_date, deducts product / spare part
   * quantities from stock and updates the customer roll-ups in one
   * transaction. The status update is guarded on status = Draft so two
   * concurrent calls can never deduct stock twice; returns false when the
   * sales order was not in Draft. Throws ApiError (rolled back) when a line
   * has insufficient stock.
   */
  async complete(
    organizationId: string,
    userId: string,
    now: number,
    salesOrderId: string,
  ): Promise<boolean> {
    return dbConfig.transaction(async (manager) => {
      const result = await manager.getRepository(SalesOrder).update(
        { organizationId, salesOrderId, status: DRAFT_STATUS, isDeleted: false },
        { status: COMPLETED_STATUS, completedDate: now, updatedBy: userId },
      );
      if (!result.affected) {
        return false;
      }

      const header = await manager
        .getRepository(SalesOrder)
        .findOneByOrFail({ organizationId, salesOrderId });
      const items = await manager.getRepository(SalesOrderItem).find({
        where: { organizationId, salesOrderId },
      });
      await this.applyCompletion(manager, organizationId, header, items, now, userId);
      return true;
    });
  }

  /** Soft delete; guarded on Draft so stock never needs reversing. */
  async softDelete(organizationId: string, userId: string, salesOrderId: string): Promise<boolean> {
    const result = await dbConfig
      .getRepository(SalesOrder)
      .update(
        { organizationId, salesOrderId, status: DRAFT_STATUS, isDeleted: false },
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
    salesOrderId: string,
    payment: SalesOrderPaymentInput,
  ): Promise<boolean> {
    return dbConfig.transaction(async (manager) => {
      const header = await manager
        .getRepository(SalesOrder)
        .createQueryBuilder('so')
        .setLock('pessimistic_write')
        .where('so.organizationId = :organizationId', { organizationId })
        .andWhere('so.salesOrderId = :salesOrderId', { salesOrderId })
        .getOneOrFail();

      const paid = await this.sumPayments(manager, organizationId, salesOrderId);
      if (toMoney(paid + payment.amount) > header.grandTotal) {
        return false;
      }

      await manager.getRepository(SalesOrderPayment).insert({
        organizationId,
        salesOrderId,
        ...this.toPaymentRow(payment),
        createdDate: now,
        updatedDate: now,
        createdBy: userId,
        updatedBy: userId,
      });

      await this.recalculatePaymentTotals(manager, organizationId, salesOrderId);
      return true;
    });
  }

  /** Removes a payment and recomputes the header roll-ups. */
  async deletePayment(
    organizationId: string,
    userId: string,
    salesOrderId: string,
    salesOrderPaymentId: string,
  ): Promise<void> {
    await dbConfig.transaction(async (manager) => {
      await manager
        .getRepository(SalesOrderPayment)
        .delete({ organizationId, salesOrderId, salesOrderPaymentId });
      await this.recalculatePaymentTotals(manager, organizationId, salesOrderId);
      await manager
        .getRepository(SalesOrder)
        .update({ organizationId, salesOrderId }, { updatedBy: userId });
    });
  }

  // ------------------------------------------------------------------ helpers

  private async insertItems(
    manager: EntityManager,
    organizationId: string,
    salesOrderId: string,
    now: number,
    items: SalesOrderItemInput[],
    isB2B = false,
  ): Promise<void> {
    const productIds = Array.from(
      new Set(
        items
          .filter((i) => i.itemType === 'product' && Boolean(i.productId))
          .map((i) => i.productId as string),
      ),
    );
    const sparePartIds = Array.from(
      new Set(
        items
          .filter((i) => i.itemType === 'spare_part' && Boolean(i.sparePartId))
          .map((i) => i.sparePartId as string),
      ),
    );

    const [prodRows, spareRows] = await Promise.all([
      productIds.length > 0
        ? manager.getRepository(Product).find({
            where: { organizationId, productId: In(productIds) },
            select: { productId: true, categoryId: true },
          })
        : Promise.resolve([] as Product[]),
      sparePartIds.length > 0
        ? manager.getRepository(SparePart).find({
            where: { organizationId, sparePartId: In(sparePartIds) },
            select: { sparePartId: true, categoryId: true },
          })
        : Promise.resolve([] as SparePart[]),
    ]);

    const prodCatMap = new Map(prodRows.map((p) => [p.productId, p.categoryId ?? null]));
    const spareCatMap = new Map(spareRows.map((s) => [s.sparePartId, s.categoryId ?? null]));

    await manager.getRepository(SalesOrderItem).insert(
      items.map((item, index) => ({
        organizationId,
        salesOrderId,
        lineNo: index + 1,
        ...this.toItemRow(item, isB2B),
        productCategoryId:
          item.itemType === 'product' && item.productId
            ? (prodCatMap.get(item.productId) ?? null)
            : item.itemType === 'spare_part' && item.sparePartId
              ? (spareCatMap.get(item.sparePartId) ?? null)
              : null,
        createdDate: now,
        updatedDate: now,
      })),
    );
  }

  /** Maps a validated item input onto sales_order_items columns. */
  private toItemRow(item: SalesOrderItemInput, isB2B = false) {
    return {
      itemType: item.itemType,
      productId: item.itemType === 'product' ? (item.productId ?? null) : null,
      sparePartId: item.itemType === 'spare_part' ? (item.sparePartId ?? null) : null,
      serviceTypeId: item.itemType === 'service' ? (item.serviceTypeId ?? null) : null,
      itemName: item.itemName,
      sku: item.sku ?? null,
      hsn: item.hsn ?? null,
      taxId: item.taxId ?? null,
      addToCustomerProfile:
        item.itemType === 'product'
          ? (item.addToCustomerProfile ?? !isB2B)
          : false,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      unitMrp: item.unitMrp,
      discountAmount: item.discountAmount,
      gstRate: item.gstRate,
      taxableAmount: item.taxableAmount,
      taxAmount: item.taxAmount,
      lineTotal: item.lineTotal,
    };
  }

  private toPaymentRow(payment: SalesOrderPaymentInput) {
    return {
      paymentModeId: payment.paymentModeId,
      amount: payment.amount,
      paymentDate: payment.paymentDate,
      referenceNo: payment.referenceNo ?? null,
      notes: payment.notes ?? null,
    };
  }

  /** Stock deduction + customer roll-ups, run whenever a sale is completed. */
  private async applyCompletion(
    manager: EntityManager,
    organizationId: string,
    header: Pick<
      SalesOrder,
      'salesOrderId' | 'customerId' | 'customerName' | 'customerPhone' | 'grandTotal' | 'code' | 'orderDate'
    >,
    items: Array<
      StockLine & {
        salesOrderItemId?: string | null;
        itemName?: string;
        batchAllocationMode?: 'FEFO' | 'MANUAL';
        batchAllocations?: Array<{ batchId: string; quantity: number }>;
      }
    >,
    now: number,
    userId?: string | null,
  ): Promise<void> {
    const invSettings = await Container.get(InventorySettingsService).getSettings(
      organizationId,
      manager,
    );
    if (invSettings.trackingMode === 'batch') {
      await this.deductBatchesForOrder(
        manager,
        organizationId,
        header.salesOrderId,
        items,
        invSettings.blockExpiredSales,
        now,
      );
    }

    const { productQty, sparePartQty } = aggregateStockLines(items);
    await this.deductStock(
      manager,
      organizationId,
      Product,
      'productId',
      productQty,
      header.salesOrderId,
      header.code,
      now,
      userId,
    );
    await this.deductStock(
      manager,
      organizationId,
      SparePart,
      'sparePartId',
      sparePartQty,
      header.salesOrderId,
      header.code,
      now,
      userId,
    );

    let resolvedCustomer: Customer | null = null;
    if (header.customerId) {
      const where = { organizationId, customerId: header.customerId };
      const cust = await manager.getRepository(Customer).findOne({ where });
      if (cust) {
        resolvedCustomer = cust;
        if (header.grandTotal > 0) {
          cust.totalSpent = Number(cust.totalSpent || 0) + Number(header.grandTotal || 0);
        }
        // Only increment productsCount and auto-create products for B2C customers, not B2B bulk buyers!
        if (cust.customerSegment !== 'B2B') {
          const productsSold = [...productQty.values()].reduce((sum, qty) => sum + qty, 0);
          if (productsSold > 0) {
            cust.productsCount = Number(cust.productsCount || 0) + productsSold;
          }
          await this.autoCreatePendingCustomerProducts(manager, organizationId, header, now, userId);
        }
        await manager.save(cust);
      }
    }

    // Always track sold spare parts (for Onboarded, Service Guest, and Walk-in buyers)
    await this.autoCreateTrackedSpareParts(
      manager,
      organizationId,
      header,
      resolvedCustomer,
      now,
      userId,
    );
  }

  /**
   * Reconciles CustomerProduct and CustomerSparePart rows when a Completed
   * sales order's line items are edited (items removed, added, or qty changed).
   */
  private async reconcileCustomerAssetsOnUpdate(
    manager: EntityManager,
    organizationId: string,
    header: SalesOrder,
    now: number,
    userId: string,
  ): Promise<void> {
    const savedItems = await manager.getRepository(SalesOrderItem).find({
      where: { organizationId, salesOrderId: header.salesOrderId },
      order: { lineNo: 'ASC' },
    });

    const productLineByItemId = new Map(
      savedItems.filter((i) => i.itemType === 'product').map((i) => [i.salesOrderItemId, i]),
    );
    const spareLineByItemId = new Map(
      savedItems.filter((i) => i.itemType === 'spare_part').map((i) => [i.salesOrderItemId, i]),
    );

    const cpRepo = manager.getRepository(CustomerProduct);
    const cspRepo = manager.getRepository(CustomerSparePart);

    // 1. Reconcile CustomerProduct & child compatible CustomerSparePart rows
    const existingProducts = await cpRepo.find({
      where: { organizationId, salesOrderId: header.salesOrderId, isDeleted: false },
    });
    const cpIdsToDelete: string[] = [];
    for (const cp of existingProducts) {
      const matchedLine = cp.salesOrderItemId ? productLineByItemId.get(cp.salesOrderItemId) : undefined;
      if (
        !matchedLine ||
        matchedLine.addToCustomerProfile === false ||
        (cp.unitIndex ?? 1) > Math.max(1, Number(matchedLine.quantity || 1))
      ) {
        cpIdsToDelete.push(cp.customerProductId);
      } else {
        const nextPrice = Number(matchedLine.unitPrice || 0);
        if (Math.abs(Number(cp.price || 0) - nextPrice) > 0.001) {
          await cpRepo.update(
            { organizationId, customerProductId: cp.customerProductId },
            { price: nextPrice, updatedDate: now, updatedBy: userId },
          );
        }
      }
    }
    if (cpIdsToDelete.length > 0) {
      const [srvCountRows, amcCountRows] = await Promise.all([
        manager.query(
          `SELECT COUNT(*)::int AS cnt FROM customer_service_requests
           WHERE organization_id = $1 AND customer_product_id = ANY($2::uuid[]) AND is_deleted = FALSE`,
          [organizationId, cpIdsToDelete],
        ) as Promise<Array<{ cnt: number }>>,
        manager.query(
          `SELECT COUNT(*)::int AS cnt FROM customer_amc_contracts
           WHERE organization_id = $1 AND customer_product_id = ANY($2::uuid[]) AND is_deleted = FALSE AND status IN ('Active', 'Expiring', 'Scheduled')`,
          [organizationId, cpIdsToDelete],
        ) as Promise<Array<{ cnt: number }>>,
      ]);
      if (Number(srvCountRows[0]?.cnt || 0) > 0 || Number(amcCountRows[0]?.cnt || 0) > 0) {
        throw new ApiError(
          'SalesOrders.update',
          'Cannot remove or uncheck a product line that already has linked service calls or an active AMC contract.',
          409,
        );
      }
      await cpRepo.update(
        { organizationId, customerProductId: In(cpIdsToDelete) },
        { isDeleted: true, updatedDate: now, updatedBy: userId },
      );
      await cspRepo.update(
        { organizationId, customerProductId: In(cpIdsToDelete), isDeleted: false },
        { isDeleted: true, updatedDate: now, updatedBy: userId },
      );
    }

    // 2. Reconcile direct CustomerSparePart rows (sold directly on billing, excluding PRODUCT_MAPPED)
    const existingSpares = await cspRepo.find({
      where: { organizationId, salesOrderId: header.salesOrderId, isDeleted: false },
    });
    const cspIdsToDelete: string[] = [];
    for (const csp of existingSpares) {
      if (!csp.salesOrderItemId || csp.mappingType === 'PRODUCT_MAPPED') continue;
      const matchedLine = spareLineByItemId.get(csp.salesOrderItemId);
      if (!matchedLine) {
        cspIdsToDelete.push(csp.customerSparePartId);
      } else {
        const nextQty = Math.max(1, Number(matchedLine.quantity || 1));
        const nextUnit = Number(matchedLine.unitPrice || 0);
        const nextTotal = Number(matchedLine.taxableAmount || nextUnit * nextQty);
        if (
          Number(csp.quantity || 0) !== nextQty ||
          Math.abs(Number(csp.unitPrice || 0) - nextUnit) > 0.001 ||
          Math.abs(Number(csp.totalPrice || 0) - nextTotal) > 0.001
        ) {
          await cspRepo.update(
            { organizationId, customerSparePartId: csp.customerSparePartId },
            {
              quantity: nextQty,
              unitPrice: nextUnit,
              totalPrice: nextTotal,
              updatedDate: now,
              updatedBy: userId,
            },
          );
        }
      }
    }
    if (cspIdsToDelete.length > 0) {
      await cspRepo.update(
        { organizationId, customerSparePartId: In(cspIdsToDelete) },
        { isDeleted: true, updatedDate: now, updatedBy: userId },
      );
    }

    // 3. Insert any newly added products / compatible spares / direct spare parts
    const customer = header.customerId
      ? await manager.getRepository(Customer).findOne({
          where: { organizationId, customerId: header.customerId },
        })
      : null;

    await this.autoCreateTrackedSpareParts(manager, organizationId, header, customer, now, userId);
    if (header.customerId) {
      await this.autoCreatePendingCustomerProducts(manager, organizationId, header, now, userId);
    }
  }

  /**
   * Idempotently records CustomerSparePart rows for every spare_part line item on a
   * Completed sales order (covering Onboarded, Service Guest, and Walk-in buyers).
   */
  private async autoCreateTrackedSpareParts(
    manager: EntityManager,
    organizationId: string,
    header: Pick<
      SalesOrder,
      'salesOrderId' | 'customerId' | 'customerName' | 'customerPhone' | 'code' | 'orderDate'
    >,
    customer: Customer | null,
    now: number,
    userId?: string | null,
  ): Promise<void> {
    const savedItems = await manager.getRepository(SalesOrderItem).find({
      where: { organizationId, salesOrderId: header.salesOrderId, itemType: 'spare_part' },
      order: { lineNo: 'ASC' },
    });

    if (savedItems.length === 0) return;

    const cspRepo = manager.getRepository(CustomerSparePart);
    const existingRows = await cspRepo.find({
      where: { organizationId, salesOrderId: header.salesOrderId, isDeleted: false },
      select: ['salesOrderItemId'],
    });
    const existingItemIds = new Set(
      existingRows.map((r) => r.salesOrderItemId).filter((id): id is string => Boolean(id))
    );

    const spareIds = Array.from(
      new Set(savedItems.map((i) => i.sparePartId).filter((id): id is string => Boolean(id)))
    );
    const masterSpares =
      spareIds.length > 0
        ? await manager.getRepository(SparePart).find({ where: { organizationId, sparePartId: In(spareIds) } })
        : [];
    const spareMap = new Map(masterSpares.map((s) => [s.sparePartId, s]));

    const saleDateStr = this.parseToIsoDateStr(header.orderDate);
    const customerType: 'Onboarded' | 'Service Guest' | 'Walk-in' = !header.customerId
      ? 'Walk-in'
      : customer?.isGuest
        ? 'Service Guest'
        : 'Onboarded';

    const toInsert: CustomerSparePart[] = [];
    for (const line of savedItems) {
      if (existingItemIds.has(line.salesOrderItemId)) continue;

      const master = line.sparePartId ? spareMap.get(line.sparePartId) : undefined;
      const renewalMonths =
        master?.renewalType === 'None'
          ? null
          : master?.renewalMonths && master.renewalMonths > 0
            ? master.renewalMonths
            : null;

      let replacementDueDate: string | null = null;
      if (renewalMonths && renewalMonths > 0) {
        const d = new Date(saleDateStr);
        if (!isNaN(d.getTime())) {
          d.setMonth(d.getMonth() + renewalMonths);
          replacementDueDate = !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
        }
      }

      const qty = Math.max(1, Number(line.quantity || 1));
      const unitPrice = Number(line.unitPrice || 0);
      const totalPrice = Number(line.taxableAmount || unitPrice * qty);

      toInsert.push(
        cspRepo.create({
          organizationId,
          customerId: header.customerId || null,
          customerName: customer?.name || header.customerName || 'Walk-in Customer',
          customerPhone: customer?.phone || header.customerPhone || null,
          customerAddress: customer?.address || customer?.addressArea || null,
          customerType,
          sourceType: 'sales_billing',
          sparePartId: line.sparePartId || null,
          salesOrderId: header.salesOrderId,
          salesOrderItemId: line.salesOrderItemId,
          invoiceNumber: header.code || null,
          partName: line.itemName || master?.name || 'Spare Part',
          partCode: master?.code || line.sku || null,
          sku: line.sku || master?.sku || null,
          partCategory: 'Spare Part',
          quantity: qty,
          unitPrice,
          totalPrice,
          warrantyMonths: renewalMonths,
          mappingType: 'DIRECT_SALE',
          parentProductName: null,
          saleDate: saleDateStr,
          replacementDueDate,
          status: 'Installed',
          notes: `Sold via Invoice ${header.code || header.salesOrderId}`,
          isDeleted: false,
          createdDate: now,
          updatedDate: now,
          createdBy: userId ?? null,
          updatedBy: userId ?? null,
        })
      );
    }

    if (toInsert.length > 0) {
      await cspRepo.save(toInsert);
    }
  }

  private parseToIsoDateStr(val?: number | string | Date | null): string {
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

  /**
   * Idempotently generates individual CustomerProduct records (Pending Setup)
   * and maps compatible CustomerSparePart records (NULL pricing) for B2C customer billing.
   * Splits multi-quantity lines into distinct unit records for individual serial number
   * and warranty tracking.
   */
  private async autoCreatePendingCustomerProducts(
    manager: EntityManager,
    organizationId: string,
    header: Pick<SalesOrder, 'salesOrderId' | 'customerId' | 'code' | 'orderDate'>,
    now: number,
    userId?: string | null,
  ): Promise<void> {
    if (!header.customerId) return;

    // B2B / B2C: Controlled per line item by sales_order_items.add_to_customer_profile.
    // B2B defaults to false in billing UI so existing invoice-only behavior is preserved unless checked.
    const cpRepo = manager.getRepository(CustomerProduct);

    // 1. Idempotency guard: skip (salesOrderItemId, unitIndex) pairs already created
    const existingRows = await cpRepo.find({
      where: { organizationId, salesOrderId: header.salesOrderId, isDeleted: false },
      select: ['salesOrderItemId', 'unitIndex'],
    });
    const existingKeySet = new Set(
      existingRows
        .filter((r) => Boolean(r.salesOrderItemId))
        .map((r) => `${r.salesOrderItemId}:${r.unitIndex ?? 1}`),
    );

    // 2. Fetch saved items to guarantee salesOrderItemId and line details are present
    const savedItems = await manager.getRepository(SalesOrderItem).find({
      where: { organizationId, salesOrderId: header.salesOrderId },
      order: { lineNo: 'ASC' },
    });

    const productLines = savedItems.filter(
      (item) =>
        item.itemType === 'product' &&
        Boolean(item.productId || item.itemName) &&
        item.addToCustomerProfile !== false,
    );

    if (productLines.length === 0) return;

    const purchaseDateStr = this.parseToIsoDateStr(header.orderDate);

    // Fetch master products and configured warranties upfront
    const productIds = Array.from(
      new Set(
        productLines
          .map((l) => l.productId)
          .filter((id): id is string => Boolean(id))
      )
    );

    const masterProducts = productIds.length > 0
      ? await manager.getRepository(Product).find({ where: { organizationId, productId: In(productIds) } })
      : [];
    const productMap = new Map(masterProducts.map((p) => [p.productId, p]));

    const warrantyIds = Array.from(
      new Set(
        masterProducts
          .map((p) => p.warrantyId)
          .filter((id): id is string => Boolean(id))
      )
    );
    const masterWarranties = warrantyIds.length > 0
      ? await manager.getRepository(Warranty).find({ where: { organizationId, warrantyId: In(warrantyIds) } })
      : [];
    const warrantyMap = new Map(masterWarranties.map((w) => [w.warrantyId, w]));

    const brandIds = Array.from(
      new Set(
        masterProducts
          .map((p) => p.brandId)
          .filter((id): id is string => Boolean(id))
      )
    );
    const masterBrands = brandIds.length > 0
      ? await manager.getRepository(Brand).find({ where: { organizationId, brandId: In(brandIds) } })
      : [];
    const brandMap = new Map(masterBrands.map((b) => [b.brandId, b.name]));

    const rowsToInsert: Partial<CustomerProduct>[] = [];

    for (const line of productLines) {
      const qty = Math.max(1, line.quantity || 1);

      const masterProd = line.productId ? productMap.get(line.productId) : null;
      let lineTimeline = 'None';
      let lineWarrantyCode: string | null = null;
      let lineStartDate: string | null = null;
      let lineEndDate: string | null = null;
      const resolvedBrand =
        masterProd?.brandId ? (brandMap.get(masterProd.brandId) ?? null) : null;
      const resolvedModelName = line.itemName || masterProd?.name || null;

      const addMonthsToIso = (isoDate: string, months: number): string | null => {
        if (!months || months <= 0) return null;
        const d = new Date(isoDate);
        if (isNaN(d.getTime())) return null;
        d.setMonth(d.getMonth() + months);
        return !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
      };

      if (masterProd) {
        if (masterProd.warrantyId && warrantyMap.has(masterProd.warrantyId)) {
          const w = warrantyMap.get(masterProd.warrantyId)!;
          lineTimeline = w.name || w.duration || '1 Year';
          lineWarrantyCode = w.code ?? null;
          lineStartDate = purchaseDateStr;
          const wMonths =
            (masterProd.warrantyMonths && masterProd.warrantyMonths > 0
              ? masterProd.warrantyMonths
              : parseDurationMonths(w.duration || w.name)) || 12;
          lineEndDate = addMonthsToIso(purchaseDateStr, wMonths);
        } else if (masterProd.warrantyMonths && masterProd.warrantyMonths > 0) {
          const m = masterProd.warrantyMonths;
          lineTimeline = m % 12 === 0 ? `${m / 12} Year${m > 12 ? 's' : ''}` : `${m} Months`;
          lineStartDate = purchaseDateStr;
          lineEndDate = addMonthsToIso(purchaseDateStr, m);
        }
      }

      const instReq = masterProd ? masterProd.installationRequired !== false : true;
      const svcReq = masterProd ? masterProd.serviceRequired !== false : true;
      const isOwnershipOnly = !instReq && !svcReq;
      const lineInstStatus = instReq ? 'Pending' : 'Not Required';
      const lineRegStatus = isOwnershipOnly ? 'Completed' : 'Pending';
      const lineStatus = isOwnershipOnly
        ? 'Active'
        : instReq
          ? 'Pending Setup'
          : 'Pending Registration';

      // Support multi-quantity: create separate records for each physical unit for individual serial numbers
      for (let u = 1; u <= qty; u++) {
        if (line.salesOrderItemId && existingKeySet.has(`${line.salesOrderItemId}:${u}`)) {
          continue;
        }
        rowsToInsert.push({
          organizationId,
          customerId: header.customerId,
          productType: 'catalog',
          productId: line.productId ?? null,
          productName: line.itemName || 'Purchased Equipment',
          brand: resolvedBrand,
          modelName: resolvedModelName,
          sku: line.sku ?? null,
          quantity: 1, // 1 unit per physical tracking record
          price: line.unitPrice || 0,
          invoiceNumber: header.code,
          salesOrderId: header.salesOrderId,
          salesOrderItemId: line.salesOrderItemId ?? null,
          unitIndex: u,
          serialNumber: null, // Awaits customer product setup
          purchaseDate: purchaseDateStr,
          installationRequired: instReq,
          serviceRequired: svcReq,
          installationStatus: lineInstStatus,
          registrationStatus: lineRegStatus,
          status: lineStatus,
          warrantyCode: lineWarrantyCode,
          warrantyTimeline: lineTimeline,
          warrantyStartDate: lineStartDate,
          warrantyEndDate: lineEndDate,
          isDeleted: false,
          createdBy: userId ?? null,
          updatedBy: userId ?? null,
          createdDate: now,
          updatedDate: now,
        });
      }
    }

    if (rowsToInsert.length > 0) {
      const entities = rowsToInsert.map((r) => cpRepo.create(r));
      const savedCustomerProducts = await cpRepo.save(entities);

      // Automatically generate warranty schedule for each unit with active warranty
      try {
        const warrantyRepo = Container.get(CustomerWarrantyRepository);
        for (const cp of savedCustomerProducts) {
          if (cp.warrantyTimeline && cp.warrantyTimeline !== 'None') {
            await warrantyRepo.generateScheduleForProduct(organizationId, cp, userId);
          }
        }
      } catch (wErr: unknown) {
        console.warn('Could not auto-generate warranty schedule from sales order:', wErr);
      }

      // Automatically map compatible spare parts configured for these products
      const cspRepo = manager.getRepository(CustomerSparePart);
      if (productIds.length > 0) {
        const productMap = new Map(masterProducts.map((p) => [p.productId, p]));

        // Check if any spare part is referenced by UUID to resolve its official name and SKU
        const rawSpareIds: string[] = [];
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

        for (const mp of masterProducts) {
          if (!Array.isArray(mp.spares)) continue;
          for (const spItem of mp.spares) {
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
        }

        const spareMasterMap = new Map<string, SparePart>();
        if (rawSpareIds.length > 0) {
          const distinctSpareIds = Array.from(new Set(rawSpareIds));
          const masterSpares = await manager.getRepository(SparePart).find({
            where: { organizationId, sparePartId: In(distinctSpareIds) },
          });
          masterSpares.forEach((ms) => spareMasterMap.set(ms.sparePartId, ms));
        }

        const spareRowsToInsert: Partial<CustomerSparePart>[] = [];

        for (const cp of savedCustomerProducts) {
          if (!cp.productId) continue;
          // Skip auto-mapping compatible spares for non-install, non-service retail products
          if (!cp.installationRequired && cp.serviceRequired === false) continue;
          const masterProduct = productMap.get(cp.productId);
          if (
            !masterProduct ||
            !Array.isArray(masterProduct.spares) ||
            masterProduct.spares.length === 0
          ) {
            continue;
          }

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

            let replacementDueDate: string | null = null;
            if (warrantyMonths && warrantyMonths > 0) {
              const d = new Date(purchaseDateStr);
              if (!isNaN(d.getTime())) {
                d.setMonth(d.getMonth() + warrantyMonths);
                replacementDueDate = !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
              }
            }

            spareRowsToInsert.push({
              organizationId,
              customerId: header.customerId,
              customerProductId: cp.customerProductId,
              sparePartId: sparePartId ?? null,
              salesOrderId: header.salesOrderId,
              salesOrderItemId: cp.salesOrderItemId ?? null,
              partName,
              partCode,
              sku,
              partCategory: 'Component',
              quantity: qty,
              unitPrice: null, // Strictly NULL: bundled equipment component, not separately sold
              totalPrice: null, // Strictly NULL: not calculated or displayed as separate sales revenue
              warrantyMonths,
              mappingType: 'PRODUCT_MAPPED',
              parentProductName: cp.productName,
              saleDate: purchaseDateStr,
              replacementDueDate,
              status: 'Included with Product',
              invoiceNumber: header.code,
              isDeleted: false,
              createdBy: userId ?? null,
              updatedBy: userId ?? null,
              createdDate: now,
              updatedDate: now,
            });
          }
        }

        if (spareRowsToInsert.length > 0) {
          const spareEntities = spareRowsToInsert.map((s) => cspRepo.create(s));
          await cspRepo.save(spareEntities);
        }
      }
    }
  }

  /**
   * Deducts batch stock atomically when Batch-wise Inventory is enabled.
   * Supports FEFO auto-allocation (splitting across multiple batches if needed)
   * and explicit MANUAL batch selection. Blocks expired batches when enabled.
   */
  private async deductBatchesForOrder(
    manager: EntityManager,
    organizationId: string,
    salesOrderId: string,
    items: Array<
      StockLine & {
        salesOrderItemId?: string | null;
        itemName?: string;
        batchAllocationMode?: 'FEFO' | 'MANUAL';
        batchAllocations?: Array<{ batchId: string; quantity: number }>;
      }
    >,
    blockExpiredSales: boolean,
    now: number,
  ): Promise<void> {
    const scope = 'SalesOrders.batch';
    const today = new Date().toISOString().slice(0, 10);
    const savedItems = await manager.getRepository(SalesOrderItem).find({
      where: { organizationId, salesOrderId },
      order: { lineNo: 'ASC' },
    });
    const batchRepo = manager.getRepository(InventoryBatch);
    const soibRepo = manager.getRepository(SalesOrderItemBatch);

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item.productId && !item.sparePartId) continue;

      const isSpare = Boolean(item.sparePartId);
      const itemId = (isSpare ? item.sparePartId : item.productId)!;
      const savedLine =
        (item.salesOrderItemId
          ? savedItems.find((s) => s.salesOrderItemId === item.salesOrderItemId)
          : undefined) ?? savedItems[i];
      const salesOrderItemId = savedLine?.salesOrderItemId;
      if (!salesOrderItemId) continue;

      const mode = item.batchAllocationMode ?? (item.batchAllocations?.length ? 'MANUAL' : 'FEFO');
      const requiredQty = item.quantity;

      if (mode === 'MANUAL' && item.batchAllocations && item.batchAllocations.length > 0) {
        const allocatedSum = item.batchAllocations.reduce((s, a) => s + a.quantity, 0);
        if (allocatedSum !== requiredQty) {
          throw new ApiError(
            scope,
            `Allocated batch quantities (${allocatedSum}) must equal line quantity (${requiredQty}) for "${item.itemName ?? 'item'}".`,
            400,
          );
        }

        for (const alloc of item.batchAllocations) {
          const locked = await batchRepo
            .createQueryBuilder('b')
            .setLock('pessimistic_write')
            .where('b.batch_id = :batchId AND b.organization_id = :organizationId AND b.is_deleted = FALSE', {
              batchId: alloc.batchId,
              organizationId,
            })
            .getOne();

          if (!locked) {
            throw new ApiError(scope, 'Selected batch not found for this organization.', 404);
          }
          if (isSpare ? locked.sparePartId !== itemId : locked.productId !== itemId) {
            throw new ApiError(scope, 'Selected batch does not belong to this item.', 400);
          }
          const expStr = locked.expiryDate ? String(locked.expiryDate).slice(0, 10) : null;
          if (blockExpiredSales && expStr && expStr < today) {
            throw new ApiError(
              scope,
              `Batch "${locked.batchNumber}" expired on ${expStr} and cannot be sold.`,
              400,
            );
          }
          if (Number(locked.availableQuantity ?? 0) < alloc.quantity) {
            throw new ApiError(
              scope,
              `Insufficient stock in batch "${locked.batchNumber}" (available ${locked.availableQuantity}, required ${alloc.quantity}).`,
              400,
            );
          }

          const nextAvail = Number(locked.availableQuantity ?? 0) - alloc.quantity;
          locked.availableQuantity = nextAvail;
          locked.status = nextAvail === 0 ? 'DEPLETED' : locked.status;
          locked.updatedDate = now;
          await batchRepo.save(locked);

          await soibRepo.insert({
            organizationId,
            salesOrderId,
            salesOrderItemId,
            batchId: locked.batchId,
            batchNumber: locked.batchNumber,
            manufacturingDate: locked.manufacturingDate ? String(locked.manufacturingDate).slice(0, 10) : null,
            expiryDate: expStr,
            quantity: alloc.quantity,
            unitCost: Number(locked.purchasePrice ?? 0),
            createdDate: now,
          });
        }
        continue;
      }

      // FEFO auto-allocation (earliest expiry first, non-expiring NULL last)
      const idCol = isSpare ? 'b.spare_part_id' : 'b.product_id';
      const qb = batchRepo
        .createQueryBuilder('b')
        .setLock('pessimistic_write')
        .where(`b.organization_id = :organizationId AND ${idCol} = :itemId AND b.is_deleted = FALSE AND b.available_quantity > 0 AND b.status = 'ACTIVE'`, {
          organizationId,
          itemId,
        });
      if (blockExpiredSales) {
        qb.andWhere('(b.expiry_date IS NULL OR b.expiry_date >= CURRENT_DATE)');
      }
      const candidates = await qb
        .orderBy('b.expiry_date', 'ASC', 'NULLS LAST')
        .addOrderBy('b.created_date', 'ASC')
        .getMany();

      let remaining = requiredQty;
      for (const batch of candidates) {
        if (remaining <= 0) break;
        const avail = Number(batch.availableQuantity ?? 0);
        if (avail <= 0) continue;
        const take = Math.min(avail, remaining);
        remaining -= take;

        batch.availableQuantity = avail - take;
        batch.status = batch.availableQuantity === 0 ? 'DEPLETED' : batch.status;
        batch.updatedDate = now;
        await batchRepo.save(batch);

        await soibRepo.insert({
          organizationId,
          salesOrderId,
          salesOrderItemId,
          batchId: batch.batchId,
          batchNumber: batch.batchNumber,
          manufacturingDate: batch.manufacturingDate ? String(batch.manufacturingDate).slice(0, 10) : null,
          expiryDate: batch.expiryDate ? String(batch.expiryDate).slice(0, 10) : null,
          quantity: take,
          unitCost: Number(batch.purchasePrice ?? 0),
          createdDate: now,
        });
      }

      if (remaining > 0) {
        throw new ApiError(
          scope,
          `Insufficient non-expired batch stock for "${item.itemName ?? 'item'}" (short by ${remaining} unit(s)).`,
          400,
        );
      }
    }
  }

  /**
   * Subtracts quantities from products.stock / spare_parts.stock. Each update
   * is conditional (negative_stock_allowed OR stock >= quantity), so the check
   * and the write are one atomic statement and concurrent sales cannot
   * oversell. Throws ApiError when a row has insufficient stock.
   * Logs immutable audit movements in inventory_transactions.
   */
  private async deductStock(
    manager: EntityManager,
    organizationId: string,
    entity: typeof Product | typeof SparePart,
    pk: 'productId' | 'sparePartId',
    quantities: Map<string, number>,
    referenceId: string,
    referenceCode?: string | null,
    now?: number,
    userId?: string | null,
  ): Promise<void> {
    const repository = manager.getRepository<Product | SparePart>(entity);
    const txRepo = manager.getRepository(InventoryTransaction);
    const pkColumn = pk === 'productId' ? 'product_id' : 'spare_part_id';
    const txDate = now || Math.floor(Date.now() / 1000);

    for (const [id, quantity] of quantities) {
      const currentItem = await repository.findOne({
        where: { organizationId, [pk]: id },
      });

      if (!currentItem) {
        throw new ApiError('SalesOrders.stock', 'One or more stock items not found for this organization');
      }

      const prevBalance = currentItem.stock;
      if (!currentItem.negativeStockAllowed && prevBalance < quantity) {
        throw new ApiError(
          'SalesOrders.stock',
          `Insufficient stock for "${currentItem.name}" (available ${prevBalance}, required ${quantity})`,
        );
      }

      const result = await repository
        .createQueryBuilder()
        .update()
        .set({ stock: () => 'stock - :quantity' })
        .where(`organization_id = :organizationId AND ${pkColumn} = :id`)
        .andWhere('(negative_stock_allowed = TRUE OR stock >= :quantity)')
        .setParameters({ organizationId, id, quantity })
        .execute();

      if (!result.affected) {
        throw new ApiError(
          'SalesOrders.stock',
          `Insufficient stock for "${currentItem.name}" (available ${prevBalance}, required ${quantity})`,
        );
      }

      const newBalance = prevBalance - quantity;

      // Log immutable stock movement transaction
      await txRepo.insert({
        organizationId,
        productId: pk === 'productId' ? id : null,
        sparePartId: pk === 'sparePartId' ? id : null,
        referenceId,
        referenceType: 'SALES_ORDER',
        transactionType: 'OUT',
        quantityIn: 0,
        quantityOut: quantity,
        previousBalance: prevBalance,
        newBalance: newBalance,
        remarks: `Sales Order ${referenceCode || referenceId}`,
        createdBy: userId || null,
        transactionDate: txDate,
      });
    }
  }

  private async sumPayments(
    manager: EntityManager,
    organizationId: string,
    salesOrderId: string,
  ): Promise<number> {
    const row = (await manager
      .getRepository(SalesOrderPayment)
      .createQueryBuilder('sop')
      .select('COALESCE(SUM(sop.amount), 0)', 'paid')
      .where('sop.organizationId = :organizationId', { organizationId })
      .andWhere('sop.salesOrderId = :salesOrderId', { salesOrderId })
      .getRawOne()) as Record<string, string | number | null>;
    return Number(row?.paid ?? 0);
  }

  /** Re-derives amount_paid / balance_due from the payment rows. */
  private async recalculatePaymentTotals(
    manager: EntityManager,
    organizationId: string,
    salesOrderId: string,
  ): Promise<void> {
    const header = await manager
      .getRepository(SalesOrder)
      .findOneByOrFail({ organizationId, salesOrderId });
    const sumPaid = toMoney(await this.sumPayments(manager, organizationId, salesOrderId));
    const invRows = (await manager.query(
      `SELECT amount_paid AS "amountPaid"
       FROM invoices
       WHERE organization_id = $1
         AND source_type = 'sales_order'
         AND source_id = $2
         AND is_deleted = FALSE
       LIMIT 1`,
      [organizationId, salesOrderId],
    )) as Array<{ amountPaid?: string | number | null }>;
    const invPaid = invRows[0] ? toMoney(Number(invRows[0].amountPaid ?? 0)) : 0;
    const amountPaid = Math.max(sumPaid, invPaid);
    const advanceApplied = toMoney(Number(header.advanceAppliedAmount ?? 0));

    await manager.getRepository(SalesOrder).update(
      { organizationId, salesOrderId },
      { amountPaid, balanceDue: Math.max(0, toMoney(header.grandTotal - amountPaid - advanceApplied)) },
    );
  }

  /**
   * Reserves the next org-scoped sales order code inside the caller's
   * transaction (row lock on organization_code_sequences).
   */
  private async allocateNextSalesOrderCode(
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
        masterTable: SALES_ORDER_TABLE,
        codePrefix: SALES_ORDER_CODE_PREFIX,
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
      .andWhere('s.masterTable = :masterTable', { masterTable: SALES_ORDER_TABLE })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.codePrefix = SALES_ORDER_CODE_PREFIX;
    seq.updatedDate = now;
    await manager.save(seq);

    return `${SALES_ORDER_CODE_PREFIX}${String(nextNumber).padStart(5, '0')}`;
  }

  /**
   * Reserves the next org-scoped sales return code (SRTN00001) inside the caller's
   * transaction (row lock on organization_code_sequences).
   */
  private async allocateNextReturnCode(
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
        masterTable: SALES_RETURN_TABLE,
        codePrefix: SALES_RETURN_CODE_PREFIX,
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
      .andWhere('s.masterTable = :masterTable', { masterTable: SALES_RETURN_TABLE })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.codePrefix = SALES_RETURN_CODE_PREFIX;
    seq.updatedDate = now;
    await manager.save(seq);

    return `${SALES_RETURN_CODE_PREFIX}${String(nextNumber).padStart(5, '0')}`;
  }

  /**
   * Fetches all sales returns for a sales order with their line items.
   */
  async findReturns(salesOrderId: string): Promise<SalesReturnDto[]> {
    const returns = await dbConfig.getRepository(SalesReturn).find({
      where: { salesOrderId, isDeleted: false },
      order: { returnDate: 'DESC', createdDate: 'DESC' },
    });

    if (returns.length === 0) return [];

    const returnIds = returns.map((r) => r.salesReturnId);
    const returnItems = await dbConfig.getRepository(SalesReturnItem).find({
      where: { salesReturnId: In(returnIds) },
      order: { createdDate: 'ASC' },
    });

    const itemsByReturnId = new Map<string, SalesReturnItem[]>();
    for (const item of returnItems) {
      const arr = itemsByReturnId.get(item.salesReturnId) ?? [];
      arr.push(item);
      itemsByReturnId.set(item.salesReturnId, arr);
    }

    return returns.map((r) => ({
      id: r.salesReturnId,
      code: r.code,
      salesOrderId: r.salesOrderId,
      salesOrderCode: r.salesOrderCode,
      customerId: r.customerId,
      customerName: r.customerName,
      customerPhone: r.customerPhone,
      returnDate: r.returnDate,
      resolution: r.resolution,
      paymentModeId: r.paymentModeId,
      refundReference: r.refundReference,
      totalTaxableAmount: r.totalTaxableAmount,
      totalTaxAmount: r.totalTaxAmount,
      totalReturnAmount: r.totalReturnAmount,
      status: r.status,
      notes: r.notes,
      createdDate: r.createdDate,
      items: (itemsByReturnId.get(r.salesReturnId) ?? []).map((i) => ({
        id: i.salesReturnItemId,
        salesReturnId: i.salesReturnId,
        salesOrderItemId: i.salesOrderItemId,
        itemType: i.itemType,
        productId: i.productId,
        sparePartId: i.sparePartId,
        serviceTypeId: i.serviceTypeId,
        itemName: i.itemName,
        sku: i.sku,
        hsn: i.hsn,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        gstRate: i.gstRate,
        taxableAmount: i.taxableAmount,
        taxAmount: i.taxAmount,
        returnTotal: i.returnTotal,
        returnReason: i.returnReason,
        productCondition: i.productCondition,
        serialNumber: i.serialNumber,
        inspectionRemarks: i.inspectionRemarks,
        inventoryRestocked: i.inventoryRestocked,
        createdDate: i.createdDate,
      })),
    }));
  }

  /**
   * Returns a map of sales_order_item_id -> total returned quantity for non-deleted returns.
   */
  async getReturnedQuantitiesByOrderItem(salesOrderId: string): Promise<Map<string, number>> {
    const rows = (await dbConfig
      .getRepository(SalesReturnItem)
      .createQueryBuilder('sri')
      .innerJoin(SalesReturn, 'sr', 'sr.salesReturnId = sri.salesReturnId')
      .select('sri.salesOrderItemId', 'salesOrderItemId')
      .addSelect('COALESCE(SUM(sri.quantity), 0)', 'totalReturned')
      .where('sr.salesOrderId = :salesOrderId', { salesOrderId })
      .andWhere('sr.isDeleted = false')
      .groupBy('sri.salesOrderItemId')
      .getRawMany()) as Array<{ salesOrderItemId: string; totalReturned: string | number }>;

    const map = new Map<string, number>();
    for (const row of rows) {
      map.set(String(row.salesOrderItemId), Number(row.totalReturned));
    }
    return map;
  }

  /**
   * Processes a product return against a Completed sales order in one atomic transaction:
   * 1. Validates order is Completed.
   * 2. Validates return quantities don't exceed remaining eligible quantity.
   * 3. Calculates prorated taxable, tax, and total return amounts.
   * 4. Allocates SRTN00001 sequence number.
   * 5. Saves sales_returns and sales_return_items.
   * 6. Updates inventory for resellable items (Product.stock / SparePart.stock).
   * 7. Updates customer roll-ups (totalSpent / productsCount).
   * 8. Keeps the original sales order locked and Completed.
   */
  async createReturn(
    organizationId: string,
    userId: string,
    now: number,
    salesOrderId: string,
    input: CreateSalesReturnInput,
  ): Promise<SalesReturnDto> {
    return dbConfig.transaction(async (manager) => {
      // 1. Lock and fetch original sales order
      const salesOrder = await manager
        .getRepository(SalesOrder)
        .createQueryBuilder('so')
        .setLock('pessimistic_write')
        .where('so.organizationId = :organizationId', { organizationId })
        .andWhere('so.salesOrderId = :salesOrderId', { salesOrderId })
        .andWhere('so.isDeleted = false')
        .getOne();

      if (!salesOrder) {
        throw new ApiError('SalesOrderReturn.create', 'Sales order not found for this organization');
      }

      if (salesOrder.status !== COMPLETED_STATUS) {
        throw new ApiError(
          'SalesOrderReturn.create',
          'Product returns can only be processed for Completed sales invoices. Draft invoices must be completed or edited instead.',
        );
      }

      // 2. Fetch original lines
      const originalLines = await manager.getRepository(SalesOrderItem).find({
        where: { organizationId, salesOrderId },
      });
      const originalLinesMap = new Map<string, SalesOrderItem>(
        originalLines.map((line) => [line.salesOrderItemId, line]),
      );

      // 3. Fetch already returned quantities
      const existingReturnedMap = await this.getReturnedQuantitiesByOrderItem(salesOrderId);

      // 4. Validate return items and calculate totals
      interface ProcessedReturnItem {
        originalLine: SalesOrderItem;
        quantity: number;
        returnReason: string;
        productCondition: string;
        serialNumber: string | null;
        inspectionRemarks: string | null;
        taxableAmount: number;
        taxAmount: number;
        returnTotal: number;
        isResellable: boolean;
      }

      const processedItems: ProcessedReturnItem[] = [];

      for (const item of input.items) {
        const originalLine = originalLinesMap.get(item.salesOrderItemId);
        if (!originalLine) {
          throw new ApiError(
            'SalesOrderReturn.create',
            `Line item "${item.salesOrderItemId}" does not belong to this sales invoice.`,
          );
        }

        const alreadyReturned = existingReturnedMap.get(item.salesOrderItemId) ?? 0;
        const availableQty = originalLine.quantity - alreadyReturned;

        if (item.quantity <= 0) {
          throw new ApiError('SalesOrderReturn.create', `Return quantity for "${originalLine.itemName}" must be at least 1.`);
        }

        if (item.quantity > availableQty) {
          throw new ApiError(
            'SalesOrderReturn.create',
            `Cannot return ${item.quantity} units of "${originalLine.itemName}". Only ${availableQty} units available for return (${alreadyReturned} already returned out of ${originalLine.quantity} purchased).`,
          );
        }

        // Keep running returned count updated in case same line appears multiple times in batch
        existingReturnedMap.set(item.salesOrderItemId, alreadyReturned + item.quantity);

        const ratio = item.quantity / originalLine.quantity;
        const taxableAmount = toMoney(originalLine.taxableAmount * ratio);
        const taxAmount = toMoney(originalLine.taxAmount * ratio);
        const returnTotal = toMoney(originalLine.lineTotal * ratio);

        // Determine if condition is resellable (restockable)
        const cond = item.productCondition.toLowerCase();
        const isResellable =
          cond.includes('brand new') ||
          cond.includes('good') ||
          cond.includes('working') ||
          cond.includes('unopened') ||
          cond.includes('sealed');

        processedItems.push({
          originalLine,
          quantity: item.quantity,
          returnReason: item.returnReason,
          productCondition: item.productCondition,
          serialNumber: item.serialNumber ?? null,
          inspectionRemarks: item.inspectionRemarks ?? null,
          taxableAmount,
          taxAmount,
          returnTotal,
          isResellable,
        });
      }

      const totalTaxableAmount = toMoney(processedItems.reduce((sum, i) => sum + i.taxableAmount, 0));
      const totalTaxAmount = toMoney(processedItems.reduce((sum, i) => sum + i.taxAmount, 0));
      const totalReturnAmount = toMoney(processedItems.reduce((sum, i) => sum + i.returnTotal, 0));

      // 5. Allocate return code
      const code = await this.allocateNextReturnCode(manager, organizationId, now);

      // 6. Insert SalesReturn
      const returnDate = input.returnDate && input.returnDate > 0 ? input.returnDate : now;
      const salesReturn = await manager.getRepository(SalesReturn).save(
        manager.getRepository(SalesReturn).create({
          organizationId,
          code,
          salesOrderId: salesOrder.salesOrderId,
          salesOrderCode: salesOrder.code,
          customerId: salesOrder.customerId,
          customerName: salesOrder.customerName,
          customerPhone: salesOrder.customerPhone,
          returnDate,
          resolution: input.resolution,
          paymentModeId: input.paymentModeId ?? null,
          refundReference: input.refundReference ?? null,
          totalTaxableAmount,
          totalTaxAmount,
          totalReturnAmount,
          status: 'Completed',
          notes: input.notes ?? null,
          isDeleted: false,
          createdDate: now,
          updatedDate: now,
          createdBy: userId,
          updatedBy: userId,
        }),
      );

      // 7. Insert SalesReturnItems & Update Inventory
      const returnItemRows = [];
      for (const item of processedItems) {
        const line = item.originalLine;

        // Inventory update if resellable
        if (item.isResellable) {
          if (line.itemType === 'product' && line.productId) {
            const pRepo = manager.getRepository(Product);
            const p = await pRepo.findOne({ where: { organizationId, productId: line.productId } });
            const prev = p?.stock ?? 0;
            await manager.increment(
              Product,
              { organizationId, productId: line.productId },
              'stock',
              item.quantity,
            );
            await manager.getRepository(InventoryTransaction).insert({
              organizationId,
              productId: line.productId,
              sparePartId: null,
              referenceId: salesReturn.salesReturnId,
              referenceType: 'SALES_RETURN',
              transactionType: 'IN',
              quantityIn: item.quantity,
              quantityOut: 0,
              previousBalance: prev,
              newBalance: prev + item.quantity,
              remarks: `Return Voucher ${salesReturn.code}`,
              createdBy: userId || null,
              transactionDate: now,
            });
          } else if (line.itemType === 'spare_part' && line.sparePartId) {
            const spRepo = manager.getRepository(SparePart);
            const sp = await spRepo.findOne({ where: { organizationId, sparePartId: line.sparePartId } });
            const prev = sp?.stock ?? 0;
            await manager.increment(
              SparePart,
              { organizationId, sparePartId: line.sparePartId },
              'stock',
              item.quantity,
            );
            await manager.getRepository(InventoryTransaction).insert({
              organizationId,
              productId: null,
              sparePartId: line.sparePartId,
              referenceId: salesReturn.salesReturnId,
              referenceType: 'SALES_RETURN',
              transactionType: 'IN',
              quantityIn: item.quantity,
              quantityOut: 0,
              previousBalance: prev,
              newBalance: prev + item.quantity,
              remarks: `Return Voucher ${salesReturn.code}`,
              createdBy: userId || null,
              transactionDate: now,
            });
          }
        }

        const returnItem = manager.getRepository(SalesReturnItem).create({
          organizationId,
          salesReturnId: salesReturn.salesReturnId,
          salesOrderItemId: line.salesOrderItemId,
          itemType: line.itemType,
          productId: line.productId,
          sparePartId: line.sparePartId,
          serviceTypeId: line.serviceTypeId,
          itemName: line.itemName,
          sku: line.sku,
          hsn: line.hsn,
          quantity: item.quantity,
          unitPrice: line.unitPrice,
          gstRate: line.gstRate,
          taxableAmount: item.taxableAmount,
          taxAmount: item.taxAmount,
          returnTotal: item.returnTotal,
          returnReason: item.returnReason,
          productCondition: item.productCondition,
          serialNumber: item.serialNumber,
          inspectionRemarks: item.inspectionRemarks,
          inventoryRestocked: item.isResellable,
          createdDate: now,
          updatedDate: now,
        });

        returnItemRows.push(returnItem);
      }

      const savedItems = await manager.getRepository(SalesReturnItem).save(returnItemRows);

      // 8. Update Customer Roll-ups if customer is linked
      if (salesOrder.customerId) {
        const custWhere = { organizationId, customerId: salesOrder.customerId };
        const cust = await manager.getRepository(Customer).findOneBy(custWhere);

        if (cust) {
          // If resolution is Refund or Store Credit, adjust totalSpent
          if (input.resolution === 'Refund' || input.resolution === 'Store Credit') {
            const newTotalSpent = Math.max(0, toMoney(Number(cust.totalSpent || 0) - totalReturnAmount));
            await manager.update(Customer, custWhere, { totalSpent: newTotalSpent });
          }

          // Adjust products count (B2C only)
          if (cust.customerSegment !== 'B2B') {
            const productsReturned = processedItems
              .filter((i) => i.originalLine.itemType === 'product')
              .reduce((sum, i) => sum + i.quantity, 0);

            if (productsReturned > 0) {
              const newProductsCount = Math.max(0, (cust.productsCount || 0) - productsReturned);
              await manager.update(Customer, custWhere, { productsCount: newProductsCount });
            }
          }
        }
      }

      return {
        id: salesReturn.salesReturnId,
        code: salesReturn.code,
        salesOrderId: salesReturn.salesOrderId,
        salesOrderCode: salesReturn.salesOrderCode,
        customerId: salesReturn.customerId,
        customerName: salesReturn.customerName,
        customerPhone: salesReturn.customerPhone,
        returnDate: salesReturn.returnDate,
        resolution: salesReturn.resolution,
        paymentModeId: salesReturn.paymentModeId,
        refundReference: salesReturn.refundReference,
        totalTaxableAmount: salesReturn.totalTaxableAmount,
        totalTaxAmount: salesReturn.totalTaxAmount,
        totalReturnAmount: salesReturn.totalReturnAmount,
        status: salesReturn.status,
        notes: salesReturn.notes,
        createdDate: salesReturn.createdDate,
        items: savedItems.map((i) => ({
          id: i.salesReturnItemId,
          salesReturnId: i.salesReturnId,
          salesOrderItemId: i.salesOrderItemId,
          itemType: i.itemType,
          productId: i.productId,
          sparePartId: i.sparePartId,
          serviceTypeId: i.serviceTypeId,
          itemName: i.itemName,
          sku: i.sku,
          hsn: i.hsn,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          gstRate: i.gstRate,
          taxableAmount: i.taxableAmount,
          taxAmount: i.taxAmount,
          returnTotal: i.returnTotal,
          returnReason: i.returnReason,
          productCondition: i.productCondition,
          serialNumber: i.serialNumber,
          inspectionRemarks: i.inspectionRemarks,
          inventoryRestocked: i.inventoryRestocked,
          createdDate: i.createdDate,
        })),
      };
    });
  }

}
