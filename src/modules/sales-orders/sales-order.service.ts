import { Service } from 'typedi';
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
  SalesReturnDto,
} from './sales-orders.schema';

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

    return {
      totalPages: total === 0 ? 0 : Math.ceil(total / filter.limit),
      totalElements: total,
      pageOffset: filter.page,
      pageSize: filter.limit,
      data: rows.map((salesOrder) =>
        this.toListDto(salesOrder, itemCountsById.get(salesOrder.salesOrderId) ?? 0),
      ),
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
    if (Math.round(totalPayments * 100) > Math.round(grandTotal * 100)) {
      throw new ApiError(scope, 'Total payments cannot exceed the sales order grand total');
    }

    const row: CreateSalesOrderRow = {
      customerId: input.customerId ?? null,
      customerName: input.customerName,
      customerPhone: input.customerPhone ?? null,
      customerGstin: input.customerGstin ?? null,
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

  private toListDto(salesOrder: SalesOrder, itemsCount: number): SalesOrderListDto {
    return {
      id: salesOrder.salesOrderId,
      code: salesOrder.code,
      customerId: salesOrder.customerId,
      customerName: salesOrder.customerName,
      customerPhone: salesOrder.customerPhone,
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
}
