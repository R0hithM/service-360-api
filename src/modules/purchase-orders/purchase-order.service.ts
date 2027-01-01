import { Service } from 'typedi';
import { ApiError } from '../../models/api-error';
import { PaymentMode } from '../../models/entities/payment-mode';
import { PurchaseOrder } from '../../models/entities/purchase-order';
import { PurchaseOrderItem } from '../../models/entities/purchase-order-item';
import { PurchaseOrderPayment } from '../../models/entities/purchase-order-payment';
import { Supplier } from '../../models/entities/supplier';
import { unixSeconds } from '../../utils/unix-time';
import { assertWithinEditWindow } from '../../utils/edit-window';
import {
  COMPLETED_STATUS,
  CreatePurchaseOrderRow,
  PurchaseOrderRepository,
} from './purchase-order.repository';
import {
  CreatePurchaseOrderInput,
  PurchaseOrderDetailDto,
  PurchaseOrderItemDto,
  PurchaseOrderItemInput,
  PurchaseOrderItemType,
  PurchaseOrderListDto,
  PurchaseOrderListFilter,
  PurchaseOrderListResult,
  PurchaseOrderPaymentDto,
  PurchaseOrderPaymentInput,
  PurchaseOrderStats,
  PurchaseOrderStatus,
  UpdatePurchaseOrderInput,
} from './purchase-orders.schema';

@Service()
export class PurchaseOrderService {
  constructor(private readonly purchaseOrderRepository: PurchaseOrderRepository) {}

  /** Paginated, filterable purchase order list for the caller's organization. */
  async list(filter: PurchaseOrderListFilter): Promise<PurchaseOrderListResult> {
    const { rows, total } = await this.purchaseOrderRepository.list(filter);
    const itemCountsById = await this.purchaseOrderRepository.countItemsByPurchaseOrderIds(
      filter.organizationId,
      rows.map((purchaseOrder) => purchaseOrder.purchaseOrderId),
    );

    return {
      totalPages: total === 0 ? 0 : Math.ceil(total / filter.limit),
      totalElements: total,
      pageOffset: filter.page,
      pageSize: filter.limit,
      data: rows.map((purchaseOrder) =>
        this.toListDto(purchaseOrder, itemCountsById.get(purchaseOrder.purchaseOrderId) ?? 0),
      ),
    };
  }

  /** Aggregate purchase order KPIs: counts per status and money totals. */
  async stats(organizationId: string): Promise<PurchaseOrderStats> {
    return this.purchaseOrderRepository.statsRaw(organizationId);
  }

  /** Fetch a single purchase order by ID including lines and payments. */
  async getById(purchaseOrderId: string, organizationId: string): Promise<PurchaseOrderDetailDto> {
    return this.loadDetail(purchaseOrderId, organizationId);
  }

  /**
   * Creates a purchase order (header + lines + optional payments) after
   * validating every reference. The code (PO00001 style) and line numbers are
   * system-assigned. Creating directly as Completed posts stock immediately.
   */
  async create(
    input: CreatePurchaseOrderInput,
    organizationId: string,
    userId: string,
  ): Promise<PurchaseOrderDetailDto> {
    const scope = 'PurchaseOrders.create';
    const payments = input.payments ?? [];
    const grandTotal = input.grandTotal ?? 0;

    if (input.supplierId) {
      await this.requireSupplier(scope, organizationId, input.supplierId);
    }
    await this.requireItemRefs(scope, organizationId, input.items);
    await this.requirePaymentModes(scope, organizationId, payments);

    const totalPayments = payments.reduce((sum, payment) => sum + payment.amount, 0);
    if (Math.round(totalPayments * 100) > Math.round(grandTotal * 100)) {
      throw new ApiError(scope, 'Total payments cannot exceed the purchase order grand total');
    }

    const row: CreatePurchaseOrderRow = {
      supplierId: input.supplierId ?? null,
      supplierName: input.supplierName,
      supplierPhone: input.supplierPhone ?? null,
      supplierGstin: input.supplierGstin ?? null,
      poDate: input.poDate,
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

    const purchaseOrder = await this.purchaseOrderRepository.create(
      organizationId,
      userId,
      unixSeconds(),
      row,
    );
    return this.loadDetail(purchaseOrder.purchaseOrderId, organizationId);
  }

  /**
   * Edits a Draft purchase order. Accepts partial header edits; when `items`
   * is present the whole set is replaced. Completed POs are read-only.
   */
  async update(
    purchaseOrderId: string,
    input: UpdatePurchaseOrderInput,
    organizationId: string,
    userId: string,
  ): Promise<PurchaseOrderDetailDto> {
    const scope = 'PurchaseOrders.update';
    const purchaseOrder = await this.requirePurchaseOrder(scope, organizationId, purchaseOrderId);
    if (purchaseOrder.status === 'Completed') {
      assertWithinEditWindow(
        scope,
        purchaseOrder.completedDate ?? purchaseOrder.createdDate,
        'Completed purchase orders',
      );
    }

    const patch: Partial<PurchaseOrder> = {};
    if (input.supplierId !== undefined) patch.supplierId = input.supplierId;
    if (input.supplierName !== undefined) patch.supplierName = input.supplierName;
    if (input.supplierPhone !== undefined) patch.supplierPhone = input.supplierPhone;
    if (input.supplierGstin !== undefined) patch.supplierGstin = input.supplierGstin;
    if (input.poDate !== undefined) patch.poDate = input.poDate;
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

    if (input.supplierId) {
      await this.requireSupplier(scope, organizationId, input.supplierId);
    }

    let items: PurchaseOrderItemInput[] | null = null;
    if (input.items !== undefined) {
      await this.requireItemRefs(scope, organizationId, input.items);
      items = input.items;
    }

    let payments: PurchaseOrderPaymentInput[] | null = null;
    if (input.payments !== undefined) {
      await this.requirePaymentModes(scope, organizationId, input.payments);
      payments = input.payments;
    }

    const effectiveGrandTotal = input.grandTotal ?? purchaseOrder.grandTotal;
    const effectivePaid =
      payments !== null
        ? payments.reduce((sum, payment) => sum + payment.amount, 0)
        : purchaseOrder.amountPaid;

    if (Math.round(effectivePaid * 100) > Math.round(effectiveGrandTotal * 100)) {
      throw new ApiError(
        scope,
        payments !== null
          ? 'Total payments cannot exceed the purchase order grand total'
          : 'Grand total cannot be less than the amount already paid',
      );
    }

    const updated = await this.purchaseOrderRepository.update(
      organizationId,
      userId,
      unixSeconds(),
      purchaseOrderId,
      patch,
      items,
      payments,
    );
    if (!updated) {
      throw new ApiError(scope, 'Purchase order not found');
    }
    return this.loadDetail(purchaseOrderId, organizationId);
  }

  /** Draft -> Completed: posts every line quantity into stock. */
  async complete(
    purchaseOrderId: string,
    organizationId: string,
    userId: string,
  ): Promise<PurchaseOrderDetailDto> {
    const scope = 'PurchaseOrders.complete';
    const purchaseOrder = await this.requirePurchaseOrder(scope, organizationId, purchaseOrderId);
    this.requireDraft(scope, purchaseOrder, 'Purchase order is already completed');

    const completed = await this.purchaseOrderRepository.complete(
      organizationId,
      userId,
      unixSeconds(),
      purchaseOrderId,
    );
    if (!completed) {
      throw new ApiError(scope, 'Purchase order is already completed');
    }
    return this.loadDetail(purchaseOrderId, organizationId);
  }

  /** Soft delete; only Draft purchase orders can be deleted. */
  async softDelete(
    purchaseOrderId: string,
    organizationId: string,
    userId: string,
  ): Promise<{ success: boolean }> {
    const scope = 'PurchaseOrders.softDelete';
    const purchaseOrder = await this.requirePurchaseOrder(scope, organizationId, purchaseOrderId);
    this.requireDraft(scope, purchaseOrder, 'Completed purchase orders cannot be deleted');

    const deleted = await this.purchaseOrderRepository.softDelete(
      organizationId,
      userId,
      purchaseOrderId,
    );
    if (!deleted) {
      throw new ApiError(scope, 'Completed purchase orders cannot be deleted');
    }
    return { success: true };
  }

  /** Records a payment to the supplier; rejected when it exceeds the balance. */
  async addPayment(
    purchaseOrderId: string,
    input: PurchaseOrderPaymentInput,
    organizationId: string,
    userId: string,
  ): Promise<PurchaseOrderDetailDto> {
    const scope = 'PurchaseOrders.addPayment';
    await this.requirePurchaseOrder(scope, organizationId, purchaseOrderId);
    await this.requirePaymentModes(scope, organizationId, [input]);

    const added = await this.purchaseOrderRepository.addPayment(
      organizationId,
      userId,
      unixSeconds(),
      purchaseOrderId,
      input,
    );
    if (!added) {
      throw new ApiError(scope, 'Payment amount exceeds the outstanding balance');
    }
    return this.loadDetail(purchaseOrderId, organizationId);
  }

  /** Removes a payment and recomputes amountPaid / balanceDue. */
  async deletePayment(
    purchaseOrderId: string,
    purchaseOrderPaymentId: string,
    organizationId: string,
    userId: string,
  ): Promise<PurchaseOrderDetailDto> {
    const scope = 'PurchaseOrders.deletePayment';
    await this.requirePurchaseOrder(scope, organizationId, purchaseOrderId);

    const payment = await this.purchaseOrderRepository.findPayment(
      organizationId,
      purchaseOrderId,
      purchaseOrderPaymentId,
    );
    if (!payment) {
      throw new ApiError(scope, 'Payment not found for this purchase order');
    }

    await this.purchaseOrderRepository.deletePayment(
      organizationId,
      userId,
      purchaseOrderId,
      purchaseOrderPaymentId,
    );
    return this.loadDetail(purchaseOrderId, organizationId);
  }

  // --------------------------------------------------------------- validators

  /** Loads the purchase order and rejects missing/deleted rows. */
  private async requirePurchaseOrder(
    scope: string,
    organizationId: string,
    purchaseOrderId: string,
  ): Promise<PurchaseOrder> {
    const purchaseOrder = await this.purchaseOrderRepository.findById(
      organizationId,
      purchaseOrderId,
    );
    if (!purchaseOrder || purchaseOrder.isDeleted) {
      throw new ApiError(scope, 'Purchase order not found for this organization');
    }
    return purchaseOrder;
  }

  /** Completed POs have already posted stock, so they are read-only. */
  private requireDraft(scope: string, purchaseOrder: PurchaseOrder, message: string): void {
    if (purchaseOrder.status === COMPLETED_STATUS) {
      throw new ApiError(scope, message);
    }
  }

  private async requireSupplier(
    scope: string,
    organizationId: string,
    supplierId: string,
  ): Promise<void> {
    const supplier = await this.purchaseOrderRepository.findSupplier(organizationId, supplierId);
    if (!supplier || !supplier.isActive) {
      throw new ApiError(scope, 'Supplier not found for this organization');
    }
  }

  /** Batched existence checks for the active payment modes used by the payments. */
  private async requirePaymentModes(
    scope: string,
    organizationId: string,
    payments: PurchaseOrderPaymentInput[],
  ): Promise<void> {
    const paymentModeIds = [...new Set(payments.map((payment) => payment.paymentModeId))];
    if (paymentModeIds.length === 0) {
      return;
    }
    const modes = await this.purchaseOrderRepository.findPaymentModes(
      organizationId,
      paymentModeIds,
    );
    const allActive = paymentModeIds.every((id) => modes.get(id)?.isActive === true);
    if (!allActive) {
      throw new ApiError(scope, 'One or more payment modes not found for this organization');
    }
  }

  /** Batched existence checks for the product/spare part/tax references on the lines. */
  private async requireItemRefs(
    scope: string,
    organizationId: string,
    items: PurchaseOrderItemInput[],
  ): Promise<void> {
    const uniqueIds = (values: Array<string | null | undefined>) => [
      ...new Set(values.filter((value): value is string => typeof value === 'string')),
    ];

    const productIds = uniqueIds(
      items.filter((item) => item.itemType === 'product').map((item) => item.productId),
    );
    if (productIds.length > 0) {
      const products = await this.purchaseOrderRepository.findProducts(organizationId, productIds);
      if (products.length !== productIds.length) {
        throw new ApiError(scope, 'One or more products not found for this organization');
      }
    }

    const sparePartIds = uniqueIds(
      items.filter((item) => item.itemType === 'spare_part').map((item) => item.sparePartId),
    );
    if (sparePartIds.length > 0) {
      const spareParts = await this.purchaseOrderRepository.findSpareParts(
        organizationId,
        sparePartIds,
      );
      if (spareParts.length !== sparePartIds.length) {
        throw new ApiError(scope, 'One or more spare parts not found for this organization');
      }
    }

    const taxIds = uniqueIds(items.map((item) => item.taxId));
    if (taxIds.length > 0) {
      const taxes = await this.purchaseOrderRepository.findTaxes(organizationId, taxIds);
      if (taxes.length !== taxIds.length) {
        throw new ApiError(scope, 'One or more taxes not found for this organization');
      }
    }
  }

  /** Reloads the purchase order with lines, payments and resolved refs. */
  private async loadDetail(
    purchaseOrderId: string,
    organizationId: string,
  ): Promise<PurchaseOrderDetailDto> {
    const purchaseOrder = await this.purchaseOrderRepository.findById(
      organizationId,
      purchaseOrderId,
    );
    if (!purchaseOrder || purchaseOrder.isDeleted) {
      throw new ApiError('PurchaseOrders.detail', 'Purchase order not found for this organization');
    }

    const [items, payments, supplier] = await Promise.all([
      this.purchaseOrderRepository.findItems(purchaseOrderId),
      this.purchaseOrderRepository.findPayments(purchaseOrderId),
      purchaseOrder.supplierId
        ? this.purchaseOrderRepository.findSupplier(organizationId, purchaseOrder.supplierId)
        : Promise.resolve(null),
    ]);
    const paymentModes = await this.purchaseOrderRepository.findPaymentModes(
      organizationId,
      payments.map((payment) => payment.paymentModeId),
    );

    return this.toDetailDto(purchaseOrder, items, payments, paymentModes, supplier);
  }

  // ------------------------------------------------------------------ mappers

  private toItemDto(item: PurchaseOrderItem): PurchaseOrderItemDto {
    return {
      id: item.purchaseOrderItemId,
      lineNo: item.lineNo,
      itemType: item.itemType as PurchaseOrderItemType,
      productId: item.productId,
      sparePartId: item.sparePartId,
      itemName: item.itemName,
      sku: item.sku,
      hsn: item.hsn,
      taxId: item.taxId,
      quantity: item.quantity,
      unitCost: item.unitCost,
      unitMrp: item.unitMrp,
      discountAmount: item.discountAmount,
      gstRate: item.gstRate,
      taxableAmount: item.taxableAmount,
      taxAmount: item.taxAmount,
      lineTotal: item.lineTotal,
      batchNumber: item.batchNumber ?? null,
      manufacturingDate: item.manufacturingDate
        ? String(item.manufacturingDate).slice(0, 10)
        : null,
      expiryDate: item.expiryDate ? String(item.expiryDate).slice(0, 10) : null,
      batchId: item.batchId ?? null,
    };
  }

  /** Fallback ref keeps the payload shape stable if a master row went missing. */
  private toPaymentDto(
    payment: PurchaseOrderPayment,
    mode: PaymentMode | undefined,
  ): PurchaseOrderPaymentDto {
    return {
      id: payment.purchaseOrderPaymentId,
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
    purchaseOrder: PurchaseOrder,
    items: PurchaseOrderItem[],
    payments: PurchaseOrderPayment[],
    paymentModes: Map<string, PaymentMode>,
    supplier: Supplier | null,
  ): PurchaseOrderDetailDto {
    return {
      id: purchaseOrder.purchaseOrderId,
      code: purchaseOrder.code,
      supplier: purchaseOrder.supplierId
        ? { id: purchaseOrder.supplierId, name: supplier?.name ?? purchaseOrder.supplierName }
        : null,
      supplierName: purchaseOrder.supplierName,
      supplierPhone: purchaseOrder.supplierPhone,
      supplierGstin: purchaseOrder.supplierGstin,
      poDate: purchaseOrder.poDate,
      grossAmount: purchaseOrder.grossAmount,
      discountAmount: purchaseOrder.discountAmount,
      taxableAmount: purchaseOrder.taxableAmount,
      taxAmount: purchaseOrder.taxAmount,
      cgstAmount: purchaseOrder.cgstAmount,
      sgstAmount: purchaseOrder.sgstAmount,
      igstAmount: purchaseOrder.igstAmount,
      otherCharges: purchaseOrder.otherCharges,
      roundOff: purchaseOrder.roundOff,
      grandTotal: purchaseOrder.grandTotal,
      amountPaid: purchaseOrder.amountPaid,
      balanceDue: purchaseOrder.balanceDue,
      status: purchaseOrder.status as PurchaseOrderStatus,
      completedAt: purchaseOrder.completedDate,
      notes: purchaseOrder.notes,
      items: items.map((item) => this.toItemDto(item)),
      payments: payments.map((payment) =>
        this.toPaymentDto(payment, paymentModes.get(payment.paymentModeId)),
      ),
      createdAt: purchaseOrder.createdDate,
      updatedAt: purchaseOrder.updatedDate,
    };
  }

  private toListDto(purchaseOrder: PurchaseOrder, itemsCount: number): PurchaseOrderListDto {
    return {
      id: purchaseOrder.purchaseOrderId,
      code: purchaseOrder.code,
      supplierId: purchaseOrder.supplierId,
      supplierName: purchaseOrder.supplierName,
      supplierPhone: purchaseOrder.supplierPhone,
      poDate: purchaseOrder.poDate,
      taxableAmount: purchaseOrder.taxableAmount,
      taxAmount: purchaseOrder.taxAmount,
      otherCharges: purchaseOrder.otherCharges,
      grandTotal: purchaseOrder.grandTotal,
      amountPaid: purchaseOrder.amountPaid,
      balanceDue: purchaseOrder.balanceDue,
      status: purchaseOrder.status as PurchaseOrderStatus,
      completedAt: purchaseOrder.completedDate,
      itemsCount,
      createdAt: purchaseOrder.createdDate,
    };
  }
}
