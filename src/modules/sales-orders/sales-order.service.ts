import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { PaymentMode } from '../../models/entities/payment-mode';
import { SalesOrder } from '../../models/entities/sales-order';
import { SalesOrderItem } from '../../models/entities/sales-order-item';
import { SalesOrderPayment } from '../../models/entities/sales-order-payment';
import { Customer } from '../../models/entities/customer';
import { unixSeconds } from '../../utils/unix-time';
import { assertWithinEditWindow } from '../../utils/edit-window';
import {
  COMPLETED_STATUS,
  CreateSalesOrderRow,
  SalesOrderRepository,
} from './sales-order.repository';
import {
  CreateSalesOrderInput,
  SalesOrderDetailDto,
  SalesOrderItemDto,
  SalesOrderItemInput,
  SalesOrderItemType,
  SalesOrderListDto,
  SalesOrderListFilter,
  SalesOrderListResult,
  SalesOrderPaymentDto,
  SalesOrderPaymentInput,
  SalesOrderStats,
  SalesOrderStatus,
  UpdateSalesOrderInput,
  CreateSalesReturnInput,
  SalesAnalyticsDto,
  SalesAnalyticsTrendPointDto,
  SalesReturnDto,
} from './sales-orders.schema';

const DEFAULT_ANALYTICS_TZ = process.env.APP_TIMEZONE || 'Asia/Kolkata';

function toIstIsoDate(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: DEFAULT_ANALYTICS_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms));
}

export function computeInvoicedDeltaPct(current: number, previous: number): number {
  if (previous <= 0) {
    return current > 0 ? 100 : 0;
  }
  return Math.round(((current - previous) / previous) * 100);
}

export function resolveAnalyticsWindows(
  fromDate?: number,
  toDate?: number,
  nowSec: number = unixSeconds(),
): {
  effectiveFrom: number;
  effectiveTo: number;
  prevFrom: number;
  prevTo: number;
} {
  if (fromDate !== undefined && toDate !== undefined && fromDate > toDate) {
    throw new ApiError(
      'SalesOrders.analytics',
      'fromDate must be less than or equal to toDate',
    );
  }
  const effectiveTo = toDate && toDate > 0 ? toDate : nowSec;
  const effectiveFrom =
    fromDate !== undefined && fromDate >= 0
      ? Math.min(fromDate, effectiveTo)
      : Math.max(0, effectiveTo - 30 * 86400 + 1);
  const span = Math.max(86400, effectiveTo - effectiveFrom + 1);
  const prevTo = effectiveFrom - 1;
  const prevFrom = prevTo - span + 1;

  return { effectiveFrom, effectiveTo, prevFrom, prevTo };
}

export function buildIstAnalyticsTrend(
  fromSec: number,
  toSec: number,
  rows: Array<{ day: string; invoiced: string | number; collected: string | number; orders: number }>,
): SalesAnalyticsTrendPointDto[] {
  const byDay = new Map<string, SalesAnalyticsTrendPointDto>();
  const rowMap = new Map(
    rows.map((r) => [
      r.day,
      {
        invoiced: Number(r.invoiced || 0),
        collected: Number(r.collected || 0),
        orders: Number(r.orders || 0),
      },
    ]),
  );

  const startIso = toIstIsoDate(fromSec * 1000);
  const endIso = toIstIsoDate(toSec * 1000);
  const cursor = new Date(`${startIso}T00:00:00Z`);
  const endCursor = new Date(`${endIso}T00:00:00Z`);

  let safety = 0;
  while (cursor <= endCursor && safety < 400) {
    safety += 1;
    const iso = cursor.toISOString().slice(0, 10);
    const hit = rowMap.get(iso);
    byDay.set(iso, {
      date: iso,
      invoiced: hit ? hit.invoiced : 0,
      collected: hit ? hit.collected : 0,
      orders: hit ? hit.orders : 0,
    });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return Array.from(byDay.values());
}

@Service()
export class SalesOrderService {
  constructor(private readonly salesOrderRepository: SalesOrderRepository) {}

  /** Paginated, filterable sales order list for the caller's organization. */
  async list(filter: SalesOrderListFilter): Promise<SalesOrderListResult> {
    const { rows, total } = await this.salesOrderRepository.list(filter);
    const itemCountsById = await this.salesOrderRepository.countItemsBySalesOrderIds(
      filter.organizationId,
      rows.map((salesOrder) => salesOrder.salesOrderId),
    );
    const customerIds = Array.from(
      new Set(rows.map((r) => r.customerId).filter((id): id is string => Boolean(id))),
    );
    const segmentByCustomerId = new Map<string, 'B2B' | 'B2C'>();
    if (customerIds.length > 0) {
      const custRows = (await dbConfig.query(
        `SELECT customer_id AS "customerId", customer_segment AS "customerSegment"
         FROM customers
         WHERE organization_id = $1 AND customer_id = ANY($2::uuid[])`,
        [filter.organizationId, customerIds],
      )) as Array<{ customerId: string; customerSegment?: string | null }>;
      for (const c of custRows) {
        segmentByCustomerId.set(
          String(c.customerId),
          String(c.customerSegment || 'B2C').trim().toUpperCase() === 'B2B' ? 'B2B' : 'B2C',
        );
      }
    }

    return {
      totalPages: total === 0 ? 0 : Math.ceil(total / filter.limit),
      totalElements: total,
      pageOffset: filter.page,
      pageSize: filter.limit,
      data: rows.map((salesOrder) => {
        const segment: 'B2B' | 'B2C' = salesOrder.customerSegment
          ? (salesOrder.customerSegment === 'B2B' ? 'B2B' : 'B2C')
          : salesOrder.customerId
            ? (segmentByCustomerId.get(salesOrder.customerId) ??
              (salesOrder.customerGstin?.trim() ? 'B2B' : 'B2C'))
            : (salesOrder.customerGstin?.trim() ? 'B2B' : 'B2C');
        return this.toListDto(
          salesOrder,
          itemCountsById.get(salesOrder.salesOrderId) ?? 0,
          segment,
        );
      }),
    };
  }

  /** Aggregate sales order KPIs: counts per status and money totals. */
  async stats(organizationId: string): Promise<SalesOrderStats> {
    return this.salesOrderRepository.statsRaw(organizationId);
  }

  /** Fetch a single sales order by ID including lines and payments. */
  async getById(salesOrderId: string, organizationId: string): Promise<SalesOrderDetailDto> {
    return this.loadDetail(salesOrderId, organizationId);
  }

  /**
   * Creates a sales order (header + lines + optional payments) after
   * validating every reference. The code (INV00001 style) and line numbers are
   * system-assigned. Creating directly as Completed deducts stock and updates
   * the customer roll-ups immediately.
   */
  async create(
    input: CreateSalesOrderInput,
    organizationId: string,
    userId: string,
  ): Promise<SalesOrderDetailDto> {
    const scope = 'SalesOrders.create';
    const payments = input.payments ?? [];
    const grandTotal = input.grandTotal ?? 0;

    if (input.customerId) {
      await this.requireCustomer(scope, organizationId, input.customerId);
    }
    await this.requireItemRefs(scope, organizationId, input.items);
    await this.requirePaymentModes(scope, organizationId, payments);

    const totalPayments = payments.reduce((sum, payment) => sum + payment.amount, 0);
    const advanceAppliedAmount = Math.max(0, Number(input.advanceAppliedAmount ?? 0));
    if (advanceAppliedAmount > 0 && !input.customerId) {
      throw new ApiError(scope, 'Customer account is required to apply advance payment balance');
    }
    if (Math.round((totalPayments + advanceAppliedAmount) * 100) > Math.round(grandTotal * 100)) {
      throw new ApiError(
        scope,
        'Total payments plus advance applied cannot exceed the sales order grand total',
      );
    }

    const row: CreateSalesOrderRow = {
      customerId: input.customerId ?? null,
      customerName: input.customerName,
      customerPhone: input.customerPhone ?? null,
      customerGstin: input.customerGstin ?? null,
      customerSegment: input.customerSegment ?? (input.customerGstin?.trim() ? 'B2B' : 'B2C'),
      orderDate: input.orderDate,
      grossAmount: input.grossAmount ?? 0,
      discountAmount: input.discountAmount ?? 0,
      taxableAmount: input.taxableAmount ?? 0,
      taxAmount: input.taxAmount ?? 0,
      cgstAmount: input.cgstAmount ?? 0,
      sgstAmount: input.sgstAmount ?? 0,
      igstAmount: input.igstAmount ?? 0,
      otherCharges: input.otherCharges ?? 0,
      roundOff: input.roundOff ?? 0,
      grandTotal,
      advanceAppliedAmount,
      status: input.status ?? 'Draft',
      notes: input.notes ?? null,
      items: input.items,
      payments,
    };

    const salesOrder = await this.salesOrderRepository.create(
      organizationId,
      userId,
      unixSeconds(),
      row,
    );
    return this.loadDetail(salesOrder.salesOrderId, organizationId);
  }

  /**
   * Edits a Draft sales order. Accepts partial header edits; when `items`
   * is present the whole set is replaced. Completed sales orders are read-only.
   */
  async update(
    salesOrderId: string,
    input: UpdateSalesOrderInput,
    organizationId: string,
    userId: string,
  ): Promise<SalesOrderDetailDto> {
    const scope = 'SalesOrders.update';
    const salesOrder = await this.requireSalesOrder(scope, organizationId, salesOrderId);
    if (salesOrder.status === 'Completed') {
      assertWithinEditWindow(
        scope,
        salesOrder.completedDate ?? salesOrder.createdDate,
        'Completed sales invoices',
      );
    }

    const patch: Partial<SalesOrder> = {};
    if (input.customerId !== undefined) patch.customerId = input.customerId;
    if (input.customerName !== undefined) patch.customerName = input.customerName;
    if (input.customerPhone !== undefined) patch.customerPhone = input.customerPhone;
    if (input.customerGstin !== undefined) patch.customerGstin = input.customerGstin;
    if (input.customerSegment !== undefined) patch.customerSegment = input.customerSegment;
    if (input.orderDate !== undefined) patch.orderDate = input.orderDate;
    if (input.grossAmount !== undefined) patch.grossAmount = input.grossAmount;
    if (input.discountAmount !== undefined) patch.discountAmount = input.discountAmount;
    if (input.taxableAmount !== undefined) patch.taxableAmount = input.taxableAmount;
    if (input.taxAmount !== undefined) patch.taxAmount = input.taxAmount;
    if (input.cgstAmount !== undefined) patch.cgstAmount = input.cgstAmount;
    if (input.sgstAmount !== undefined) patch.sgstAmount = input.sgstAmount;
    if (input.igstAmount !== undefined) patch.igstAmount = input.igstAmount;
    if (input.otherCharges !== undefined) patch.otherCharges = input.otherCharges;
    if (input.roundOff !== undefined) patch.roundOff = input.roundOff;
    if (input.notes !== undefined) patch.notes = input.notes;
    if (input.grandTotal !== undefined) {
      patch.grandTotal = input.grandTotal;
    }

    if (input.customerId) {
      await this.requireCustomer(scope, organizationId, input.customerId);
    }

    let items: SalesOrderItemInput[] | null = null;
    if (input.items !== undefined) {
      await this.requireItemRefs(scope, organizationId, input.items);
      items = input.items;
    }

    let payments: SalesOrderPaymentInput[] | null = null;
    if (input.payments !== undefined) {
      await this.requirePaymentModes(scope, organizationId, input.payments);
      payments = input.payments;
    }

    const effectiveGrandTotal = input.grandTotal ?? salesOrder.grandTotal;
    const effectivePaid =
      payments !== null
        ? payments.reduce((sum, payment) => sum + payment.amount, 0)
        : salesOrder.amountPaid;

    if (Math.round(effectivePaid * 100) > Math.round(effectiveGrandTotal * 100)) {
      throw new ApiError(
        scope,
        payments !== null
          ? 'Total payments cannot exceed the sales order grand total'
          : 'Grand total cannot be less than the amount already paid',
      );
    }

    const updated = await this.salesOrderRepository.update(
      organizationId,
      userId,
      unixSeconds(),
      salesOrderId,
      patch,
      items,
      payments,
    );
    if (!updated) {
      throw new ApiError(scope, 'Sales order not found');
    }
    if (salesOrder.status === 'Draft' && input.status === 'Completed') {
      return this.complete(salesOrderId, organizationId, userId);
    }
    return this.loadDetail(salesOrderId, organizationId);
  }

  /** Draft -> Completed: deducts stock and updates the customer roll-ups. */
  async complete(
    salesOrderId: string,
    organizationId: string,
    userId: string,
  ): Promise<SalesOrderDetailDto> {
    const scope = 'SalesOrders.complete';
    const salesOrder = await this.requireSalesOrder(scope, organizationId, salesOrderId);
    this.requireDraft(scope, salesOrder, 'Sales order is already completed');

    const completed = await this.salesOrderRepository.complete(
      organizationId,
      userId,
      unixSeconds(),
      salesOrderId,
    );
    if (!completed) {
      throw new ApiError(scope, 'Sales order is already completed');
    }
    return this.loadDetail(salesOrderId, organizationId);
  }

  /** Soft delete; only Draft sales orders can be deleted. */
  async softDelete(
    salesOrderId: string,
    organizationId: string,
    userId: string,
  ): Promise<{ success: boolean }> {
    const scope = 'SalesOrders.softDelete';
    const salesOrder = await this.requireSalesOrder(scope, organizationId, salesOrderId);
    this.requireDraft(scope, salesOrder, 'Completed sales orders cannot be deleted');

    const deleted = await this.salesOrderRepository.softDelete(
      organizationId,
      userId,
      salesOrderId,
    );
    if (!deleted) {
      throw new ApiError(scope, 'Completed sales orders cannot be deleted');
    }
    return { success: true };
  }

  /** Records a payment received from the customer; rejected when it exceeds the balance. */
  async addPayment(
    salesOrderId: string,
    input: SalesOrderPaymentInput,
    organizationId: string,
    userId: string,
  ): Promise<SalesOrderDetailDto> {
    const scope = 'SalesOrders.addPayment';
    await this.requireSalesOrder(scope, organizationId, salesOrderId);
    await this.requirePaymentModes(scope, organizationId, [input]);

    const added = await this.salesOrderRepository.addPayment(
      organizationId,
      userId,
      unixSeconds(),
      salesOrderId,
      input,
    );
    if (!added) {
      throw new ApiError(scope, 'Payment amount exceeds the outstanding balance');
    }
    return this.loadDetail(salesOrderId, organizationId);
  }

  /** Removes a payment and recomputes amountPaid / balanceDue. */
  async deletePayment(
    salesOrderId: string,
    salesOrderPaymentId: string,
    organizationId: string,
    userId: string,
  ): Promise<SalesOrderDetailDto> {
    const scope = 'SalesOrders.deletePayment';
    await this.requireSalesOrder(scope, organizationId, salesOrderId);

    const payment = await this.salesOrderRepository.findPayment(
      organizationId,
      salesOrderId,
      salesOrderPaymentId,
    );
    if (!payment) {
      throw new ApiError(scope, 'Payment not found for this sales order');
    }

    await this.salesOrderRepository.deletePayment(
      organizationId,
      userId,
      salesOrderId,
      salesOrderPaymentId,
    );
    return this.loadDetail(salesOrderId, organizationId);
  }

  // --------------------------------------------------------------- validators

  /** Loads the sales order and rejects missing/deleted rows. */
  private async requireSalesOrder(
    scope: string,
    organizationId: string,
    salesOrderId: string,
  ): Promise<SalesOrder> {
    const salesOrder = await this.salesOrderRepository.findById(
      organizationId,
      salesOrderId,
    );
    if (!salesOrder || salesOrder.isDeleted) {
      throw new ApiError(scope, 'Sales order not found for this organization');
    }
    return salesOrder;
  }

  /** Completed sales orders have already deducted stock, so they are read-only. */
  private requireDraft(scope: string, salesOrder: SalesOrder, message: string): void {
    if (salesOrder.status === COMPLETED_STATUS) {
      throw new ApiError(scope, message);
    }
  }

  private async requireCustomer(
    scope: string,
    organizationId: string,
    customerId: string,
  ): Promise<void> {
    const customer = await this.salesOrderRepository.findCustomer(organizationId, customerId);
    if (!customer || customer.isDeleted) {
      throw new ApiError(scope, 'Customer not found for this organization');
    }
  }

  /** Batched existence checks for the active payment modes used by the payments. */
  private async requirePaymentModes(
    scope: string,
    organizationId: string,
    payments: SalesOrderPaymentInput[],
  ): Promise<void> {
    const paymentModeIds = [...new Set(payments.map((payment) => payment.paymentModeId))];
    if (paymentModeIds.length === 0) {
      return;
    }
    const modes = await this.salesOrderRepository.findPaymentModes(
      organizationId,
      paymentModeIds,
    );
    const allActive = paymentModeIds.every((id) => modes.get(id)?.isActive === true);
    if (!allActive) {
      throw new ApiError(scope, 'One or more payment modes not found for this organization');
    }
  }

  /** Batched existence checks for the product/spare part/service type/tax references on the lines. */
  private async requireItemRefs(
    scope: string,
    organizationId: string,
    items: SalesOrderItemInput[],
  ): Promise<void> {
    const uniqueIds = (values: Array<string | null | undefined>) => [
      ...new Set(values.filter((value): value is string => typeof value === 'string')),
    ];

    const productIds = uniqueIds(
      items.filter((item) => item.itemType === 'product').map((item) => item.productId),
    );
    if (productIds.length > 0) {
      const products = await this.salesOrderRepository.findProducts(organizationId, productIds);
      if (products.length !== productIds.length) {
        throw new ApiError(scope, 'One or more products not found for this organization');
      }
    }

    const sparePartIds = uniqueIds(
      items.filter((item) => item.itemType === 'spare_part').map((item) => item.sparePartId),
    );
    if (sparePartIds.length > 0) {
      const spareParts = await this.salesOrderRepository.findSpareParts(
        organizationId,
        sparePartIds,
      );
      if (spareParts.length !== sparePartIds.length) {
        throw new ApiError(scope, 'One or more spare parts not found for this organization');
      }
    }

    const serviceTypeIds = uniqueIds(
      items.filter((item) => item.itemType === 'service').map((item) => item.serviceTypeId),
    );
    if (serviceTypeIds.length > 0) {
      const serviceTypes = await this.salesOrderRepository.findServiceTypes(
        organizationId,
        serviceTypeIds,
      );
      if (
        serviceTypes.length !== serviceTypeIds.length ||
        serviceTypes.some((serviceType) => !serviceType.isActive)
      ) {
        throw new ApiError(scope, 'One or more service types not found for this organization');
      }
    }

    const taxIds = uniqueIds(items.map((item) => item.taxId));
    if (taxIds.length > 0) {
      const taxes = await this.salesOrderRepository.findTaxes(organizationId, taxIds);
      if (taxes.length !== taxIds.length) {
        throw new ApiError(scope, 'One or more taxes not found for this organization');
      }
    }
  }

  /** Reloads the sales order with lines, payments and resolved refs. */
  private async loadDetail(
    salesOrderId: string,
    organizationId: string,
  ): Promise<SalesOrderDetailDto> {
    const salesOrder = await this.salesOrderRepository.findById(
      organizationId,
      salesOrderId,
    );
    if (!salesOrder || salesOrder.isDeleted) {
      throw new ApiError('SalesOrders.detail', 'Sales order not found for this organization');
    }

    const [items, payments, customer, returns, returnedQtyMap] = await Promise.all([
      this.salesOrderRepository.findItems(salesOrderId),
      this.salesOrderRepository.findPayments(salesOrderId),
      salesOrder.customerId
        ? this.salesOrderRepository.findCustomer(organizationId, salesOrder.customerId)
        : Promise.resolve(null),
      this.salesOrderRepository.findReturns(salesOrderId),
      this.salesOrderRepository.getReturnedQuantitiesByOrderItem(salesOrderId),
    ]);
    const paymentModes = await this.salesOrderRepository.findPaymentModes(
      organizationId,
      payments.map((payment) => payment.paymentModeId),
    );

    return this.toDetailDto(salesOrder, items, payments, paymentModes, customer, returns, returnedQtyMap);
  }


  /** Fetches return history for a sales order. */
  async getReturns(salesOrderId: string, organizationId: string): Promise<SalesReturnDto[]> {
    await this.requireSalesOrder('SalesOrders.getReturns', organizationId, salesOrderId);
    return this.salesOrderRepository.findReturns(salesOrderId);
  }

  /** Creates a product return against a completed sales order. */
  async createReturn(
    salesOrderId: string,
    input: CreateSalesReturnInput,
    organizationId: string,
    userId: string,
  ): Promise<SalesReturnDto> {
    const scope = 'SalesOrders.createReturn';
    const salesOrder = await this.requireSalesOrder(scope, organizationId, salesOrderId);
    if (salesOrder.status !== 'Completed') {
      throw new ApiError(scope, 'Product returns can only be created for Completed sales orders.');
    }
    return this.salesOrderRepository.createReturn(
      organizationId,
      userId,
      unixSeconds(),
      salesOrderId,
      input,
    );
  }

  // ------------------------------------------------------------------ mappers

  private toItemDto(item: SalesOrderItem, returnedQty = 0): SalesOrderItemDto {
    return {
      id: item.salesOrderItemId,
      lineNo: item.lineNo,
      itemType: item.itemType as SalesOrderItemType,
      productId: item.productId,
      sparePartId: item.sparePartId,
      serviceTypeId: item.serviceTypeId,
      itemName: item.itemName,
      sku: item.sku,
      hsn: item.hsn,
      taxId: item.taxId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      unitMrp: item.unitMrp,
      discountAmount: item.discountAmount,
      gstRate: item.gstRate,
      taxableAmount: item.taxableAmount,
      taxAmount: item.taxAmount,
      lineTotal: item.lineTotal,
      addToCustomerProfile: item.itemType === 'product' ? item.addToCustomerProfile !== false : false,
      returnedQuantity: returnedQty,
      availableReturnQuantity: Math.max(0, item.quantity - returnedQty),
    };
  }

  /** Fallback ref keeps the payload shape stable if a master row went missing. */
  private toPaymentDto(
    payment: SalesOrderPayment,
    mode: PaymentMode | undefined,
  ): SalesOrderPaymentDto {
    return {
      id: payment.salesOrderPaymentId,
      paymentMode: mode
        ? { id: mode.paymentModeId, name: mode.name, paymentType: mode.paymentType }
        : { id: payment.paymentModeId, name: '', paymentType: '' },
      amount: payment.amount,
      paymentDate: payment.paymentDate,
      referenceNo: payment.referenceNo,
      notes: payment.notes,
      createdAt: payment.createdDate,
    };
  }

  private toDetailDto(
    salesOrder: SalesOrder,
    items: SalesOrderItem[],
    payments: SalesOrderPayment[],
    paymentModes: Map<string, PaymentMode>,
    customer: Customer | null,
    returns: SalesReturnDto[] = [],
    returnedQtyMap: Map<string, number> = new Map(),
  ): SalesOrderDetailDto {
    return {
      id: salesOrder.salesOrderId,
      code: salesOrder.code,
      customer: salesOrder.customerId
        ? { id: salesOrder.customerId, name: customer?.name ?? salesOrder.customerName }
        : null,
      customerName: salesOrder.customerName,
      customerPhone: salesOrder.customerPhone,
      customerGstin: salesOrder.customerGstin,
      customerSegment:
        salesOrder.customerSegment ??
        (customer?.customerSegment === 'B2B' || salesOrder.customerGstin?.trim() ? 'B2B' : 'B2C'),
      orderDate: salesOrder.orderDate,
      grossAmount: salesOrder.grossAmount,
      discountAmount: salesOrder.discountAmount,
      taxableAmount: salesOrder.taxableAmount,
      taxAmount: salesOrder.taxAmount,
      cgstAmount: salesOrder.cgstAmount,
      sgstAmount: salesOrder.sgstAmount,
      igstAmount: salesOrder.igstAmount,
      otherCharges: salesOrder.otherCharges,
      roundOff: salesOrder.roundOff,
      grandTotal: salesOrder.grandTotal,
      amountPaid: salesOrder.amountPaid,
      balanceDue: salesOrder.balanceDue,
      status: salesOrder.status as SalesOrderStatus,
      completedAt: salesOrder.completedDate,
      notes: salesOrder.notes,
      items: items.map((item) =>
        this.toItemDto(item, returnedQtyMap.get(item.salesOrderItemId) ?? 0),
      ),
      payments: payments.map((payment) =>
        this.toPaymentDto(payment, paymentModes.get(payment.paymentModeId)),
      ),
      returns,
      createdAt: salesOrder.createdDate,
      updatedAt: salesOrder.updatedDate,
    };
  }

  private toListDto(
    salesOrder: SalesOrder,
    itemsCount: number,
    customerSegment: 'B2B' | 'B2C' = 'B2C',
  ): SalesOrderListDto {
    return {
      id: salesOrder.salesOrderId,
      code: salesOrder.code,
      customerId: salesOrder.customerId,
      customerName: salesOrder.customerName,
      customerPhone: salesOrder.customerPhone,
      customerSegment,
      orderDate: salesOrder.orderDate,
      taxableAmount: salesOrder.taxableAmount,
      taxAmount: salesOrder.taxAmount,
      otherCharges: salesOrder.otherCharges,
      grandTotal: salesOrder.grandTotal,
      amountPaid: salesOrder.amountPaid,
      balanceDue: salesOrder.balanceDue,
      status: salesOrder.status as SalesOrderStatus,
      completedAt: salesOrder.completedDate,
      itemsCount,
      createdAt: salesOrder.createdDate,
    };
  }

  /**
   * Aggregated Quote-to-Cash analytics for the Sales Command Center.
   * Note: `statusBreakdown` intentionally includes `Draft` orders while `periodOrders`
   * and `periodInvoiced` exclude `Draft`s; `actionItems` (`pendingQuotations` and
   * `unpaidInvoices`) are global open action queues across the organization.
   */
  async getAnalytics(
    organizationId: string,
    fromDate?: number,
    toDate?: number,
  ): Promise<SalesAnalyticsDto> {
    const { effectiveFrom, effectiveTo, prevFrom, prevTo } = resolveAnalyticsWindows(
      fromDate,
      toDate,
      unixSeconds(),
    );

    const [
      periodRows,
      prevRows,
      overallRows,
      returnsRows,
      trendRows,
      quoteStatsRows,
      leadStatsRows,
      topProductRows,
      topExecRows,
      topCustomerRows,
      statusRows,
      pendingQuoteRows,
      unpaidOrderRows,
    ] = await Promise.all([
      dbConfig.query(
        `SELECT
           COUNT(*) FILTER (WHERE so.status <> 'Draft')::int AS "periodOrders",
           COALESCE(SUM(so.grand_total) FILTER (WHERE so.status <> 'Draft'), 0)::numeric AS "periodInvoiced",
           COALESCE(SUM(GREATEST(so.amount_paid, COALESCE(inv.amount_paid, 0))) FILTER (WHERE so.status <> 'Draft'), 0)::numeric AS "periodCollected",
           COALESCE(SUM(GREATEST(0, so.grand_total - GREATEST(so.amount_paid, COALESCE(inv.amount_paid, 0)))) FILTER (WHERE so.status <> 'Draft'), 0)::numeric AS "periodOutstanding",
           COUNT(*) FILTER (WHERE so.status = 'Completed' AND GREATEST(0, so.grand_total - GREATEST(so.amount_paid, COALESCE(inv.amount_paid, 0))) <= 0)::int AS "completedOrders"
         FROM sales_orders so
         LEFT JOIN LATERAL (
           SELECT inv.amount_paid
           FROM invoices inv
           WHERE inv.organization_id = so.organization_id
             AND inv.is_deleted = FALSE
             AND ((inv.source_type = 'sales_order' AND inv.source_id = so.sales_order_id::text) OR inv.invoice_number = so.code)
           ORDER BY (inv.source_type = 'sales_order' AND inv.source_id = so.sales_order_id::text) DESC,
                    inv.updated_date DESC
           LIMIT 1
         ) inv ON TRUE
         WHERE so.organization_id = $1 AND so.is_deleted = FALSE
           AND so.order_date >= $2 AND so.order_date <= $3`,
        [organizationId, effectiveFrom, effectiveTo],
      ) as Promise<Array<Record<string, string | number>>>,

      dbConfig.query(
        `SELECT COALESCE(SUM(grand_total) FILTER (WHERE status <> 'Draft'), 0)::numeric AS "prevInvoiced"
         FROM sales_orders
         WHERE organization_id = $1 AND is_deleted = FALSE
           AND order_date >= $2 AND order_date <= $3`,
        [organizationId, prevFrom, prevTo],
      ) as Promise<Array<{ prevInvoiced: string | number }>>,

      dbConfig.query(
        `SELECT
           COUNT(*)::int AS "totalOrders",
           COALESCE(SUM(so.grand_total) FILTER (WHERE so.status <> 'Draft'), 0)::numeric AS "totalInvoiced",
           COALESCE(SUM(GREATEST(so.amount_paid, COALESCE(inv.amount_paid, 0))) FILTER (WHERE so.status <> 'Draft'), 0)::numeric AS "totalCollected",
           COALESCE(SUM(GREATEST(0, so.grand_total - GREATEST(so.amount_paid, COALESCE(inv.amount_paid, 0)))) FILTER (WHERE so.status <> 'Draft'), 0)::numeric AS "overallOutstanding",
           COUNT(*) FILTER (WHERE so.status = 'Completed' AND GREATEST(0, so.grand_total - GREATEST(so.amount_paid, COALESCE(inv.amount_paid, 0))) <= 0)::int AS "completedOrders"
         FROM sales_orders so
         LEFT JOIN LATERAL (
           SELECT inv.amount_paid
           FROM invoices inv
           WHERE inv.organization_id = so.organization_id
             AND inv.is_deleted = FALSE
             AND ((inv.source_type = 'sales_order' AND inv.source_id = so.sales_order_id::text) OR inv.invoice_number = so.code)
           ORDER BY (inv.source_type = 'sales_order' AND inv.source_id = so.sales_order_id::text) DESC,
                    inv.updated_date DESC
           LIMIT 1
         ) inv ON TRUE
         WHERE so.organization_id = $1 AND so.is_deleted = FALSE`,
        [organizationId],
      ) as Promise<Array<Record<string, string | number>>>,

      dbConfig.query(
        `SELECT COALESCE(SUM(total_return_amount), 0)::numeric AS "returnsTotal"
         FROM sales_returns
         WHERE organization_id = $1 AND is_deleted = FALSE
           AND return_date >= $2 AND return_date <= $3`,
        [organizationId, effectiveFrom, effectiveTo],
      ) as Promise<Array<{ returnsTotal: string | number }>>,

      dbConfig.query(
        `SELECT
           TO_CHAR(TO_TIMESTAMP(order_date) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day,
           COALESCE(SUM(grand_total), 0)::numeric AS invoiced,
           COALESCE(SUM(amount_paid), 0)::numeric AS collected,
           COUNT(*)::int AS orders
         FROM sales_orders
         WHERE organization_id = $1 AND is_deleted = FALSE
           AND status <> 'Draft'
           AND order_date >= $2 AND order_date <= $3
         GROUP BY day
         ORDER BY day ASC`,
        [organizationId, effectiveFrom, effectiveTo],
      ) as Promise<Array<{ day: string; invoiced: string | number; collected: string | number; orders: number }>>,

      dbConfig.query(
        `SELECT
           COUNT(*)::int AS "totalQuotesCount",
           COALESCE(SUM(q.grand_total), 0)::numeric AS "totalQuotedValue",
           COUNT(*) FILTER (
             WHERE LOWER(COALESCE(qs.name, '')) ~ '(accept|approv|convert)'
           )::int AS "acceptedQuotesCount",
           COALESCE(SUM(q.grand_total) FILTER (
             WHERE LOWER(COALESCE(qs.name, '')) ~ '(accept|approv|convert)'
           ), 0)::numeric AS "acceptedQuotedValue"
         FROM quotations q
         LEFT JOIN quotation_statuses qs ON qs.quotation_status_id = q.quotation_status_id
         WHERE q.organization_id = $1 AND q.is_deleted = FALSE`,
        [organizationId],
      ) as Promise<Array<Record<string, string | number>>>,

      dbConfig.query(
        `SELECT
           COUNT(*)::int AS "leadsCount",
           COUNT(*) FILTER (WHERE LOWER(COALESCE(ls.name, '')) ~ 'quot')::int AS "quotationSharedLeads"
         FROM leads l
         LEFT JOIN lead_statuses ls ON ls.lead_status_id = l.lead_status_id
         WHERE l.organization_id = $1 AND l.is_deleted = FALSE`,
        [organizationId],
      ) as Promise<Array<{ leadsCount: number; quotationSharedLeads: number }>>,

      dbConfig.query(
        `SELECT
           soi.item_name AS "itemName",
           soi.item_type AS "itemType",
           COALESCE(SUM(soi.quantity), 0)::numeric AS quantity,
           COALESCE(SUM(soi.line_total), 0)::numeric AS revenue
         FROM sales_order_items soi
         INNER JOIN sales_orders so ON so.sales_order_id = soi.sales_order_id
         WHERE soi.organization_id = $1
           AND so.is_deleted = FALSE
           AND so.status <> 'Draft'
           AND so.order_date >= $2 AND so.order_date <= $3
         GROUP BY soi.item_name, soi.item_type
         ORDER BY revenue DESC
         LIMIT 6`,
        [organizationId, effectiveFrom, effectiveTo],
      ) as Promise<Array<{ itemName: string; itemType: string; quantity: string | number; revenue: string | number }>>,

      dbConfig.query(
        `SELECT
           so.created_by AS "userId",
           COALESCE(u.full_name, 'Team Member') AS name,
           COUNT(*)::int AS "ordersCount",
           COALESCE(SUM(so.grand_total), 0)::numeric AS invoiced,
           COALESCE(SUM(so.amount_paid), 0)::numeric AS collected
         FROM sales_orders so
         LEFT JOIN users u ON u.user_id = so.created_by
         WHERE so.organization_id = $1
           AND so.is_deleted = FALSE
           AND so.status <> 'Draft'
           AND so.order_date >= $2 AND so.order_date <= $3
         GROUP BY so.created_by, u.full_name
         ORDER BY invoiced DESC
         LIMIT 6`,
        [organizationId, effectiveFrom, effectiveTo],
      ) as Promise<Array<{ userId: string | null; name: string; ordersCount: number; invoiced: string | number; collected: string | number }>>,

      dbConfig.query(
        `SELECT
           MAX(customer_id::text) AS "customerId",
           MAX(customer_name) AS "customerName",
           MAX(customer_phone) AS "customerPhone",
           COUNT(*)::int AS "ordersCount",
           COALESCE(SUM(grand_total), 0)::numeric AS invoiced,
           COALESCE(SUM(amount_paid), 0)::numeric AS collected,
           COALESCE(SUM(GREATEST(balance_due, 0)), 0)::numeric AS outstanding
         FROM sales_orders
         WHERE organization_id = $1
           AND is_deleted = FALSE
           AND status <> 'Draft'
           AND order_date >= $2 AND order_date <= $3
         GROUP BY COALESCE(customer_id::text, customer_name || ':' || COALESCE(customer_phone, ''))
         ORDER BY invoiced DESC
         LIMIT 6`,
        [organizationId, effectiveFrom, effectiveTo],
      ) as Promise<Array<{ customerId: string | null; customerName: string; customerPhone: string | null; ordersCount: number; invoiced: string | number; collected: string | number; outstanding: string | number }>>,

      dbConfig.query(
        `SELECT
           status,
           COUNT(*)::int AS count,
           COALESCE(SUM(grand_total), 0)::numeric AS amount
         FROM sales_orders
         WHERE organization_id = $1
           AND is_deleted = FALSE
           AND order_date >= $2 AND order_date <= $3
         GROUP BY status
         ORDER BY amount DESC`,
        [organizationId, effectiveFrom, effectiveTo],
      ) as Promise<Array<{ status: string; count: number; amount: string | number }>>,

      dbConfig.query(
        `SELECT
           q.quotation_id AS id,
           q.code,
           q.customer_name AS "customerName",
           q.grand_total::numeric AS "grandTotal",
           q.valid_until AS "validUntil",
           COALESCE(qs.name, 'Open') AS "statusName",
           (SELECT COUNT(*)::int FROM quotation_items qi WHERE qi.quotation_id = q.quotation_id) AS "itemsCount"
         FROM quotations q
         LEFT JOIN quotation_statuses qs ON qs.quotation_status_id = q.quotation_status_id
         WHERE q.organization_id = $1
           AND q.is_deleted = FALSE
           AND LOWER(COALESCE(qs.name, '')) !~ '(reject|cancel|lost|convert)'
         ORDER BY q.grand_total DESC
         LIMIT 6`,
        [organizationId],
      ) as Promise<Array<{ id: string; code: string; customerName: string; grandTotal: string | number; validUntil: string | number; statusName: string; itemsCount: number }>>,

      dbConfig.query(
        `SELECT
           so.sales_order_id AS id,
           so.code,
           so.customer_name AS "customerName",
           so.grand_total::numeric AS "grandTotal",
           GREATEST(0, so.grand_total - GREATEST(so.amount_paid, COALESCE(inv.amount_paid, 0)))::numeric AS "balanceDue",
           so.order_date AS "orderDate",
           so.status
         FROM sales_orders so
         LEFT JOIN LATERAL (
           SELECT inv.amount_paid
           FROM invoices inv
           WHERE inv.organization_id = so.organization_id
             AND inv.is_deleted = FALSE
             AND ((inv.source_type = 'sales_order' AND inv.source_id = so.sales_order_id::text) OR inv.invoice_number = so.code)
           ORDER BY (inv.source_type = 'sales_order' AND inv.source_id = so.sales_order_id::text) DESC,
                    inv.updated_date DESC
           LIMIT 1
         ) inv ON TRUE
         WHERE so.organization_id = $1
           AND so.is_deleted = FALSE
           AND so.status <> 'Draft'
           AND GREATEST(0, so.grand_total - GREATEST(so.amount_paid, COALESCE(inv.amount_paid, 0))) > 0
         ORDER BY "balanceDue" DESC
         LIMIT 6`,
        [organizationId],
      ) as Promise<Array<{ id: string; code: string; customerName: string; grandTotal: string | number; balanceDue: string | number; orderDate: string | number; status: string }>>,
    ]);

    const p = periodRows[0] ?? {};
    const ov = overallRows[0] ?? {};
    const qs = quoteStatsRows[0] ?? {};
    const ls = leadStatsRows[0] ?? { leadsCount: 0, quotationSharedLeads: 0 };

    const periodInvoiced = Number(p.periodInvoiced || 0);
    const periodCollected = Number(p.periodCollected || 0);
    const periodOutstanding = Number(p.periodOutstanding || 0);
    const periodOrders = Number(p.periodOrders || 0);
    const completedOrders = Number(p.completedOrders || 0);
    const returnsTotal = Number(returnsRows[0]?.returnsTotal || 0);
    const netRevenue = Math.max(0, periodInvoiced - returnsTotal);
    const previousPeriodInvoiced = Number(prevRows[0]?.prevInvoiced || 0);
    const invoicedDeltaPct = computeInvoicedDeltaPct(periodInvoiced, previousPeriodInvoiced);
    const avgOrderValue = periodOrders > 0 ? Math.round(periodInvoiced / periodOrders) : 0;
    const collectionRatePct =
      periodInvoiced > 0 ? Math.min(100, Math.round((periodCollected / periodInvoiced) * 100)) : 0;

    const totalQuotesCount = Number(qs.totalQuotesCount || 0);
    const totalQuotedValue = Number(qs.totalQuotedValue || 0);
    const acceptedQuotesCount = Number(qs.acceptedQuotesCount || 0);
    const acceptedQuotedValue = Number(qs.acceptedQuotedValue || 0);
    const quoteAcceptancePct =
      totalQuotedValue > 0 ? Math.min(100, Math.round((acceptedQuotedValue / totalQuotedValue) * 100)) : 0;

    return {
      fromDate: effectiveFrom,
      toDate: effectiveTo,
      kpis: {
        periodInvoiced,
        periodCollected,
        periodOutstanding,
        periodOrders,
        completedOrders,
        avgOrderValue,
        collectionRatePct,
        returnsTotal,
        netRevenue,
        previousPeriodInvoiced,
        invoicedDeltaPct,
        totalQuotesCount,
        totalQuotedValue,
        acceptedQuotedValue,
        quoteAcceptancePct,
        overallOutstanding: Number(ov.overallOutstanding || 0),
      },
      funnel: {
        leadsCount: Number(ls.leadsCount || 0),
        quotationSharedLeads: Number(ls.quotationSharedLeads || 0),
        quotationsCount: totalQuotesCount,
        quotedValue: totalQuotedValue,
        acceptedQuotesCount,
        acceptedValue: acceptedQuotedValue,
        ordersCount: Number(ov.totalOrders || 0),
        invoicedValue: Number(ov.totalInvoiced || 0),
        collectedOrdersCount: Number(ov.completedOrders || 0),
        collectedValue: Number(ov.totalCollected || 0),
      },
      trend: buildIstAnalyticsTrend(effectiveFrom, effectiveTo, trendRows),
      topProducts: topProductRows.map((r) => ({
        itemName: r.itemName,
        itemType: r.itemType,
        quantity: Number(r.quantity || 0),
        revenue: Number(r.revenue || 0),
      })),
      topExecutives: topExecRows.map((r) => ({
        userId: r.userId,
        name: r.name,
        ordersCount: Number(r.ordersCount || 0),
        invoiced: Number(r.invoiced || 0),
        collected: Number(r.collected || 0),
      })),
      topCustomers: topCustomerRows.map((r) => ({
        customerId: r.customerId,
        customerName: r.customerName,
        customerPhone: r.customerPhone,
        ordersCount: Number(r.ordersCount || 0),
        invoiced: Number(r.invoiced || 0),
        collected: Number(r.collected || 0),
        outstanding: Number(r.outstanding || 0),
      })),
      statusBreakdown: statusRows.map((r) => ({
        status: r.status,
        count: Number(r.count || 0),
        amount: Number(r.amount || 0),
      })),
      actionItems: {
        pendingQuotations: pendingQuoteRows.map((q) => ({
          id: q.id,
          code: q.code,
          customerName: q.customerName,
          grandTotal: Number(q.grandTotal || 0),
          validUntil: Number(q.validUntil || 0),
          itemsCount: Number(q.itemsCount || 0),
          statusName: q.statusName,
        })),
        unpaidInvoices: unpaidOrderRows.map((inv) => ({
          id: inv.id,
          code: inv.code,
          customerName: inv.customerName,
          grandTotal: Number(inv.grandTotal || 0),
          balanceDue: Number(inv.balanceDue || 0),
          orderDate: Number(inv.orderDate || 0),
          status: inv.status,
        })),
      },
    };
  }
}
