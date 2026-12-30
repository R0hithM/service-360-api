import { EntityManager, In } from 'typeorm';
import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { CreditNote } from '../../models/entities/credit-note';
import { CreditNoteItem } from '../../models/entities/credit-note-item';
import { CreditNotePayment } from '../../models/entities/credit-note-payment';
import { Customer } from '../../models/entities/customer';
import { CustomerProduct } from '../../models/entities/customer-product';
import { CustomerRefund } from '../../models/entities/customer-refund';
import { DuePayment } from '../../models/entities/due-payment';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { PaymentAllocation } from '../../models/entities/payment-allocation';
import { PaymentMode } from '../../models/entities/payment-mode';
import { PaymentTransaction } from '../../models/entities/payment-transaction';
import { Product } from '../../models/entities/product';
import { ServiceType } from '../../models/entities/simple-masters';
import { SparePart } from '../../models/entities/spare-part';
import { Tax } from '../../models/entities/tax';
import { fromPaise, toPaise } from '../../utils/currency';
import { unixSeconds } from '../../utils/unix-time';
import { COMPLETED_STATUS, SalesOrderRepository } from '../sales-orders/sales-order.repository';
import { SalesOrderItemInput, SalesOrderPaymentInput } from '../sales-orders/sales-orders.schema';
import {
  AddCreditNotePaymentInput,
  ApplyCreditNoteInput,
  ApplyCreditNoteResult,
  ConvertToInvoiceInput,
  ConvertToInvoiceResult,
  CreateCreditNoteInput,
  CreditNoteDetailDto,
  CreditNoteDiscountType,
  CreditNoteDto,
  CreditNoteGstOption,
  CreditNoteItemDto,
  CreditNoteItemInput,
  CreditNoteItemType,
  CreditNoteListFilter,
  CreditNoteListResult,
  CreditNotePaymentDto,
  CreditNoteRefundStatus,
  CreditNoteStatsDto,
  CreditNoteStatus,
  CreditNoteType,
  CustomerCreditNoteSummaryDto,
  CustomerCreditNotesResponse,
  CustomerRefundDto,
  LinkedCustomerProductDto,
  RefundCreditNoteInput,
  RefundCreditNoteResult,
  UpdateCreditNoteInput,
} from './credit-notes.schema';

const CREDIT_NOTE_TABLE = 'credit_notes';
const CREDIT_NOTE_CODE_PREFIX = 'CN-';
const CREDIT_NOTE_PAYMENT_TABLE = 'credit_note_payments';
const CREDIT_NOTE_PAYMENT_CODE_PREFIX = 'CNP-';
const CUSTOMER_REFUND_TABLE = 'customer_refunds';
const CUSTOMER_REFUND_CODE_PREFIX = 'RFD-';
const ISSUE_REQUIRES_CUSTOMER_MESSAGE =
  'A credit note must be linked to a customer profile before it can be issued';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (val?: string | null): boolean => Boolean(val && UUID_REGEX.test(String(val).trim()));

function parseEpochSeconds(val: number | string | null | undefined, fallback: number): number;
function parseEpochSeconds(val: number | string | null | undefined, fallback: null): number | null;
function parseEpochSeconds(
  val: number | string | null | undefined,
  fallback: number | null,
): number | null {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'string') {
    const ms = new Date(val).getTime();
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : fallback;
  }
  return Math.floor(val > 9999999999 ? val / 1000 : val);
}

interface ComputedLineValues {
  lineNo: number;
  itemType: CreditNoteItemType;
  productId: string | null;
  sparePartId: string | null;
  serviceTypeId: string | null;
  itemName: string;
  sku: string | null;
  hsn: string | null;
  taxId: string | null;
  quantity: number;
  unitMrp: number;
  discountType: CreditNoteDiscountType;
  discountValue: number;
  offerPrice: number;
  discountAmount: number;
  gstRate: number;
  taxableAmount: number;
  taxAmount: number;
  lineTotal: number;
}

interface ComputedCreditNoteTotals {
  lines: ComputedLineValues[];
  subtotalAmount: number;
  discountAmount: number;
  taxableAmount: number;
  taxAmount: number;
  grandTotal: number;
}

/**
 * Computes line-level and bill-level GST/discount totals using the exact
 * rules shared with frontend `billing-line-items.ts`.
 */
export function computeCreditNoteTotals(
  items: CreditNoteItemInput[],
  gstOption: CreditNoteGstOption,
  billDiscountType: CreditNoteDiscountType,
  billDiscountValue: number,
): ComputedCreditNoteTotals {
  const lines: ComputedLineValues[] = items.map((item, idx) => {
    const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
    const mrp = Math.max(0, Number(item.unitMrp) || 0);
    const discountType: CreditNoteDiscountType = item.discountType === 'percent' ? 'percent' : 'amount';
    const rawDiscVal = Math.max(0, Number(item.discountValue) || 0);
    const gstRate = Math.max(0, Number(item.gstRate) || 0);

    let offerPrice = mrp;
    if (discountType === 'percent') {
      const pct = Math.min(100, rawDiscVal);
      offerPrice = Math.max(0, Math.round(mrp * (1 - pct / 100) * 100) / 100);
    } else if (rawDiscVal > 0) {
      offerPrice = Math.max(0, Math.round((mrp - rawDiscVal) * 100) / 100);
    } else if (item.offerPrice !== undefined && item.offerPrice >= 0 && item.offerPrice < mrp) {
      offerPrice = Math.round(item.offerPrice * 100) / 100;
    }

    const lineDiscountAmount = Math.max(0, Math.round((mrp - offerPrice) * qty * 100) / 100);
    const rawLineAmount = qty * offerPrice;

    let taxableAmount = 0;
    let taxAmount = 0;
    let lineTotal = 0;

    if (gstOption === 'Included') {
      lineTotal = Math.round(rawLineAmount * 100) / 100;
      taxableAmount =
        gstRate > 0 ? Math.round((lineTotal / (1 + gstRate / 100)) * 100) / 100 : lineTotal;
      taxAmount = Math.round((lineTotal - taxableAmount) * 100) / 100;
    } else {
      taxableAmount = Math.round(rawLineAmount * 100) / 100;
      taxAmount = gstRate > 0 ? Math.round((taxableAmount * gstRate) / 100) : 0;
      lineTotal = Math.round((taxableAmount + taxAmount) * 100) / 100;
    }

    const itemType: CreditNoteItemType =
      item.itemType === 'spare_part' || item.itemType === 'service' ? item.itemType : 'product';

    return {
      lineNo: idx + 1,
      itemType,
      productId: itemType === 'product' ? (item.productId ?? null) : null,
      sparePartId: itemType === 'spare_part' ? (item.sparePartId ?? null) : null,
      serviceTypeId: itemType === 'service' ? (item.serviceTypeId ?? null) : null,
      itemName: item.itemName.trim(),
      sku: item.sku?.trim() || null,
      hsn: item.hsn?.trim() || null,
      taxId: item.taxId ?? null,
      quantity: qty,
      unitMrp: Math.round(mrp * 100) / 100,
      discountType,
      discountValue: Math.round(rawDiscVal * 100) / 100,
      offerPrice,
      discountAmount: lineDiscountAmount,
      gstRate,
      taxableAmount,
      taxAmount,
      lineTotal,
    };
  });

  const grossProductTotal = lines.reduce((sum, l) => sum + l.lineTotal, 0);
  const grossSubtotalExcl = lines.reduce((sum, l) => sum + l.taxableAmount, 0);
  const discountBase = gstOption === 'Included' ? grossProductTotal : grossSubtotalExcl;

  let discountAmount = 0;
  if (billDiscountType === 'percent') {
    const safePct = Math.min(100, Math.max(0, Number(billDiscountValue) || 0));
    discountAmount = Math.round((discountBase * safePct) / 100);
  } else {
    const safeAmt = Math.max(0, Number(billDiscountValue) || 0);
    discountAmount = Math.min(discountBase, safeAmt);
  }

  const netProductValue = Math.max(0, discountBase - discountAmount);
  const discountRatio = discountBase > 0 ? netProductValue / discountBase : 1;

  let totalTaxable = 0;
  let totalGst = 0;
  for (const line of lines) {
    if (gstOption === 'Included') {
      const netLineTotal = line.lineTotal * discountRatio;
      const lineTaxable = line.gstRate > 0 ? netLineTotal / (1 + line.gstRate / 100) : netLineTotal;
      totalTaxable += lineTaxable;
      totalGst += netLineTotal - lineTaxable;
    } else {
      const lineTaxable = line.taxableAmount * discountRatio;
      totalTaxable += lineTaxable;
      totalGst += (lineTaxable * line.gstRate) / 100;
    }
  }

  const taxableAmount = Math.round(totalTaxable * 100) / 100;
  const taxAmount = Math.round(totalGst * 100) / 100;
  const grandTotal =
    gstOption === 'Included' ? Math.round(netProductValue) : Math.round(taxableAmount + taxAmount);

  return {
    lines,
    subtotalAmount: Math.round(discountBase * 100) / 100,
    discountAmount: Math.round(discountAmount * 100) / 100,
    taxableAmount,
    taxAmount,
    grandTotal,
  };
}

export type CreditNoteDetailResult = CreditNoteDetailDto;

const SORT_COLUMNS: Record<string, string> = {
  createdAt: 'cn.createdDate',
  issueDate: 'cn.issueDate',
  code: 'cn.code',
  grandTotal: 'cn.grandTotal',
  creditAmount: 'cn.creditAmount',
  customerName: 'cn.customerName',
};

@Service()
export class CreditNotesService {
  constructor(private readonly salesOrderRepository: SalesOrderRepository) {}

  private static async allocateNextCreditNoteCode(
    manager: EntityManager,
    organizationId: string,
    now: number,
  ): Promise<string> {
    const rows = (await manager.query(
      `
      INSERT INTO organization_code_sequences (
        organization_id, master_table, code_prefix, last_number, created_date, updated_date
      )
      VALUES ($1, $2, $3, 1, $4, $4)
      ON CONFLICT (organization_id, master_table)
      DO UPDATE SET
        last_number = organization_code_sequences.last_number + 1,
        code_prefix = EXCLUDED.code_prefix,
        updated_date = EXCLUDED.updated_date
      RETURNING code_prefix, last_number
      `,
      [organizationId, CREDIT_NOTE_TABLE, CREDIT_NOTE_CODE_PREFIX, now],
    )) as Array<{ code_prefix: string; last_number: number }>;

    const row = rows[0];
    const prefix = row?.code_prefix || CREDIT_NOTE_CODE_PREFIX;
    const seqNum = Number(row?.last_number || 1);
    return `${prefix}${String(seqNum).padStart(5, '0')}`;
  }

  public static async allocateNextCreditNotePaymentCode(
    manager: EntityManager,
    organizationId: string,
    now: number,
  ): Promise<string> {
    const rows = (await manager.query(
      `
      INSERT INTO organization_code_sequences (
        organization_id, master_table, code_prefix, last_number, created_date, updated_date
      )
      VALUES ($1, $2, $3, 1, $4, $4)
      ON CONFLICT (organization_id, master_table)
      DO UPDATE SET
        last_number = organization_code_sequences.last_number + 1,
        code_prefix = EXCLUDED.code_prefix,
        updated_date = EXCLUDED.updated_date
      RETURNING code_prefix, last_number
      `,
      [organizationId, CREDIT_NOTE_PAYMENT_TABLE, CREDIT_NOTE_PAYMENT_CODE_PREFIX, now],
    )) as Array<{ code_prefix: string; last_number: number }>;

    const row = rows[0];
    const prefix = row?.code_prefix || CREDIT_NOTE_PAYMENT_CODE_PREFIX;
    const seqNum = Number(row?.last_number || 1);
    return `${prefix}${String(seqNum).padStart(5, '0')}`;
  }

  public static async allocateNextRefundCode(
    manager: EntityManager,
    organizationId: string,
    now: number,
  ): Promise<string> {
    const rows = (await manager.query(
      `
      INSERT INTO organization_code_sequences (
        organization_id, master_table, code_prefix, last_number, created_date, updated_date
      )
      VALUES ($1, $2, $3, 1, $4, $4)
      ON CONFLICT (organization_id, master_table)
      DO UPDATE SET
        last_number = organization_code_sequences.last_number + 1,
        code_prefix = EXCLUDED.code_prefix,
        updated_date = EXCLUDED.updated_date
      RETURNING code_prefix, last_number
      `,
      [organizationId, CUSTOMER_REFUND_TABLE, CUSTOMER_REFUND_CODE_PREFIX, now],
    )) as Array<{ code_prefix: string; last_number: number }>;

    const row = rows[0];
    const prefix = row?.code_prefix || CUSTOMER_REFUND_CODE_PREFIX;
    const seqNum = Number(row?.last_number || 1);
    return `${prefix}${String(seqNum).padStart(5, '0')}`;
  }

  private static async getNextReceiptNumber(
    manager: EntityManager,
    organizationId: string,
    now: number,
  ): Promise<string> {
    const rows = (await manager.query(
      `
      INSERT INTO organization_code_sequences (
        organization_id, master_table, code_prefix, last_number, created_date, updated_date
      )
      VALUES ($1, $2, $3, 10001, $4, $4)
      ON CONFLICT (organization_id, master_table)
      DO UPDATE SET
        last_number = organization_code_sequences.last_number + 1,
        updated_date = EXCLUDED.updated_date
      RETURNING code_prefix, last_number
      `,
      [organizationId, 'payment_receipts', 'REC', now],
    )) as Array<{ code_prefix: string; last_number: number }>;

    const row = rows[0];
    return `${row?.code_prefix || 'REC'}-${Number(row?.last_number || 10001)}`;
  }

  private async resolveCustomer(
    scope: string,
    organizationId: string,
    customerId?: string | null,
  ): Promise<Customer | null> {
    if (!customerId) return null;
    const customer = await dbConfig.getRepository(Customer).findOne({
      where: isUuid(customerId)
        ? { customerId, organizationId, isDeleted: false }
        : { code: customerId, organizationId, isDeleted: false },
    });
    if (!customer) {
      throw new ApiError(scope, `Customer '${customerId}' not found in your organization`);
    }
    return customer;
  }

  private async resolvePaymentMode(
    scope: string,
    organizationId: string,
    paymentModeId?: string | null,
    paymentModeName?: string | null,
    manager?: EntityManager,
  ): Promise<{ paymentModeId: string | null; paymentMode: string | null }> {
    const pmRepo = (manager ?? dbConfig).getRepository(PaymentMode);
    if (paymentModeId) {
      const mode = await pmRepo.findOne({
        where: { paymentModeId, organizationId, isActive: true },
      });
      if (!mode) {
        throw new ApiError(scope, `Payment mode '${paymentModeId}' not found`);
      }
      return { paymentModeId: mode.paymentModeId, paymentMode: mode.name };
    }

    const trimmedName = paymentModeName?.trim();
    if (trimmedName) {
      const mode = await pmRepo
        .createQueryBuilder('pm')
        .where('pm.organizationId = :organizationId AND pm.isActive = true', { organizationId })
        .andWhere('(LOWER(pm.name) = LOWER(:val) OR LOWER(pm.code) = LOWER(:val))', { val: trimmedName })
        .getOne();
      return { paymentModeId: mode?.paymentModeId ?? null, paymentMode: mode?.name ?? trimmedName };
    }

    const defaultMode = await pmRepo.findOne({
      where: { organizationId, isActive: true, isDefault: true },
    });
    if (defaultMode) {
      return { paymentModeId: defaultMode.paymentModeId, paymentMode: defaultMode.name };
    }
    return { paymentModeId: null, paymentMode: null };
  }

  private async resolvePaymentModeWithFallback(
    manager: EntityManager,
    scope: string,
    organizationId: string,
    paymentModeId?: string | null,
    paymentModeName?: string | null,
  ): Promise<{ paymentModeId: string | null; paymentMode: string }> {
    const resolved = await this.resolvePaymentMode(
      scope,
      organizationId,
      paymentModeId,
      paymentModeName,
      manager,
    );
    if (resolved.paymentModeId) {
      return {
        paymentModeId: resolved.paymentModeId,
        paymentMode: resolved.paymentMode || paymentModeName?.trim() || 'Cash',
      };
    }

    const pmRepo = manager.getRepository(PaymentMode);
    const fallbackPm =
      (await pmRepo.findOne({ where: { organizationId, isActive: true, isDefault: true } })) ??
      (await pmRepo.findOne({ where: { organizationId, isActive: true } }));
    return {
      paymentModeId: fallbackPm?.paymentModeId ?? null,
      paymentMode: resolved.paymentMode || fallbackPm?.name || 'Cash',
    };
  }

  private async validateItemReferences(
    scope: string,
    organizationId: string,
    items: CreditNoteItemInput[],
  ): Promise<void> {
    const productIds = Array.from(new Set(items.map((i) => i.productId).filter((v): v is string => Boolean(v))));
    const spareIds = Array.from(new Set(items.map((i) => i.sparePartId).filter((v): v is string => Boolean(v))));
    const serviceIds = Array.from(new Set(items.map((i) => i.serviceTypeId).filter((v): v is string => Boolean(v))));
    const taxIds = Array.from(new Set(items.map((i) => i.taxId).filter((v): v is string => Boolean(v))));

    if (productIds.length > 0) {
      const count = await dbConfig.getRepository(Product).count({
        where: { organizationId, productId: In(productIds) },
      });
      if (count !== productIds.length) {
        throw new ApiError(scope, 'One or more referenced products do not exist in your organization');
      }
    }
    if (spareIds.length > 0) {
      const count = await dbConfig.getRepository(SparePart).count({
        where: { organizationId, sparePartId: In(spareIds) },
      });
      if (count !== spareIds.length) {
        throw new ApiError(scope, 'One or more referenced spare parts do not exist in your organization');
      }
    }
    if (serviceIds.length > 0) {
      const count = await dbConfig.getRepository(ServiceType).count({
        where: { organizationId, serviceTypeId: In(serviceIds) },
      });
      if (count !== serviceIds.length) {
        throw new ApiError(scope, 'One or more referenced service types do not exist in your organization');
      }
    }
    if (taxIds.length > 0) {
      const count = await dbConfig.getRepository(Tax).count({
        where: { organizationId, taxId: In(taxIds) },
      });
      if (count !== taxIds.length) {
        throw new ApiError(scope, 'One or more referenced taxes do not exist in your organization');
      }
    }
  }

  private toItemDto(item: CreditNoteItem): CreditNoteItemDto {
    return {
      id: item.creditNoteItemId,
      creditNoteItemId: item.creditNoteItemId,
      lineNo: item.lineNo,
      itemType: (item.itemType as CreditNoteItemType) || 'product',
      productId: item.productId,
      sparePartId: item.sparePartId,
      serviceTypeId: item.serviceTypeId,
      itemName: item.itemName,
      sku: item.sku,
      hsn: item.hsn,
      taxId: item.taxId,
      quantity: item.quantity,
      unitMrp: Number(item.unitMrp),
      discountType: (item.discountType as CreditNoteDiscountType) || 'amount',
      discountValue: Number(item.discountValue),
      offerPrice: Number(item.offerPrice),
      discountAmount: Number(item.discountAmount),
      gstRate: Number(item.gstRate),
      taxableAmount: Number(item.taxableAmount),
      taxAmount: Number(item.taxAmount),
      lineTotal: Number(item.lineTotal),
    };
  }

  private toRefundDto(row: CustomerRefund): CustomerRefundDto {
    return {
      refundId: row.refundId,
      code: row.code,
      customerId: row.customerId,
      refundSource: row.refundSource === 'advance_payment' ? 'advance_payment' : 'credit_note',
      creditNoteId: row.creditNoteId,
      requestedAmount: Number(row.requestedAmount || 0),
      refundAmount: Number(row.refundAmount || 0),
      retainedToAdvanceAmount: Number(row.retainedToAdvanceAmount || 0),
      unsettledBalanceSnapshot: Number(row.unsettledBalanceSnapshot || 0),
      eligibleBefore: Number(row.eligibleBefore || 0),
      eligibleAfter: Number(row.eligibleAfter || 0),
      paymentModeId: row.paymentModeId,
      paymentMode: row.paymentMode,
      referenceNo: row.referenceNo,
      refundDate: row.refundDate,
      notes: row.notes,
      status: row.status,
      createdDate: row.createdDate,
    };
  }

  private toHeaderDto(
    header: CreditNote,
    items: CreditNoteItem[] = [],
    customerProductDetails: LinkedCustomerProductDto | null = null,
    refundHistory?: CustomerRefundDto[],
    payments?: CreditNotePaymentDto[],
  ): CreditNoteDto {
    const noteType: CreditNoteType = header.noteType === 'direct' ? 'direct' : 'product';
    const names = items.map((i) => i.itemName).filter(Boolean);
    const itemsSummary =
      names.length > 0
        ? names.join(', ')
        : noteType === 'direct'
          ? header.description?.trim() || header.reason || 'Direct Amount Advance'
          : 'Credit Note';
    const grandTotalPaise = toPaise(Number(header.grandTotal || 0));
    const creditAmountPaise = toPaise(Number(header.creditAmount || 0));
    const remainingUnsettledAmount =
      noteType === 'product' && header.status !== 'Invoiced' && header.status !== 'Cancelled'
        ? fromPaise(Math.max(0, grandTotalPaise - creditAmountPaise))
        : 0;

    return {
      id: header.creditNoteId,
      creditNoteId: header.creditNoteId,
      organizationId: header.organizationId,
      code: header.code,
      noteType,
      customerId: header.customerId,
      customerName: header.customerName,
      customerPhone: header.customerPhone,
      customerEmail: header.customerEmail,
      customerCity: header.customerCity,
      customerGstin: header.customerGstin,
      customerAddress: header.customerAddress,
      customerProductId: header.customerProductId ?? null,
      sourceSalesOrderId: header.sourceSalesOrderId ?? null,
      customerProductDetails,
      issueDate: header.issueDate,
      reason: header.reason,
      description: header.description ?? null,
      status: header.status as CreditNoteStatus,
      refundStatus: (header.refundStatus as CreditNoteRefundStatus) || 'None',
      gstOption: (header.gstOption as CreditNoteGstOption) || 'Included',
      subtotalAmount: Number(header.subtotalAmount),
      billDiscountType: (header.billDiscountType as CreditNoteDiscountType) || 'amount',
      billDiscountValue: Number(header.billDiscountValue),
      discountAmount: Number(header.discountAmount),
      taxableAmount: Number(header.taxableAmount),
      taxAmount: Number(header.taxAmount),
      grandTotal: Number(header.grandTotal),
      creditAmount: Number(header.creditAmount),
      adjustedAmount: Number(header.adjustedAmount),
      remainingCredit: Number(header.remainingCredit),
      refundedAmount: Number(header.refundedAmount || 0),
      retainedAdvanceAmount: Number(header.retainedAdvanceAmount || 0),
      availableRefundableBalance: Number(header.remainingCredit || 0),
      remainingUnsettledAmount,
      balancePayable: Number(header.balancePayable),
      paymentModeId: header.paymentModeId,
      paymentMode: header.paymentMode,
      referenceNo: header.referenceNo,
      paymentTransactionId: header.paymentTransactionId,
      convertedSalesOrderId: header.convertedSalesOrderId,
      convertedInvoiceId: header.convertedInvoiceId,
      convertedInvoiceNumber: header.convertedInvoiceNumber,
      convertedDate: header.convertedDate,
      notes: header.notes,
      itemsSummary,
      itemsCount: items.length,
      createdDate: header.createdDate,
      updatedDate: header.updatedDate,
      ...(payments !== undefined ? { payments } : {}),
      ...(refundHistory !== undefined ? { refundHistory } : {}),
    };
  }

  private toPaymentDto(row: CreditNotePayment): CreditNotePaymentDto {
    return {
      paymentId: row.paymentId,
      creditNoteId: row.creditNoteId,
      receiptNumber: row.receiptNumber,
      amount: Number(row.amount || 0),
      paymentModeId: row.paymentModeId ?? null,
      paymentMode: row.paymentMode || 'Cash',
      referenceNo: row.referenceNo ?? null,
      paymentDate: Number(row.paymentDate || row.createdDate),
      notes: row.notes ?? null,
      createdDate: Number(row.createdDate),
    };
  }

  private async loadPaymentsMap(
    organizationId: string,
    creditNoteIds: string[],
  ): Promise<Map<string, CreditNotePaymentDto[]>> {
    const map = new Map<string, CreditNotePaymentDto[]>();
    if (creditNoteIds.length === 0) return map;

    const rows = await dbConfig.getRepository(CreditNotePayment).find({
      where: { organizationId, creditNoteId: In(creditNoteIds), isDeleted: false },
      order: { paymentDate: 'ASC', createdDate: 'ASC' },
    });
    for (const row of rows) {
      const existing = map.get(row.creditNoteId) ?? [];
      existing.push(this.toPaymentDto(row));
      map.set(row.creditNoteId, existing);
    }
    return map;
  }

  private async loadCustomerProductsMap(
    organizationId: string,
    customerProductIds: Array<string | null | undefined>,
  ): Promise<Map<string, LinkedCustomerProductDto>> {
    const map = new Map<string, LinkedCustomerProductDto>();
    const ids = Array.from(new Set(customerProductIds.filter((id): id is string => Boolean(id))));
    if (ids.length === 0) return map;

    const rows = await dbConfig.getRepository(CustomerProduct).find({
      where: { organizationId, customerProductId: In(ids), isDeleted: false },
    });
    for (const row of rows) {
      map.set(row.customerProductId, {
        customerProductId: row.customerProductId,
        productName: row.productName,
        brand: row.brand,
        modelName: row.modelName,
        serialNumber: row.serialNumber,
        invoiceNumber: row.invoiceNumber,
        salesOrderId: row.salesOrderId,
      });
    }
    return map;
  }

  private async loadRefundsMap(
    organizationId: string,
    creditNoteIds: string[],
  ): Promise<Map<string, CustomerRefundDto[]>> {
    const map = new Map<string, CustomerRefundDto[]>();
    if (creditNoteIds.length === 0) return map;

    const directRefunds = await dbConfig.getRepository(CustomerRefund).find({
      where: { organizationId, creditNoteId: In(creditNoteIds), isDeleted: false },
      order: { refundDate: 'DESC', createdDate: 'DESC' },
    });
    for (const row of directRefunds) {
      if (!row.creditNoteId) continue;
      const existing = map.get(row.creditNoteId) ?? [];
      existing.push(this.toRefundDto(row));
      map.set(row.creditNoteId, existing);
    }
    return map;
  }

  private async loadItemsMap(
    organizationId: string,
    creditNoteIds: string[],
  ): Promise<Map<string, CreditNoteItem[]>> {
    const map = new Map<string, CreditNoteItem[]>();
    if (creditNoteIds.length === 0) return map;

    const rows = await dbConfig.getRepository(CreditNoteItem).find({
      where: { organizationId, creditNoteId: In(creditNoteIds) },
      order: { lineNo: 'ASC' },
    });
    for (const row of rows) {
      const existing = map.get(row.creditNoteId) ?? [];
      existing.push(row);
      map.set(row.creditNoteId, existing);
    }
    return map;
  }

  private async findByIdOrCode(
    scope: string,
    organizationId: string,
    idOrCode: string,
    manager?: EntityManager,
    lock = false,
  ): Promise<CreditNote> {
    const repo = (manager ?? dbConfig).getRepository(CreditNote);
    const qb = repo
      .createQueryBuilder('cn')
      .where('cn.organizationId = :organizationId AND cn.isDeleted = false', { organizationId });

    if (isUuid(idOrCode)) {
      qb.andWhere('cn.creditNoteId = :idOrCode', { idOrCode });
    } else {
      qb.andWhere('LOWER(cn.code) = LOWER(:idOrCode)', { idOrCode: idOrCode.trim() });
    }

    if (lock && manager) {
      qb.setLock('pessimistic_write');
    }

    const found = await qb.getOne();
    if (!found) {
      throw new ApiError(scope, `Credit note '${idOrCode}' not found`);
    }
    return found;
  }

  async list(filter: CreditNoteListFilter): Promise<CreditNoteListResult> {
    const qb = dbConfig
      .getRepository(CreditNote)
      .createQueryBuilder('cn')
      .where('cn.organizationId = :organizationId AND cn.isDeleted = false', {
        organizationId: filter.organizationId,
      });

    if (filter.customerId) {
      qb.andWhere('cn.customerId = :customerId', { customerId: filter.customerId });
    }

    if (filter.status) {
      qb.andWhere('cn.status = :status', { status: filter.status });
    } else if (filter.tab === 'advance') {
      qb.andWhere("cn.status IN ('Draft', 'Issued', 'Partially Refunded')");
    } else if (filter.tab === 'invoiced') {
      qb.andWhere("cn.status IN ('Invoiced', 'Adjusted', 'Refunded', 'Refund Issued', 'Partially Settled')");
    }

    if (filter.search?.trim()) {
      const q = `%${filter.search.trim().toLowerCase()}%`;
      qb.andWhere(
        '(LOWER(cn.code) LIKE :q OR LOWER(cn.customerName) LIKE :q OR LOWER(COALESCE(cn.customerPhone, \'\')) LIKE :q)',
        { q },
      );
    }

    if (filter.issueDateFrom !== undefined) {
      qb.andWhere('cn.issueDate >= :issueDateFrom', { issueDateFrom: filter.issueDateFrom });
    }
    if (filter.issueDateTo !== undefined) {
      qb.andWhere('cn.issueDate <= :issueDateTo', { issueDateTo: filter.issueDateTo });
    }

    const sortCol = SORT_COLUMNS[filter.sortBy] ?? 'cn.createdDate';
    const sortDir = filter.sortOrder.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    const [rows, total] = await qb
      .orderBy(sortCol, sortDir)
      .skip((filter.page - 1) * filter.limit)
      .take(filter.limit)
      .getManyAndCount();

    const [itemsMap, customerProductsMap, refundsMap] = await Promise.all([
      this.loadItemsMap(
        filter.organizationId,
        rows.map((r) => r.creditNoteId),
      ),
      this.loadCustomerProductsMap(
        filter.organizationId,
        rows.map((r) => r.customerProductId),
      ),
      this.loadRefundsMap(
        filter.organizationId,
        rows.map((r) => r.creditNoteId),
      ),
    ]);

    return {
      totalPages: total === 0 ? 0 : Math.ceil(total / filter.limit),
      totalElements: total,
      pageOffset: filter.page,
      pageSize: filter.limit,
      data: rows.map((row) =>
        this.toHeaderDto(
          row,
          itemsMap.get(row.creditNoteId) ?? [],
          row.customerProductId ? customerProductsMap.get(row.customerProductId) ?? null : null,
          refundsMap.get(row.creditNoteId) ?? [],
        ),
      ),
    };
  }

  async stats(organizationId: string): Promise<CreditNoteStatsDto> {
    const raw = await dbConfig
      .getRepository(CreditNote)
      .createQueryBuilder('cn')
      .select('COUNT(*)', 'totalNotes')
      .addSelect("SUM(CASE WHEN cn.status = 'Draft' THEN 1 ELSE 0 END)", 'draftCount')
      .addSelect("SUM(CASE WHEN cn.status = 'Issued' THEN 1 ELSE 0 END)", 'issuedCount')
      .addSelect("SUM(CASE WHEN cn.status = 'Adjusted' THEN 1 ELSE 0 END)", 'adjustedCount')
      .addSelect("SUM(CASE WHEN cn.status = 'Partially Refunded' THEN 1 ELSE 0 END)", 'partiallyRefundedCount')
      .addSelect("SUM(CASE WHEN cn.status IN ('Refunded', 'Refund Issued') THEN 1 ELSE 0 END)", 'refundedCount')
      .addSelect("SUM(CASE WHEN cn.status = 'Partially Settled' THEN 1 ELSE 0 END)", 'partiallySettledCount')
      .addSelect("SUM(CASE WHEN cn.status = 'Invoiced' THEN 1 ELSE 0 END)", 'invoicedCount')
      .addSelect("SUM(CASE WHEN cn.status = 'Cancelled' THEN 1 ELSE 0 END)", 'cancelledCount')
      .addSelect(
        "COALESCE(SUM(CASE WHEN cn.status <> 'Cancelled' THEN cn.grand_total ELSE 0 END), 0)",
        'totalOrderValue',
      )
      .addSelect(
        "COALESCE(SUM(CASE WHEN cn.status IN ('Issued', 'Adjusted', 'Partially Refunded') THEN cn.remaining_credit ELSE 0 END), 0)",
        'totalAdvanceHeld',
      )
      .addSelect(
        "COALESCE(SUM(CASE WHEN cn.status IN ('Invoiced', 'Adjusted', 'Partially Settled') THEN cn.adjusted_amount ELSE 0 END), 0)",
        'totalAdjustedToInvoice',
      )
      .addSelect('COALESCE(SUM(cn.refunded_amount), 0)', 'totalRefundedAmount')
      .addSelect(
        "COALESCE(SUM(CASE WHEN cn.note_type = 'product' AND cn.status NOT IN ('Invoiced', 'Cancelled') THEN GREATEST(0, cn.grand_total - cn.credit_amount) ELSE 0 END), 0)",
        'totalUnsettledAmount',
      )
      .where('cn.organizationId = :organizationId AND cn.isDeleted = false', { organizationId })
      .getRawOne<Record<string, string | null>>();

    const draftCount = Number(raw?.draftCount ?? 0);
    const issuedCount = Number(raw?.issuedCount ?? 0);
    const adjustedCount = Number(raw?.adjustedCount ?? 0);
    const partiallyRefundedCount = Number(raw?.partiallyRefundedCount ?? 0);
    const refundedCount = Number(raw?.refundedCount ?? 0);
    const partiallySettledCount = Number(raw?.partiallySettledCount ?? 0);
    const invoicedCount = Number(raw?.invoicedCount ?? 0);
    const cancelledCount = Number(raw?.cancelledCount ?? 0);

    return {
      totalNotes: Number(raw?.totalNotes ?? 0),
      draftCount,
      issuedCount,
      adjustedCount,
      partiallyRefundedCount,
      refundedCount,
      partiallySettledCount,
      invoicedCount,
      cancelledCount,
      pendingConversionCount: issuedCount + partiallyRefundedCount,
      invoicedOrAdjustedCount: adjustedCount + invoicedCount,
      totalOrderValue: Number(raw?.totalOrderValue ?? 0),
      totalAdvanceHeld: Number(raw?.totalAdvanceHeld ?? 0),
      totalAdjustedToInvoice: Number(raw?.totalAdjustedToInvoice ?? 0),
      totalRefundedAmount: Number(raw?.totalRefundedAmount ?? 0),
      totalUnsettledAmount: Number(raw?.totalUnsettledAmount ?? 0),
    };
  }

  async getById(idOrCode: string, organizationId: string): Promise<CreditNoteDetailDto> {
    const scope = 'CreditNotes.getById';
    const header = await this.findByIdOrCode(scope, organizationId, idOrCode);
    const [items, customerProductsMap, refundsMap, paymentsMap] = await Promise.all([
      dbConfig.getRepository(CreditNoteItem).find({
        where: { organizationId, creditNoteId: header.creditNoteId },
        order: { lineNo: 'ASC' },
      }),
      this.loadCustomerProductsMap(organizationId, [header.customerProductId]),
      this.loadRefundsMap(organizationId, [header.creditNoteId]),
      this.loadPaymentsMap(organizationId, [header.creditNoteId]),
    ]);
    return {
      ...this.toHeaderDto(
        header,
        items,
        header.customerProductId ? customerProductsMap.get(header.customerProductId) ?? null : null,
        refundsMap.get(header.creditNoteId) ?? [],
        paymentsMap.get(header.creditNoteId) ?? [],
      ),
      items: items.map((i) => this.toItemDto(i)),
    };
  }

  async getByCustomer(customerIdOrCode: string, organizationId: string): Promise<CustomerCreditNotesResponse> {
    let targetCustomerId = customerIdOrCode.trim();
    if (!isUuid(targetCustomerId)) {
      const found = await dbConfig.getRepository(Customer).findOne({
        where: { code: targetCustomerId, organizationId },
      });
      if (!found) {
        return {
          customerId: customerIdOrCode,
          summary: {
            totalCreditNotes: 0,
            productNotesCount: 0,
            directNotesCount: 0,
            activeCreditNotesCount: 0,
            draftCount: 0,
            invoicedCount: 0,
            adjustedCount: 0,
            totalOrderValue: 0,
            totalCreditAmount: 0,
            availableCreditAmount: 0,
            adjustedCreditAmount: 0,
            totalRefundedAmount: 0,
            totalRetainedAdvanceAmount: 0,
            totalUnsettledAmount: 0,
          },
          creditNotes: [],
        };
      }
      targetCustomerId = found.customerId;
    }

    const rows = await dbConfig.getRepository(CreditNote).find({
      where: { organizationId, customerId: targetCustomerId, isDeleted: false },
      order: { issueDate: 'DESC', createdDate: 'DESC' },
    });

    const cnIds = rows.map((r) => r.creditNoteId);
    const [itemsMap, customerProductsMap, refundsMap] = await Promise.all([
      this.loadItemsMap(organizationId, cnIds),
      this.loadCustomerProductsMap(
        organizationId,
        rows.map((r) => r.customerProductId),
      ),
      this.loadRefundsMap(organizationId, cnIds),
    ]);

    let productNotesCount = 0;
    let directNotesCount = 0;
    let activeCreditNotesCount = 0;
    let draftCount = 0;
    let invoicedCount = 0;
    let adjustedCount = 0;
    let totalOrderPaise = 0;
    let totalCreditPaise = 0;
    let availableCreditPaise = 0;
    let adjustedCreditPaise = 0;
    let totalRefundedPaise = 0;
    let totalRetainedAdvancePaise = 0;
    let totalUnsettledPaise = 0;

    const dtos = rows.map((row) => {
      const noteType = row.noteType === 'direct' ? 'direct' : 'product';
      if (noteType === 'direct') directNotesCount += 1;
      else productNotesCount += 1;

      if (row.status === 'Draft') draftCount += 1;
      if (row.status === 'Invoiced') invoicedCount += 1;
      if (row.status === 'Adjusted') adjustedCount += 1;

      if (row.status !== 'Cancelled' && row.status !== 'Draft') {
        totalOrderPaise += toPaise(Number(row.grandTotal || 0));
        totalCreditPaise += toPaise(Number(row.creditAmount || 0));
        adjustedCreditPaise += toPaise(Number(row.adjustedAmount || 0));
        totalRefundedPaise += toPaise(Number(row.refundedAmount || 0));
        totalRetainedAdvancePaise += toPaise(Number(row.retainedAdvanceAmount || 0));
        if (noteType === 'product' && row.status !== 'Invoiced') {
          totalUnsettledPaise += Math.max(
            0,
            toPaise(Number(row.grandTotal || 0)) - toPaise(Number(row.creditAmount || 0)),
          );
        }
      }

      if (
        (row.status === 'Issued' || row.status === 'Adjusted' || row.status === 'Partially Refunded') &&
        Number(row.remainingCredit || 0) > 0
      ) {
        activeCreditNotesCount += 1;
        availableCreditPaise += toPaise(Number(row.remainingCredit || 0));
      }

      const rowItems = itemsMap.get(row.creditNoteId) ?? [];
      return {
        ...this.toHeaderDto(
          row,
          rowItems,
          row.customerProductId ? customerProductsMap.get(row.customerProductId) ?? null : null,
          refundsMap.get(row.creditNoteId) ?? [],
        ),
        items: rowItems.map((i) => this.toItemDto(i)),
      };
    });

    return {
      customerId: targetCustomerId,
      summary: {
        totalCreditNotes: rows.length,
        productNotesCount,
        directNotesCount,
        activeCreditNotesCount,
        draftCount,
        invoicedCount,
        adjustedCount,
        totalOrderValue: fromPaise(totalOrderPaise),
        totalCreditAmount: fromPaise(totalCreditPaise),
        availableCreditAmount: fromPaise(availableCreditPaise),
        adjustedCreditAmount: fromPaise(adjustedCreditPaise),
        totalRefundedAmount: fromPaise(totalRefundedPaise),
        totalRetainedAdvanceAmount: fromPaise(totalRetainedAdvancePaise),
        totalUnsettledAmount: fromPaise(totalUnsettledPaise),
      },
      creditNotes: dtos,
    };
  }

  async create(
    input: CreateCreditNoteInput,
    organizationId: string,
    userId: string | null,
  ): Promise<CreditNoteDetailDto> {
    const scope = 'CreditNotes.create';
    const now = unixSeconds();

    const noteType: CreditNoteType = input.noteType === 'direct' ? 'direct' : 'product';
    const inputItems = Array.isArray(input.items) ? input.items : [];
    if (noteType === 'product' && inputItems.length === 0) {
      throw new ApiError(scope, 'At least one product or service line item is required for Product-Based Credit Notes');
    }

    const customer = await this.resolveCustomer(scope, organizationId, input.customerId);
    let linkedProduct: CustomerProduct | null = null;
    if (noteType === 'product' && input.customerProductId) {
      linkedProduct = await dbConfig.getRepository(CustomerProduct).findOne({
        where: { organizationId, customerProductId: input.customerProductId, isDeleted: false },
      });
      if (!linkedProduct) {
        throw new ApiError(scope, 'Selected customer product does not exist in your organization');
      }
    }

    const resolvedMode = await this.resolvePaymentMode(
      scope,
      organizationId,
      input.paymentModeId,
      input.paymentMode,
    );
    if (noteType === 'product' && inputItems.length > 0) {
      await this.validateItemReferences(scope, organizationId, inputItems);
    }

    const gstOption: CreditNoteGstOption = input.gstOption === 'Excluded' ? 'Excluded' : 'Included';
    const billDiscountType: CreditNoteDiscountType =
      input.billDiscountType === 'percent' ? 'percent' : 'amount';
    const billDiscountValue = Math.max(0, Number(input.billDiscountValue) || 0);

    const creditPaise = toPaise(Number(input.creditAmount) || 0);
    const totals: ComputedCreditNoteTotals =
      noteType === 'direct'
        ? {
            lines: [],
            subtotalAmount: fromPaise(creditPaise),
            discountAmount: 0,
            taxableAmount: fromPaise(creditPaise),
            taxAmount: 0,
            grandTotal: fromPaise(creditPaise),
          }
        : computeCreditNoteTotals(inputItems, gstOption, billDiscountType, billDiscountValue);

    const grandTotalPaise = toPaise(totals.grandTotal);
    const status: 'Draft' | 'Issued' = input.status === 'Draft' ? 'Draft' : 'Issued';

    if (noteType === 'product' && creditPaise > grandTotalPaise) {
      throw new ApiError(scope, 'Credit / Advance amount cannot exceed the order grand total');
    }
    if (status === 'Issued' && creditPaise <= 0) {
      throw new ApiError(scope, 'Credit / Advance amount must be greater than 0 when issuing a credit note');
    }
    if (status === 'Issued' && !customer) {
      throw new ApiError(scope, ISSUE_REQUIRES_CUSTOMER_MESSAGE);
    }

    const creditAmount = fromPaise(creditPaise);
    const balancePayable = noteType === 'direct' ? 0 : fromPaise(Math.max(0, grandTotalPaise - creditPaise));
    const remainingCredit = status === 'Issued' ? creditAmount : 0;
    const issueDate = parseEpochSeconds(input.issueDate, now);

    const createdId = await dbConfig.transaction(async (manager) => {
      const code = await CreditNotesService.allocateNextCreditNoteCode(manager, organizationId, now);
      const header = await manager.getRepository(CreditNote).save(
        manager.getRepository(CreditNote).create({
          organizationId,
          code,
          noteType,
          customerId: customer?.customerId ?? null,
          customerName: input.customerName.trim() || customer?.name || 'Customer',
          customerPhone: input.customerPhone?.trim() || customer?.phone || null,
          customerEmail: input.customerEmail?.trim() || customer?.email || null,
          customerCity: input.customerCity?.trim() || customer?.city || null,
          customerGstin: input.customerGstin?.trim() || customer?.gstin || null,
          customerAddress: input.customerAddress?.trim() || customer?.address || null,
          customerProductId: noteType === 'product' ? (linkedProduct?.customerProductId ?? input.customerProductId ?? null) : null,
          sourceSalesOrderId: noteType === 'product' ? (input.sourceSalesOrderId ?? linkedProduct?.salesOrderId ?? null) : null,
          issueDate,
          reason: input.reason.trim(),
          description: input.description?.trim() || null,
          status,
          refundStatus: 'None',
          gstOption,
          subtotalAmount: totals.subtotalAmount,
          billDiscountType,
          billDiscountValue,
          discountAmount: totals.discountAmount,
          taxableAmount: totals.taxableAmount,
          taxAmount: totals.taxAmount,
          grandTotal: totals.grandTotal,
          creditAmount,
          adjustedAmount: 0,
          remainingCredit,
          refundedAmount: 0,
          retainedAdvanceAmount: 0,
          balancePayable,
          paymentModeId: resolvedMode.paymentModeId,
          paymentMode: resolvedMode.paymentMode,
          referenceNo: input.referenceNo?.trim() || null,
          paymentTransactionId: null,
          convertedSalesOrderId: null,
          convertedInvoiceId: null,
          convertedInvoiceNumber: null,
          convertedDate: null,
          notes: input.notes?.trim() || null,
          isDeleted: false,
          createdDate: now,
          updatedDate: now,
          createdBy: isUuid(userId) ? userId : null,
          updatedBy: isUuid(userId) ? userId : null,
        }),
      );

      if (totals.lines.length > 0) {
        await manager.getRepository(CreditNoteItem).insert(
          totals.lines.map((line) => ({
            organizationId,
            creditNoteId: header.creditNoteId,
            lineNo: line.lineNo,
            itemType: line.itemType,
            productId: line.productId,
            sparePartId: line.sparePartId,
            serviceTypeId: line.serviceTypeId,
            customerProductId: linkedProduct?.customerProductId ?? null,
            itemName: line.itemName,
            sku: line.sku,
            hsn: line.hsn,
            taxId: line.taxId,
            quantity: line.quantity,
            unitMrp: line.unitMrp,
            discountType: line.discountType,
            discountValue: line.discountValue,
            offerPrice: line.offerPrice,
            discountAmount: line.discountAmount,
            gstRate: line.gstRate,
            taxableAmount: line.taxableAmount,
            taxAmount: line.taxAmount,
            lineTotal: line.lineTotal,
            createdDate: now,
            updatedDate: now,
          })),
        );
      }

      if (status === 'Issued' && creditPaise > 0) {
        const payReceipt = await CreditNotesService.allocateNextCreditNotePaymentCode(
          manager,
          organizationId,
          now,
        );
        await manager.getRepository(CreditNotePayment).save(
          manager.getRepository(CreditNotePayment).create({
            organizationId,
            creditNoteId: header.creditNoteId,
            receiptNumber: payReceipt,
            amount: creditAmount,
            paymentModeId: resolvedMode.paymentModeId,
            paymentMode: resolvedMode.paymentMode || 'Cash',
            referenceNo: input.referenceNo?.trim() || null,
            paymentDate: issueDate % 86400 !== 0 ? issueDate : now,
            notes: input.notes?.trim() || input.reason.trim() || 'Initial deposit',
            isDeleted: false,
            createdBy: isUuid(userId) ? userId : null,
            createdDate: now,
            updatedBy: isUuid(userId) ? userId : null,
            updatedDate: now,
          }),
        );
      }

      return header.creditNoteId;
    });

    return this.getById(createdId, organizationId);
  }

  async update(
    idOrCode: string,
    input: UpdateCreditNoteInput,
    organizationId: string,
    userId: string | null,
  ): Promise<CreditNoteDetailDto> {
    const scope = 'CreditNotes.update';
    const now = unixSeconds();

    const updatedId = await dbConfig.transaction(async (manager) => {
      const existing = await this.findByIdOrCode(scope, organizationId, idOrCode, manager, true);
      if (
        existing.status === 'Invoiced' ||
        existing.status === 'Cancelled' ||
        existing.status === 'Refunded' ||
        existing.status === 'Refund Issued' ||
        existing.status === 'Partially Settled' ||
        existing.status === 'Partially Refunded' ||
        toPaise(Number(existing.refundedAmount || 0)) > 0 ||
        toPaise(Number(existing.retainedAdvanceAmount || 0)) > 0
      ) {
        throw new ApiError(scope, `Credit note in '${existing.status}' status cannot be edited`);
      }
      const previousStatus = existing.status as CreditNoteStatus;
      const previousCustomerId = existing.customerId ?? null;

      const nextNoteType: CreditNoteType =
        input.noteType ?? (existing.noteType === 'direct' ? 'direct' : 'product');
      existing.noteType = nextNoteType;
      if (input.description !== undefined) existing.description = input.description?.trim() || null;
      if (nextNoteType === 'direct') {
        existing.customerProductId = null;
        existing.sourceSalesOrderId = null;
      } else if (input.customerProductId !== undefined) {
        existing.customerProductId = input.customerProductId ?? null;
        if (input.sourceSalesOrderId !== undefined) {
          existing.sourceSalesOrderId = input.sourceSalesOrderId ?? null;
        }
      }

      if (input.customerId !== undefined) {
        const cust = await this.resolveCustomer(scope, organizationId, input.customerId);
        existing.customerId = cust?.customerId ?? null;
      }
      if (input.customerName !== undefined) existing.customerName = input.customerName.trim();
      if (input.customerPhone !== undefined) existing.customerPhone = input.customerPhone?.trim() || null;
      if (input.customerEmail !== undefined) existing.customerEmail = input.customerEmail?.trim() || null;
      if (input.customerCity !== undefined) existing.customerCity = input.customerCity?.trim() || null;
      if (input.customerGstin !== undefined) existing.customerGstin = input.customerGstin?.trim() || null;
      if (input.customerAddress !== undefined) existing.customerAddress = input.customerAddress?.trim() || null;
      if (input.issueDate !== undefined && input.issueDate !== null) {
        existing.issueDate = parseEpochSeconds(input.issueDate, existing.issueDate);
      }
      if (input.reason !== undefined) existing.reason = input.reason.trim();
      if (input.referenceNo !== undefined) existing.referenceNo = input.referenceNo?.trim() || null;
      if (input.notes !== undefined) existing.notes = input.notes?.trim() || null;

      if (input.paymentModeId !== undefined || input.paymentMode !== undefined) {
        const resolved = await this.resolvePaymentMode(
          scope,
          organizationId,
          input.paymentModeId,
          input.paymentMode,
        );
        existing.paymentModeId = resolved.paymentModeId;
        existing.paymentMode = resolved.paymentMode;
      }

      const existingItems = await manager.getRepository(CreditNoteItem).find({
        where: { organizationId, creditNoteId: existing.creditNoteId },
        order: { lineNo: 'ASC' },
      });

      const gstOption: CreditNoteGstOption =
        input.gstOption ?? ((existing.gstOption as CreditNoteGstOption) || 'Included');
      const billDiscountType: CreditNoteDiscountType =
        input.billDiscountType ?? ((existing.billDiscountType as CreditNoteDiscountType) || 'amount');
      const billDiscountValue =
        input.billDiscountValue !== undefined
          ? Math.max(0, Number(input.billDiscountValue) || 0)
          : Number(existing.billDiscountValue || 0);

      if (input.items && input.items.length > 0) {
        await this.validateItemReferences(scope, organizationId, input.items);
      }

      const sourceItems: CreditNoteItemInput[] =
        nextNoteType === 'direct'
          ? []
          : input.items ??
            existingItems.map((it) => ({
              itemType: (it.itemType as CreditNoteItemType) || 'product',
              productId: it.productId,
              sparePartId: it.sparePartId,
              serviceTypeId: it.serviceTypeId,
              itemName: it.itemName,
              sku: it.sku,
              hsn: it.hsn,
              taxId: it.taxId,
              quantity: it.quantity,
              unitMrp: Number(it.unitMrp),
              discountType: (it.discountType as CreditNoteDiscountType) || 'amount',
              discountValue: Number(it.discountValue),
              offerPrice: Number(it.offerPrice),
              gstRate: Number(it.gstRate),
            }));

      if (nextNoteType === 'product' && sourceItems.length === 0) {
        throw new ApiError(scope, 'At least one line item is required for Product-Based Credit Notes');
      }

      const nextCreditPaise = toPaise(
        input.creditAmount !== undefined ? Number(input.creditAmount) : Number(existing.creditAmount),
      );
      const totals: ComputedCreditNoteTotals =
        nextNoteType === 'direct'
          ? {
              lines: [],
              subtotalAmount: fromPaise(nextCreditPaise),
              discountAmount: 0,
              taxableAmount: fromPaise(nextCreditPaise),
              taxAmount: 0,
              grandTotal: fromPaise(nextCreditPaise),
            }
          : computeCreditNoteTotals(sourceItems, gstOption, billDiscountType, billDiscountValue);

      existing.gstOption = gstOption;
      existing.billDiscountType = billDiscountType;
      existing.billDiscountValue = billDiscountValue;
      existing.subtotalAmount = totals.subtotalAmount;
      existing.discountAmount = totals.discountAmount;
      existing.taxableAmount = totals.taxableAmount;
      existing.taxAmount = totals.taxAmount;
      existing.grandTotal = totals.grandTotal;

      let nextStatus = input.status ?? (existing.status as CreditNoteStatus);
      const adjustedPaise = toPaise(Number(existing.adjustedAmount || 0));
      const grandTotalPaise = toPaise(totals.grandTotal);

      if (nextCreditPaise < adjustedPaise) {
        throw new ApiError(scope, 'Credit amount cannot be less than already adjusted credit amount');
      }
      if (nextNoteType === 'product' && nextCreditPaise > grandTotalPaise) {
        throw new ApiError(scope, 'Credit / Advance amount cannot exceed grand total');
      }
      if (adjustedPaise > 0 && (nextStatus === 'Draft' || nextStatus === 'Cancelled')) {
        throw new ApiError(scope, 'Credit note with adjusted amounts cannot transition to Draft or Cancelled');
      }
      if (adjustedPaise > 0 && nextCreditPaise === adjustedPaise) {
        nextStatus = 'Adjusted';
      }
      if (nextStatus === 'Issued' && nextCreditPaise <= 0) {
        throw new ApiError(scope, 'Credit / Advance amount must be greater than 0 when issuing');
      }
      // An Issued note must be linked to a customer. Only enforced when the note is
      // being issued now or its customer link is being removed, so older Issued
      // notes that were saved without a customer can still be edited.
      if (
        nextStatus === 'Issued' &&
        !existing.customerId &&
        (previousStatus !== 'Issued' || previousCustomerId !== null)
      ) {
        throw new ApiError(scope, ISSUE_REQUIRES_CUSTOMER_MESSAGE);
      }

      existing.status = nextStatus;
      existing.creditAmount = fromPaise(nextCreditPaise);
      existing.balancePayable = nextNoteType === 'direct' ? 0 : fromPaise(Math.max(0, grandTotalPaise - nextCreditPaise));
      existing.remainingCredit =
        nextStatus === 'Cancelled' || nextStatus === 'Draft'
          ? 0
          : fromPaise(Math.max(0, nextCreditPaise - adjustedPaise));
      existing.updatedDate = now;
      existing.updatedBy = isUuid(userId) ? userId : existing.updatedBy;

      await manager.getRepository(CreditNote).save(existing);

      if (input.items !== undefined || nextNoteType === 'direct') {
        await manager
          .getRepository(CreditNoteItem)
          .delete({ organizationId, creditNoteId: existing.creditNoteId });
        if (totals.lines.length > 0) {
          await manager.getRepository(CreditNoteItem).insert(
            totals.lines.map((line) => ({
              organizationId,
              creditNoteId: existing.creditNoteId,
              lineNo: line.lineNo,
              itemType: line.itemType,
              productId: line.productId,
              sparePartId: line.sparePartId,
              serviceTypeId: line.serviceTypeId,
              customerProductId: existing.customerProductId ?? null,
              itemName: line.itemName,
              sku: line.sku,
              hsn: line.hsn,
              taxId: line.taxId,
              quantity: line.quantity,
              unitMrp: line.unitMrp,
              discountType: line.discountType,
              discountValue: line.discountValue,
              offerPrice: line.offerPrice,
              discountAmount: line.discountAmount,
              gstRate: line.gstRate,
              taxableAmount: line.taxableAmount,
              taxAmount: line.taxAmount,
              lineTotal: line.lineTotal,
              createdDate: now,
              updatedDate: now,
            })),
          );
        }
      }

      return existing.creditNoteId;
    });

    return this.getById(updatedId, organizationId);
  }

  async issue(idOrCode: string, organizationId: string, userId: string | null): Promise<CreditNoteDetailDto> {
    const scope = 'CreditNotes.issue';
    const existing = await this.findByIdOrCode(scope, organizationId, idOrCode);
    if (existing.status === 'Issued') {
      return this.getById(existing.creditNoteId, organizationId);
    }
    if (existing.status !== 'Draft') {
      throw new ApiError(scope, `Only Draft credit notes can be issued (current: ${existing.status})`);
    }
    return this.update(existing.creditNoteId, { status: 'Issued' }, organizationId, userId);
  }

  async cancel(idOrCode: string, organizationId: string, userId: string | null): Promise<CreditNoteDetailDto> {
    const scope = 'CreditNotes.cancel';
    const existing = await this.findByIdOrCode(scope, organizationId, idOrCode);
    if (existing.status === 'Invoiced') {
      throw new ApiError(scope, 'Converted/Invoiced credit notes cannot be cancelled');
    }
    if (
      toPaise(Number(existing.creditAmount || 0)) > 0 ||
      toPaise(Number(existing.adjustedAmount || 0)) > 0 ||
      toPaise(Number(existing.refundedAmount || 0)) > 0
    ) {
      throw new ApiError(
        scope,
        'Use Refund / Return Amount to settle funded credit notes. Cancellation is disabled once customer payment is recorded.',
      );
    }
    return this.update(existing.creditNoteId, { status: 'Cancelled' }, organizationId, userId);
  }

  async getPayments(idOrCode: string, organizationId: string): Promise<CreditNotePaymentDto[]> {
    const scope = 'CreditNotes.getPayments';
    const existing = await this.findByIdOrCode(scope, organizationId, idOrCode);
    const rows = await dbConfig.getRepository(CreditNotePayment).find({
      where: { organizationId, creditNoteId: existing.creditNoteId, isDeleted: false },
      order: { paymentDate: 'ASC', createdDate: 'ASC' },
    });
    return rows.map((r) => this.toPaymentDto(r));
  }

  /**
   * Records an additional deposit / installment payment on an active Product Credit Note
   * (e.g., Day 1: 10%, Day 3: another 10%) with pessimistic locking so concurrent deposits
   * cannot exceed grandTotal.
   */
  async addPayment(
    idOrCode: string,
    input: AddCreditNotePaymentInput,
    organizationId: string,
    userId: string | null,
  ): Promise<{ creditNote: CreditNoteDetailDto; payment: CreditNotePaymentDto }> {
    const scope = 'CreditNotes.addPayment';
    const now = unixSeconds();
    const amountPaise = toPaise(Number(input.amount || 0));
    if (amountPaise <= 0) {
      throw new ApiError(scope, 'Deposit amount must be greater than 0');
    }

    const result = await dbConfig.transaction(async (manager) => {
      const cn = await this.findByIdOrCode(scope, organizationId, idOrCode, manager, true);

      if (cn.status === 'Invoiced' || cn.status === 'Cancelled' || cn.status === 'Refunded' || cn.status === 'Refund Issued') {
        throw new ApiError(scope, `Cannot add deposit to a ${cn.status} credit note (${cn.code})`);
      }
      if (cn.noteType === 'direct') {
        throw new ApiError(
          scope,
          `Additional installments are only supported on Product-Based Credit Notes. Create a new Direct Advance for ${cn.customerName}.`,
        );
      }

      const grandTotalPaise = toPaise(Number(cn.grandTotal || 0));
      const existingCreditPaise = toPaise(Number(cn.creditAmount || 0));
      const maxAddablePaise = Math.max(0, grandTotalPaise - existingCreditPaise);
      if (amountPaise > maxAddablePaise) {
        throw new ApiError(
          scope,
          `Deposit exceeds remaining balance (max ₹${fromPaise(maxAddablePaise).toFixed(2)})`,
        );
      }

      const resolvedMode = await this.resolvePaymentModeWithFallback(
        manager,
        scope,
        organizationId,
        input.paymentModeId,
        input.paymentMode,
      );
      const parsedDate = parseEpochSeconds(input.paymentDate, now);
      const paymentDate = parsedDate % 86400 !== 0 ? parsedDate : now;
      const receiptNumber = await CreditNotesService.allocateNextCreditNotePaymentCode(
        manager,
        organizationId,
        now,
      );
      const safeUser = isUuid(userId) ? userId : null;

      const savedPayment = await manager.getRepository(CreditNotePayment).save(
        manager.getRepository(CreditNotePayment).create({
          organizationId,
          creditNoteId: cn.creditNoteId,
          receiptNumber,
          amount: fromPaise(amountPaise),
          paymentModeId: resolvedMode.paymentModeId,
          paymentMode: resolvedMode.paymentMode || 'Cash',
          referenceNo: input.referenceNo?.trim() || null,
          paymentDate,
          notes: input.notes?.trim() || `Installment deposit for ${cn.code}`,
          isDeleted: false,
          createdBy: safeUser,
          createdDate: now,
          updatedBy: safeUser,
          updatedDate: now,
        }),
      );

      const nextCreditPaise = existingCreditPaise + amountPaise;
      const nextRemainingPaise = toPaise(Number(cn.remainingCredit || 0)) + amountPaise;
      const nextBalancePayablePaise = Math.max(0, grandTotalPaise - nextCreditPaise);

      cn.creditAmount = fromPaise(nextCreditPaise);
      cn.remainingCredit = cn.status === 'Draft' ? 0 : fromPaise(nextRemainingPaise);
      cn.balancePayable = fromPaise(nextBalancePayablePaise);
      cn.updatedDate = now;
      cn.updatedBy = safeUser ?? cn.updatedBy;
      await manager.getRepository(CreditNote).save(cn);

      return {
        creditNoteId: cn.creditNoteId,
        payment: this.toPaymentDto(savedPayment),
      };
    });

    const creditNote = await this.getById(result.creditNoteId, organizationId);
    return { creditNote, payment: result.payment };
  }

  async getRefundHistory(idOrCode: string, organizationId: string): Promise<CustomerRefundDto[]> {
    const scope = 'CreditNotes.refundHistory';
    const existing = await this.findByIdOrCode(scope, organizationId, idOrCode);
    const rows = await dbConfig.getRepository(CustomerRefund).find({
      where: { organizationId, creditNoteId: existing.creditNoteId, isDeleted: false },
      order: { refundDate: 'DESC', createdDate: 'DESC' },
    });
    return rows.map((r) => this.toRefundDto(r));
  }

  /**
   * Refunds / returns received funds from a Credit Note, strictly capped at
   * `remainingCredit` (actually received and unadjusted/unrefunded balance).
   * Never refunds unpaid amounts and never transfers unpaid amounts to Advance.
   */
  async refundCreditNote(
    idOrCode: string,
    input: RefundCreditNoteInput,
    organizationId: string,
    userId: string | null,
  ): Promise<RefundCreditNoteResult> {
    const scope = 'CreditNotes.refund';
    const now = unixSeconds();

    const refundResult = await dbConfig.transaction(async (manager) => {
      const trimmedKey = input.idempotencyKey?.trim() || null;
      const findDuplicate = async () => {
        if (!trimmedKey) return null;
        const dup = await manager.getRepository(CustomerRefund).findOne({
          where: { organizationId, idempotencyKey: trimmedKey, isDeleted: false },
        });
        return dup && dup.creditNoteId ? { creditNoteId: dup.creditNoteId, refund: dup } : null;
      };

      const earlyDup = await findDuplicate();
      if (earlyDup) return earlyDup;

      const cn = await this.findByIdOrCode(scope, organizationId, idOrCode, manager, true);

      // Check again now that the credit note row is locked: a concurrent request with
      // the same key may have committed its refund while this one waited for the lock.
      const lockedDup = await findDuplicate();
      if (lockedDup) return lockedDup;
      if (
        cn.status === 'Draft' ||
        cn.status === 'Cancelled' ||
        cn.status === 'Invoiced' ||
        cn.status === 'Refunded' ||
        cn.status === 'Refund Issued'
      ) {
        throw new ApiError(scope, `Credit note ${cn.code} in '${cn.status}' status cannot be refunded`);
      }

      const availablePaise = toPaise(Number(cn.remainingCredit || 0));
      if (availablePaise <= 0) {
        throw new ApiError(scope, `Credit note ${cn.code} has zero eligible refundable balance`);
      }

      const requestedPaise = toPaise(Number(input.requestedAmount || 0));
      const refundPaise = toPaise(Number(input.refundAmount || 0));
      if (refundPaise < 0) {
        throw new ApiError(scope, 'Refund amount cannot be negative');
      }
      if (refundPaise > availablePaise) {
        throw new ApiError(
          scope,
          `Cannot refund ₹${fromPaise(refundPaise).toFixed(2)}. Only ₹${fromPaise(availablePaise).toFixed(2)} was actually received and remains eligible for refund.`,
        );
      }

      const isProductNote = cn.noteType !== 'direct';
      const wantsRetainToAdvance =
        isProductNote && Boolean(input.retainRemainingAsAdvance);
      const isPartialRefund = refundPaise < availablePaise;

      // Only transfer the remaining balance into Customer Advance when explicitly opted in
      // on a product-linked credit note. Direct advances stay open on their own balance
      // (avoiding redundant Advance -> Advance transfers).
      const retainPaise =
        isPartialRefund && wantsRetainToAdvance
          ? Math.max(0, availablePaise - refundPaise)
          : 0;

      if (refundPaise <= 0 && retainPaise <= 0) {
        throw new ApiError(scope, 'Enter a refund amount greater than 0');
      }

      const newRefundedPaise = toPaise(Number(cn.refundedAmount || 0)) + refundPaise;
      const newRetainedPaise = toPaise(Number(cn.retainedAdvanceAmount || 0)) + retainPaise;
      const newRemainingPaise = Math.max(0, availablePaise - refundPaise - retainPaise);
      const unsettledPaise = isProductNote
        ? Math.max(0, toPaise(Number(cn.grandTotal || 0)) - toPaise(Number(cn.creditAmount || 0)))
        : 0;

      cn.refundedAmount = fromPaise(newRefundedPaise);
      cn.retainedAdvanceAmount = fromPaise(newRetainedPaise);
      cn.remainingCredit = fromPaise(newRemainingPaise);

      if (newRemainingPaise > 0) {
        cn.refundStatus = 'Partially Refunded';
        cn.status = 'Partially Refunded';
      } else {
        cn.refundStatus = retainPaise > 0 ? 'Settled to Advance' : 'Refunded';
        cn.status = 'Refund Issued';
      }

      cn.updatedDate = now;
      cn.updatedBy = isUuid(userId) ? userId : cn.updatedBy;
      await manager.getRepository(CreditNote).save(cn);

      const resolvedMode = await this.resolvePaymentModeWithFallback(
        manager,
        scope,
        organizationId,
        input.paymentModeId,
        input.paymentMode,
      );
      const refundCode = await CreditNotesService.allocateNextRefundCode(manager, organizationId, now);
      const refundDate = parseEpochSeconds(input.refundDate, now);

      // Record source_invoice_id only when actual cash/digital refund leaves the business
      // for a credit note linked to an invoice (never for non-cash CN -> Advance moves).
      const sourceInvoiceId = refundPaise > 0 ? (cn.convertedInvoiceId ?? null) : null;

      const savedRefund = await manager.getRepository(CustomerRefund).save(
        manager.getRepository(CustomerRefund).create({
          organizationId,
          code: refundCode,
          customerId: cn.customerId ?? null,
          refundSource: 'credit_note',
          creditNoteId: cn.creditNoteId,
          sourceInvoiceId,
          requestedAmount: fromPaise(requestedPaise > 0 ? requestedPaise : refundPaise),
          refundAmount: fromPaise(refundPaise),
          retainedToAdvanceAmount: fromPaise(retainPaise),
          unsettledBalanceSnapshot: fromPaise(unsettledPaise),
          eligibleBefore: fromPaise(availablePaise),
          eligibleAfter: fromPaise(newRemainingPaise),
          paymentModeId: resolvedMode.paymentModeId,
          paymentMode: resolvedMode.paymentMode,
          referenceNo: input.referenceNo?.trim() || null,
          refundDate,
          notes:
            input.notes?.trim() ||
            `Refund settled against Credit Note ${cn.code}${unsettledPaise > 0 ? ` (₹${fromPaise(unsettledPaise).toFixed(2)} unsettled)` : ''}`,
          status: 'Completed',
          idempotencyKey: trimmedKey,
          isDeleted: false,
          createdDate: now,
          updatedDate: now,
          createdBy: isUuid(userId) ? userId : null,
          updatedBy: isUuid(userId) ? userId : null,
        }),
      );

      return { creditNoteId: cn.creditNoteId, refund: savedRefund };
    });

    return {
      creditNote: await this.getById(refundResult.creditNoteId, organizationId),
      refund: this.toRefundDto(refundResult.refund),
      receiptNumber: refundResult.refund.code,
    };
  }

  async softDelete(idOrCode: string, organizationId: string, userId: string | null): Promise<boolean> {
    const scope = 'CreditNotes.delete';
    const existing = await this.findByIdOrCode(scope, organizationId, idOrCode);
    if (existing.status !== 'Draft' && existing.status !== 'Cancelled') {
      throw new ApiError(scope, 'Only unfunded Draft or Cancelled credit notes can be deleted');
    }
    if (toPaise(Number(existing.creditAmount || 0)) > 0 && existing.status === 'Draft') {
      throw new ApiError(scope, 'Draft credit notes with recorded payments must be settled via Refund / Return Amount');
    }
    await dbConfig.getRepository(CreditNote).update(
      { organizationId, creditNoteId: existing.creditNoteId },
      { isDeleted: true, updatedDate: unixSeconds(), updatedBy: isUuid(userId) ? userId : null },
    );
    return true;
  }

  /**
   * Atomically converts an Issued/Draft/Adjusted credit note into a completed Tax Invoice
   * (SalesOrder + Invoice + optional DuePayment + PaymentTransaction/PaymentAllocation for advance held).
   */
  async convertToInvoice(
    idOrCode: string,
    input: ConvertToInvoiceInput,
    organizationId: string,
    userId: string | null,
  ): Promise<ConvertToInvoiceResult> {
    const scope = 'CreditNotes.convertToInvoice';
    const now = unixSeconds();

    const conversion = await dbConfig.transaction(async (manager) => {
      const cn = await this.findByIdOrCode(scope, organizationId, idOrCode, manager, true);

      if (cn.status === 'Invoiced') {
        throw new ApiError(scope, `Credit note ${cn.code} is already converted to invoice ${cn.convertedInvoiceNumber}`);
      }
      if (cn.status === 'Cancelled' || cn.status === 'Refunded' || cn.status === 'Refund Issued') {
        throw new ApiError(scope, `${cn.status} credit note ${cn.code} cannot be converted to an invoice`);
      }
      if (cn.noteType === 'direct') {
        throw new ApiError(
          scope,
          `Direct Amount credit note ${cn.code} has no product line items. Use Apply to Invoice instead.`,
        );
      }

      const cnItems = await manager.getRepository(CreditNoteItem).find({
        where: { organizationId, creditNoteId: cn.creditNoteId },
        order: { lineNo: 'ASC' },
      });

      const availableCreditPaise =
        cn.status === 'Draft' ? toPaise(Number(cn.creditAmount || 0)) : toPaise(Number(cn.remainingCredit || 0));
      const grandTotalPaise = toPaise(Number(cn.grandTotal || 0));
      const appliedCreditPaise = Math.min(grandTotalPaise, availableCreditPaise);
      const remainingAfterCreditPaise = Math.max(0, grandTotalPaise - appliedCreditPaise);

      const rawAdditional = Number(input.additionalPaymentAmount || 0);
      if (rawAdditional < 0) {
        throw new ApiError(scope, 'Collected payment amount cannot be negative');
      }
      const additionalPaymentPaise = toPaise(rawAdditional);
      if (additionalPaymentPaise > remainingAfterCreditPaise) {
        throw new ApiError(
          scope,
          `Collected payment amount exceeds remaining invoice balance (₹${fromPaise(remainingAfterCreditPaise).toFixed(2)})`,
        );
      }

      const totalPaidPaise = appliedCreditPaise + additionalPaymentPaise;
      const balanceDuePaise = Math.max(0, grandTotalPaise - totalPaidPaise);

      const appliedCredit = fromPaise(appliedCreditPaise);
      const additionalPaymentAmount = fromPaise(additionalPaymentPaise);
      const remainingAfterCredit = fromPaise(remainingAfterCreditPaise);
      const totalPaid = fromPaise(totalPaidPaise);
      const balanceDue = fromPaise(balanceDuePaise);
      const grandTotal = fromPaise(grandTotalPaise);

      const advanceResolvedMode =
        appliedCreditPaise > 0
          ? await this.resolvePaymentModeWithFallback(
              manager,
              scope,
              organizationId,
              cn.paymentModeId,
              cn.paymentMode,
            )
          : { paymentModeId: cn.paymentModeId, paymentMode: cn.paymentMode || 'Cash' };

      const additionalResolvedMode =
        additionalPaymentPaise > 0
          ? await this.resolvePaymentModeWithFallback(
              manager,
              scope,
              organizationId,
              input.additionalPaymentModeId,
              input.additionalPaymentMode,
            )
          : null;

      const additionalPaymentDateEpoch = parseEpochSeconds(input.additionalPaymentDate, now);
      const additionalRef = input.additionalReferenceNo?.trim() || null;

      const salesOrderPayments: SalesOrderPaymentInput[] = [];
      if (appliedCreditPaise > 0 && advanceResolvedMode.paymentModeId) {
        salesOrderPayments.push({
          paymentModeId: advanceResolvedMode.paymentModeId,
          amount: appliedCredit,
          paymentDate: cn.issueDate || now,
          referenceNo: cn.referenceNo || cn.code,
          notes: `Credit Note ${cn.code} advance adjustment`,
        });
      }
      if (additionalPaymentPaise > 0 && additionalResolvedMode?.paymentModeId) {
        salesOrderPayments.push({
          paymentModeId: additionalResolvedMode.paymentModeId,
          amount: additionalPaymentAmount,
          paymentDate: additionalPaymentDateEpoch,
          referenceNo: additionalRef,
          notes: `Remaining balance collected on Credit Note ${cn.code} invoice conversion`,
        });
      }

      // Check if every line item carries its required catalog FK for sales_order_items
      const allLinesHaveCatalogRefs =
        cnItems.length > 0 &&
        cnItems.every(
          (it) =>
            (it.itemType === 'product' && Boolean(it.productId)) ||
            (it.itemType === 'spare_part' && Boolean(it.sparePartId)) ||
            (it.itemType === 'service' && Boolean(it.serviceTypeId)),
        );

      let salesOrderId: string | null = null;
      let invoiceNumber: string;

      if (allLinesHaveCatalogRefs) {
        const soItems: SalesOrderItemInput[] = cnItems.map((it) => {
          const qty = Math.max(1, it.quantity);
          const taxable = Number(it.taxableAmount || 0);
          const taxAmt = Number(it.taxAmount || 0);
          const lineTotal = Number(it.lineTotal || 0);
          const unitPrice = Math.round((taxable / qty) * 100) / 100;
          return {
            itemType: it.itemType as 'product' | 'spare_part' | 'service',
            productId: it.itemType === 'product' ? it.productId : null,
            sparePartId: it.itemType === 'spare_part' ? it.sparePartId : null,
            serviceTypeId: it.itemType === 'service' ? it.serviceTypeId : null,
            itemName: it.itemName,
            sku: it.sku,
            hsn: it.hsn,
            taxId: it.taxId,
            quantity: qty,
            unitPrice,
            unitMrp: Number(it.unitMrp || unitPrice),
            discountAmount: Number(it.discountAmount || 0),
            gstRate: Number(it.gstRate || 0),
            taxableAmount: taxable,
            taxAmount: taxAmt,
            lineTotal,
          };
        });

        const taxAmt = Number(cn.taxAmount || 0);
        const halfTax = Math.round((taxAmt / 2) * 100) / 100;
        const taxableAmt = Number(cn.taxableAmount || 0);
        const roundOff = Math.round((grandTotal - (taxableAmt + taxAmt)) * 100) / 100;

        const salesOrder = await this.salesOrderRepository.createWithManager(
          manager,
          organizationId,
          isUuid(userId) ? userId : null,
          now,
          {
            customerId: cn.customerId,
            customerName: cn.customerName,
            customerPhone: cn.customerPhone,
            customerGstin: cn.customerGstin,
            orderDate: now,
            grossAmount: Number(cn.subtotalAmount || grandTotal),
            discountAmount: Number(cn.discountAmount || 0),
            taxableAmount: taxableAmt,
            taxAmount: taxAmt,
            cgstAmount: halfTax,
            sgstAmount: Math.round((taxAmt - halfTax) * 100) / 100,
            igstAmount: 0,
            otherCharges: 0,
            roundOff,
            grandTotal,
            status: COMPLETED_STATUS,
            notes: input.notes?.trim() || `Converted from Credit Note ${cn.code}`,
            items: soItems,
            payments: salesOrderPayments,
          },
        );
        salesOrderId = salesOrder.salesOrderId;
        invoiceNumber = salesOrder.code;
      } else {
        invoiceNumber = await this.salesOrderRepository.allocateNextInvoiceCode(manager, organizationId, now);
        if (cn.customerId && grandTotal > 0) {
          const cust = await manager.getRepository(Customer).findOne({
            where: { organizationId, customerId: cn.customerId },
          });
          if (cust) {
            cust.totalSpent = Math.round((Number(cust.totalSpent || 0) + grandTotal) * 100) / 100;
            await manager.save(cust);
          }
        }
      }

      // Derive centralized invoice category from item types
      const hasProduct = cnItems.some((i) => i.itemType === 'product');
      const hasSpare = cnItems.some((i) => i.itemType === 'spare_part');
      const hasService = cnItems.some((i) => i.itemType === 'service');
      const invoiceCategory =
        hasProduct && hasSpare
          ? 'Combined Sale'
          : hasSpare && !hasProduct
            ? 'Spare Part Sale'
            : hasService && !hasProduct && !hasSpare
              ? 'Service Charge'
              : 'Product Sale';

      const invStatus =
        balanceDuePaise <= 0 && grandTotalPaise > 0
          ? 'Paid'
          : totalPaidPaise > 0 && balanceDuePaise > 0
            ? 'Partially Paid'
            : 'Pending';

      const dueDateEpoch = balanceDuePaise > 0 ? parseEpochSeconds(input.dueDate, null) : null;
      const itemsText = cnItems.map((i) => `${i.itemName} × ${i.quantity}`).join(', ');
      const mergedNotes = [
        itemsText ? `Items: ${itemsText}` : null,
        `Converted from Credit Note ${cn.code}`,
        input.notes?.trim() || cn.notes || null,
      ]
        .filter(Boolean)
        .join(' | ');

      const savedInvoice = await manager.getRepository(Invoice).save(
        manager.getRepository(Invoice).create({
          organizationId,
          invoiceNumber,
          customerId: cn.customerId,
          customerName: cn.customerName,
          customerPhone: cn.customerPhone,
          customerEmail: cn.customerEmail,
          customerAddress: cn.customerAddress || cn.customerCity,
          invoiceCategory,
          sourceType: 'credit_note',
          sourceId: cn.creditNoteId,
          invoiceDate: now,
          dueDate: dueDateEpoch,
          subtotal: Number(cn.taxableAmount || grandTotal),
          taxAmount: Number(cn.taxAmount || 0),
          discountAmount: Number(cn.discountAmount || 0),
          exchangeAmount: 0,
          grandTotal,
          amountPaid: totalPaid,
          balanceDue,
          status: invStatus,
          notes: mergedNotes,
          isDeleted: false,
          createdDate: now,
          updatedDate: now,
          createdBy: isUuid(userId) ? userId : null,
          updatedBy: isUuid(userId) ? userId : null,
        }),
      );

      if (balanceDuePaise > 0) {
        await manager.getRepository(DuePayment).save(
          manager.getRepository(DuePayment).create({
            organizationId,
            invoiceId: savedInvoice.invoiceId,
            customerId: cn.customerId,
            customerName: cn.customerName,
            customerPhone: cn.customerPhone,
            invoiceCategory,
            originalAmount: grandTotal,
            paidAmount: totalPaid,
            outstandingAmount: balanceDue,
            dueDate: dueDateEpoch,
            status: totalPaidPaise > 0 ? 'Partially Paid' : 'Pending',
            reminderCount: 0,
            notes: input.dueNote?.trim() || `Balance due on Credit Note ${cn.code} invoice conversion`,
            isDeleted: false,
            createdDate: now,
            updatedDate: now,
            createdBy: isUuid(userId) ? userId : null,
            updatedBy: isUuid(userId) ? userId : null,
          }),
        );
      }

      let receiptNumber: string | null = null;
      let additionalPaymentReceiptNumber: string | null = null;
      let paymentTransactionId: string | null = null;

      if (appliedCreditPaise > 0) {
        receiptNumber = await CreditNotesService.getNextReceiptNumber(manager, organizationId, now);

        const savedTx = await manager.getRepository(PaymentTransaction).save(
          manager.getRepository(PaymentTransaction).create({
            organizationId,
            receiptNumber,
            customerId: cn.customerId,
            customerName: cn.customerName,
            customerPhone: cn.customerPhone,
            paymentDate: cn.issueDate || now,
            paymentMode: advanceResolvedMode.paymentMode,
            transactionReference: cn.referenceNo || cn.code,
            totalAmount: appliedCredit,
            allocatedAmount: appliedCredit,
            unallocatedAmount: 0,
            notes: `Credit Note ${cn.code} converted to Invoice ${invoiceNumber}`,
            status: 'Completed',
            isDeleted: false,
            createdDate: now,
            updatedDate: now,
            createdBy: isUuid(userId) ? userId : null,
            updatedBy: isUuid(userId) ? userId : null,
          }),
        );
        paymentTransactionId = savedTx.paymentTransactionId;

        await manager.getRepository(PaymentAllocation).save(
          manager.getRepository(PaymentAllocation).create({
            organizationId,
            paymentTransactionId: savedTx.paymentTransactionId,
            invoiceId: savedInvoice.invoiceId,
            allocatedAmount: appliedCredit,
            previousBalanceDue: grandTotal,
            newBalanceDue: remainingAfterCredit,
            notes: `Adjusted from Credit Note ${cn.code}`,
            createdDate: now,
          }),
        );

        await manager.getRepository(InvoicePayment).save(
          manager.getRepository(InvoicePayment).create({
            organizationId,
            invoiceId: savedInvoice.invoiceId,
            customerId: cn.customerId,
            paymentMode: advanceResolvedMode.paymentMode,
            amount: appliedCredit,
            paymentDate: cn.issueDate || now,
            referenceNo: cn.referenceNo || cn.code,
            paymentTransactionId: savedTx.paymentTransactionId,
            receiptNumber,
            isReversed: false,
            notes: `Credit Note ${cn.code} adjustment`,
            createdDate: now,
            updatedDate: now,
            createdBy: isUuid(userId) ? userId : null,
            updatedBy: isUuid(userId) ? userId : null,
          }),
        );
      }

      if (additionalPaymentPaise > 0 && additionalResolvedMode) {
        additionalPaymentReceiptNumber = await CreditNotesService.getNextReceiptNumber(
          manager,
          organizationId,
          now,
        );

        const savedAddTx = await manager.getRepository(PaymentTransaction).save(
          manager.getRepository(PaymentTransaction).create({
            organizationId,
            receiptNumber: additionalPaymentReceiptNumber,
            customerId: cn.customerId,
            customerName: cn.customerName,
            customerPhone: cn.customerPhone,
            paymentDate: additionalPaymentDateEpoch,
            paymentMode: additionalResolvedMode.paymentMode,
            transactionReference: additionalRef,
            totalAmount: additionalPaymentAmount,
            allocatedAmount: additionalPaymentAmount,
            unallocatedAmount: 0,
            nextPromisedDate: dueDateEpoch,
            notes: `Remaining balance collected on Credit Note ${cn.code} to Invoice ${invoiceNumber}`,
            status: 'Completed',
            isDeleted: false,
            createdDate: now,
            updatedDate: now,
            createdBy: isUuid(userId) ? userId : null,
            updatedBy: isUuid(userId) ? userId : null,
          }),
        );

        await manager.getRepository(PaymentAllocation).save(
          manager.getRepository(PaymentAllocation).create({
            organizationId,
            paymentTransactionId: savedAddTx.paymentTransactionId,
            invoiceId: savedInvoice.invoiceId,
            allocatedAmount: additionalPaymentAmount,
            previousBalanceDue: remainingAfterCredit,
            newBalanceDue: balanceDue,
            notes: `Balance payment collected on Credit Note ${cn.code} invoice generation`,
            createdDate: now,
          }),
        );

        await manager.getRepository(InvoicePayment).save(
          manager.getRepository(InvoicePayment).create({
            organizationId,
            invoiceId: savedInvoice.invoiceId,
            customerId: cn.customerId,
            paymentMode: additionalResolvedMode.paymentMode,
            amount: additionalPaymentAmount,
            paymentDate: additionalPaymentDateEpoch,
            referenceNo: additionalRef,
            paymentTransactionId: savedAddTx.paymentTransactionId,
            receiptNumber: additionalPaymentReceiptNumber,
            isReversed: false,
            notes: `Remaining balance collected on Credit Note ${cn.code} conversion`,
            createdDate: now,
            updatedDate: now,
            createdBy: isUuid(userId) ? userId : null,
            updatedBy: isUuid(userId) ? userId : null,
          }),
        );
      }

      const nextAdjustedPaise = toPaise(Number(cn.adjustedAmount || 0)) + appliedCreditPaise;
      cn.status = 'Invoiced';
      cn.adjustedAmount = fromPaise(Math.min(toPaise(Number(cn.creditAmount || 0)), nextAdjustedPaise));
      cn.remainingCredit = 0;
      cn.paymentTransactionId = paymentTransactionId;
      cn.convertedSalesOrderId = salesOrderId;
      cn.convertedInvoiceId = savedInvoice.invoiceId;
      cn.convertedInvoiceNumber = invoiceNumber;
      cn.convertedDate = now;
      cn.updatedDate = now;
      cn.updatedBy = isUuid(userId) ? userId : cn.updatedBy;
      await manager.getRepository(CreditNote).save(cn);

      return {
        creditNoteId: cn.creditNoteId,
        invoiceId: savedInvoice.invoiceId,
        invoiceNumber,
        salesOrderId,
        receiptNumber,
        additionalPaymentReceiptNumber,
        additionalPaymentAmount,
        grandTotal,
        amountPaid: totalPaid,
        balanceDue,
        status: invStatus,
      };
    });

    const creditNote = await this.getById(conversion.creditNoteId, organizationId);
    return {
      creditNote,
      invoiceId: conversion.invoiceId,
      invoiceNumber: conversion.invoiceNumber,
      salesOrderId: conversion.salesOrderId,
      receiptNumber: conversion.receiptNumber,
      additionalPaymentReceiptNumber: conversion.additionalPaymentReceiptNumber,
      additionalPaymentAmount: conversion.additionalPaymentAmount,
      grandTotal: conversion.grandTotal,
      amountPaid: conversion.amountPaid,
      balanceDue: conversion.balanceDue,
      status: conversion.status,
    };
  }

  /**
   * Applies remaining credit from an Issued Credit Note directly against an existing
   * unpaid Invoice for the same customer without creating double credit in ledger.
   */
  async applyToInvoice(
    idOrCode: string,
    input: ApplyCreditNoteInput,
    organizationId: string,
    userId: string | null,
  ): Promise<ApplyCreditNoteResult> {
    const scope = 'CreditNotes.applyToInvoice';
    const now = unixSeconds();

    const applied = await dbConfig.transaction(async (manager) => {
      const cn = await this.findByIdOrCode(scope, organizationId, idOrCode, manager, true);
      if (cn.status === 'Draft' || cn.status === 'Cancelled' || cn.status === 'Invoiced') {
        throw new ApiError(scope, `Credit note in '${cn.status}' status cannot be adjusted to an existing invoice`);
      }

      const remainingPaise = toPaise(Number(cn.remainingCredit || 0));
      if (remainingPaise <= 0) {
        throw new ApiError(scope, `Credit note ${cn.code} has zero remaining available credit`);
      }

      const invoice = await manager
        .getRepository(Invoice)
        .createQueryBuilder('inv')
        .setLock('pessimistic_write')
        .where('inv.invoiceId = :invoiceId AND inv.organizationId = :organizationId AND inv.isDeleted = false', {
          invoiceId: input.invoiceId,
          organizationId,
        })
        .getOne();

      if (!invoice) {
        throw new ApiError(scope, `Invoice '${input.invoiceId}' not found`);
      }
      if (cn.customerId && invoice.customerId && cn.customerId !== invoice.customerId) {
        throw new ApiError(scope, 'Cannot apply a credit note to another customer\'s invoice');
      }

      const invBalancePaise = toPaise(Number(invoice.balanceDue || 0));
      if (invBalancePaise <= 0) {
        throw new ApiError(scope, `Invoice '${invoice.invoiceNumber}' is already fully settled`);
      }

      const requestedPaise =
        input.amount !== undefined
          ? toPaise(input.amount)
          : Math.min(remainingPaise, invBalancePaise);

      if (requestedPaise <= 0 || requestedPaise > remainingPaise) {
        throw new ApiError(
          scope,
          `Applied amount exceeds remaining credit balance (₹${fromPaise(remainingPaise).toFixed(2)})`,
        );
      }
      if (requestedPaise > invBalancePaise) {
        throw new ApiError(
          scope,
          `Applied amount exceeds invoice balance due (₹${fromPaise(invBalancePaise).toFixed(2)})`,
        );
      }

      const appliedAmt = fromPaise(requestedPaise);
      const newInvPaidPaise = toPaise(Number(invoice.amountPaid || 0)) + requestedPaise;
      const newInvBalancePaise = invBalancePaise - requestedPaise;
      const newInvStatus = newInvBalancePaise <= 0 ? 'Paid' : 'Partially Paid';

      invoice.amountPaid = fromPaise(newInvPaidPaise);
      invoice.balanceDue = fromPaise(newInvBalancePaise);
      invoice.status = newInvStatus;
      invoice.updatedDate = now;
      invoice.updatedBy = isUuid(userId) ? userId : invoice.updatedBy;
      await manager.getRepository(Invoice).save(invoice);

      const duePayment = await manager.getRepository(DuePayment).findOne({
        where: { invoiceId: invoice.invoiceId, organizationId, isDeleted: false },
      });
      if (duePayment) {
        duePayment.paidAmount = fromPaise(toPaise(Number(duePayment.paidAmount || 0)) + requestedPaise);
        duePayment.outstandingAmount = fromPaise(newInvBalancePaise);
        duePayment.status = newInvBalancePaise <= 0 ? 'Settled' : 'Partially Paid';
        duePayment.updatedDate = now;
        duePayment.updatedBy = isUuid(userId) ? userId : duePayment.updatedBy;
        await manager.getRepository(DuePayment).save(duePayment);
      }

      await manager.getRepository(InvoicePayment).save(
        manager.getRepository(InvoicePayment).create({
          organizationId,
          invoiceId: invoice.invoiceId,
          customerId: invoice.customerId ?? cn.customerId,
          paymentMode: 'Credit Note',
          amount: appliedAmt,
          paymentDate: now,
          referenceNo: cn.code,
          paymentTransactionId: null,
          receiptNumber: null,
          isReversed: false,
          notes: input.notes?.trim() || `Adjusted against Credit Note ${cn.code}`,
          createdDate: now,
          updatedDate: now,
          createdBy: isUuid(userId) ? userId : null,
          updatedBy: isUuid(userId) ? userId : null,
        }),
      );

      const newRemainingPaise = remainingPaise - requestedPaise;
      const newAdjustedPaise = toPaise(Number(cn.adjustedAmount || 0)) + requestedPaise;
      const unsettledPaise =
        cn.noteType !== 'direct'
          ? Math.max(0, toPaise(Number(cn.grandTotal || 0)) - toPaise(Number(cn.creditAmount || 0)))
          : 0;
      cn.adjustedAmount = fromPaise(newAdjustedPaise);
      cn.remainingCredit = fromPaise(newRemainingPaise);
      cn.status =
        newRemainingPaise <= 0
          ? toPaise(Number(cn.refundedAmount || 0)) > 0 ||
              toPaise(Number(cn.retainedAdvanceAmount || 0)) > 0 ||
              unsettledPaise > 0
            ? 'Partially Settled'
            : 'Adjusted'
          : toPaise(Number(cn.refundedAmount || 0)) > 0
            ? 'Partially Refunded'
            : 'Issued';
      if (!cn.convertedInvoiceId) {
        cn.convertedInvoiceId = invoice.invoiceId;
        cn.convertedInvoiceNumber = invoice.invoiceNumber;
        cn.convertedDate = now;
      }
      cn.updatedDate = now;
      cn.updatedBy = isUuid(userId) ? userId : cn.updatedBy;
      await manager.getRepository(CreditNote).save(cn);

      return {
        creditNoteId: cn.creditNoteId,
        invoiceId: invoice.invoiceId,
        invoiceNumber: invoice.invoiceNumber,
        appliedAmount: appliedAmt,
        newInvoiceBalanceDue: fromPaise(newInvBalancePaise),
        newInvoiceStatus: newInvStatus,
      };
    });

    return {
      creditNote: await this.getById(applied.creditNoteId, organizationId),
      invoiceId: applied.invoiceId,
      invoiceNumber: applied.invoiceNumber,
      appliedAmount: applied.appliedAmount,
      newInvoiceBalanceDue: applied.newInvoiceBalanceDue,
      newInvoiceStatus: applied.newInvoiceStatus,
    };
  }
}
