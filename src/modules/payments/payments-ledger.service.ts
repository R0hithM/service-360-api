import { Between, In, LessThanOrEqual, MoreThanOrEqual, type FindOperator } from 'typeorm';
import { dbConfig } from '../../config/db';
import { CreditNote } from '../../models/entities/credit-note';
import { CreditNotePayment } from '../../models/entities/credit-note-payment';
import { Customer } from '../../models/entities/customer';
import { CustomerRefund } from '../../models/entities/customer-refund';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { DuePayment } from '../../models/entities/due-payment';
import { Expense } from '../../models/entities/expense';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { PaymentAllocation } from '../../models/entities/payment-allocation';
import { PaymentMode } from '../../models/entities/payment-mode';
import { PaymentTransaction } from '../../models/entities/payment-transaction';
import { PurchaseOrder } from '../../models/entities/purchase-order';
import { PurchaseOrderPayment } from '../../models/entities/purchase-order-payment';
import { Referral } from '../../models/entities/referral';
import { ReferralCommission } from '../../models/entities/referral-commission';
import { ReferralPayout } from '../../models/entities/referral-payout';
import { SalesOrder } from '../../models/entities/sales-order';
import { SalesOrderPayment } from '../../models/entities/sales-order-payment';
import { SalesReturn } from '../../models/entities/sales-return';
import { fromPaise, toPaise } from '../../utils/currency';
import {
  computeHandoverAmounts,
  parseHandoverSplitFromNotes,
  stripHandoverSplitPrefix,
} from '../../utils/handover.utils';
import { buildWalkInCustomerKey } from './payments.service';
import type {
  NormalizedPaymentChannel,
  OrgChannelSummaryDto,
  OrgDayWiseLedgerRowDto,
  OrgDuesQuery,
  OrgLedgerQuery,
  OrgLedgerResponseDto,
  OrgPaymentsSummaryDto,
  OrgPendingDueItemDto,
  OrgTodayBreakdownDto,
  OrgTransactionCategory,
  OrgTransactionsQuery,
  OrgUnifiedTransactionDto,
  ServiceAgentHandoverDto,
  StaffCashHoldingSummaryDto,
} from './payments.schema';

const CHANNEL_ORDER: NormalizedPaymentChannel[] = [
  'Cash',
  'UPI',
  'Card',
  'Bank Transfer',
  'Cheque',
  'Other',
];

const ELIGIBLE_CN_STATUSES = new Set([
  'Issued',
  'Adjusted',
  'Partially Refunded',
  'Refunded',
  'Refund Issued',
  'Partially Settled',
  'Invoiced',
]);

export interface OrgLedgerDataset {
  paymentTransactions: PaymentTransaction[];
  allocations: PaymentAllocation[];
  invoices: Invoice[];
  invoicePayments: InvoicePayment[];
  salesOrders: SalesOrder[];
  salesOrderPayments: SalesOrderPayment[];
  purchaseOrders: PurchaseOrder[];
  purchaseOrderPayments: PurchaseOrderPayment[];
  paymentModes: PaymentMode[];
  expenses: Expense[];
  creditNotes: CreditNote[];
  creditNotePayments?: CreditNotePayment[];
  customerRefunds: CustomerRefund[];
  salesReturns: SalesReturn[];
  customers: Customer[];
  serviceRequests?: CustomerServiceRequest[];
  complaints?: Array<{
    complaintId: string;
    complaintNumber: string;
    serviceRequestId: string;
    isRemark?: boolean;
    createdDate?: number;
  }>;
  productCategoryNames?: Record<string, string>;
  referralCommissions?: ReferralCommission[];
  referralPayouts?: ReferralPayout[];
  referrals?: Referral[];
}

export function normalizePaymentChannel(rawMode?: string | null): NormalizedPaymentChannel {
  const m = (rawMode || '').trim().toLowerCase();
  if (!m || m === 'cash') return 'Cash';
  if (m.includes('upi') || m.includes('gpay') || m.includes('phonepe') || m.includes('paytm') || m.includes('bhim')) {
    return 'UPI';
  }
  if (m.includes('card') || m.includes('debit') || m.includes('credit')) return 'Card';
  if (
    m.includes('bank') ||
    m.includes('neft') ||
    m.includes('rtgs') ||
    m.includes('imps') ||
    m.includes('transfer') ||
    m === 'online'
  ) {
    return 'Bank Transfer';
  }
  if (m.includes('cheque') || m.includes('check') || m.includes('chq')) return 'Cheque';
  return 'Other';
}

export function epochToDateKey(epochSec: number, tzOffsetMinutes = 330): string {
  const safeEpoch = Number.isFinite(epochSec) && epochSec > 0 ? epochSec : Math.floor(Date.now() / 1000);
  const shiftedMs = (safeEpoch + tzOffsetMinutes * 60) * 1000;
  return new Date(shiftedMs).toISOString().slice(0, 10);
}

export function resolveExpenseTimestamps(
  expenseDateStr: string | null | undefined,
  createdDate: number,
  tzOffsetMinutes = 330,
): { transactionDate: number; dateKey: string } {
  const trimmed = (expenseDateStr || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const createdKey = epochToDateKey(createdDate, tzOffsetMinutes);
    if (createdKey === trimmed) {
      return { transactionDate: createdDate, dateKey: trimmed };
    }
    const [y, m, d] = trimmed.split('-').map(Number);
    const noonEpoch = Math.floor(Date.UTC(y, m - 1, d, 12, 0, 0) / 1000) - tzOffsetMinutes * 60;
    return { transactionDate: noonEpoch, dateKey: trimmed };
  }
  return {
    transactionDate: createdDate,
    dateKey: epochToDateKey(createdDate, tzOffsetMinutes),
  };
}

function isServiceInvoiceMeta(category?: string | null, sourceType?: string | null): boolean {
  const cat = (category || '').trim().toLowerCase();
  const src = (sourceType || '').trim().toLowerCase();
  return (
    cat === 'service booking' ||
    cat === 'service charge' ||
    cat === 'amc' ||
    cat === 'amc subscription' ||
    cat === 'amc renewal' ||
    src === 'service_booking' ||
    src === 'service_call' ||
    src === 'amc_contract'
  );
}

function isAmcInvoiceMeta(category?: string | null, sourceType?: string | null): boolean {
  const cat = (category || '').trim().toLowerCase();
  const src = (sourceType || '').trim().toLowerCase();
  return cat === 'amc' || cat === 'amc subscription' || cat === 'amc renewal' || src === 'amc_contract';
}

function isDueSettlementNote(notes?: string | null): boolean {
  const lower = (notes || '').trim().toLowerCase();
  if (!lower) return false;
  if (lower.includes('initial')) return false;
  return lower.includes('due payment') || lower.includes('settlement');
}

function parseBoundToEpoch(
  bound: string | undefined,
  isUpper: boolean,
  tzOffsetMinutes: number,
): number | undefined {
  if (!bound || !bound.trim()) return undefined;
  const trimmed = bound.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    const utcMs = isUpper
      ? Date.UTC(y, m - 1, d, 23, 59, 59)
      : Date.UTC(y, m - 1, d, 0, 0, 0);
    return Math.floor(utcMs / 1000) - tzOffsetMinutes * 60;
  }
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    return num > 10_000_000_000 ? Math.floor(num / 1000) : num;
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return Math.floor(parsed / 1000);
  }
  return undefined;
}

function buildEpochFilter(
  lowerEpoch?: number,
  upperEpoch?: number,
): FindOperator<number> | undefined {
  if (lowerEpoch !== undefined && upperEpoch !== undefined && lowerEpoch <= upperEpoch) {
    return Between(lowerEpoch, upperEpoch);
  }
  if (lowerEpoch !== undefined) {
    return MoreThanOrEqual(lowerEpoch);
  }
  if (upperEpoch !== undefined) {
    return LessThanOrEqual(upperEpoch);
  }
  return undefined;
}

function parseDateBound(
  bound: string | undefined,
  isUpper: boolean,
  tzOffsetMinutes: number,
): { kind: 'dateKey'; value: string } | { kind: 'epoch'; value: number } | null {
  if (!bound || !bound.trim()) return null;
  const trimmed = bound.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { kind: 'dateKey', value: trimmed };
  }
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    const epoch = num > 10_000_000_000 ? Math.floor(num / 1000) : num;
    return { kind: 'epoch', value: epoch };
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    const epoch = Math.floor(parsed / 1000);
    if (trimmed.length <= 10) {
      return { kind: 'dateKey', value: epochToDateKey(epoch, tzOffsetMinutes) };
    }
    return { kind: 'epoch', value: isUpper ? epoch : epoch };
  }
  return null;
}

export function matchesDateBounds(
  tx: Pick<OrgUnifiedTransactionDto, 'transactionDate' | 'dateKey'>,
  fromDate?: string,
  toDate?: string,
  tzOffsetMinutes = 330,
): boolean {
  const lower = parseDateBound(fromDate, false, tzOffsetMinutes);
  const upper = parseDateBound(toDate, true, tzOffsetMinutes);

  if (lower) {
    if (lower.kind === 'dateKey' && tx.dateKey < lower.value) return false;
    if (lower.kind === 'epoch' && tx.transactionDate < lower.value) return false;
  }
  if (upper) {
    if (upper.kind === 'dateKey' && tx.dateKey > upper.value) return false;
    if (upper.kind === 'epoch' && tx.transactionDate > upper.value) return false;
  }
  return true;
}

export function matchesCategoryFilter(
  tx: OrgUnifiedTransactionDto,
  categoryFilter: string,
  allocInvoiceMetaMap?: Map<string, { categories: string[]; sourceTypes: string[] }>,
): boolean {
  if (!categoryFilter || categoryFilter === 'all') return true;
  const normalized = categoryFilter.trim().toLowerCase();
  if (normalized === 'credit') return tx.direction === 'Credit';
  if (normalized === 'debit') return tx.direction === 'Debit';
  if (normalized === 'due_cleared') return tx.isDueCleared;
  if (normalized === 'due_collection') return tx.category === 'Due Collection' || tx.category === 'Due Cleared';
  if (normalized === 'expenses') return tx.category === 'Operating Expense';
  if (normalized === 'purchase') return tx.category === 'Supplier Purchase';
  if (normalized === 'refund') return tx.category === 'Customer Refund' || tx.category === 'Sales Return Refund';
  if (normalized === 'referral' || normalized === 'referral payout') return tx.category === 'Referral Payout';

  if (normalized === 'service') {
    if (tx.moduleGroup === 'service' || tx.category === 'Service Payment' || tx.category === 'AMC Subscription') {
      return true;
    }
    if (tx.sourceModule === 'expense' && (tx.remarks || '').toLowerCase().includes('service ')) {
      return true;
    }
    const allocMeta = allocInvoiceMetaMap?.get(tx.id);
    if (allocMeta) {
      return allocMeta.categories.some((cat, idx) => isServiceInvoiceMeta(cat, allocMeta.sourceTypes[idx]));
    }
    return false;
  }

  if (normalized === 'product') {
    if (
      tx.moduleGroup === 'product' ||
      tx.category === 'Product Sale' ||
      tx.category === 'Supplier Purchase'
    ) {
      return true;
    }
    if (tx.category === 'Sale Payment') return true;
    const allocMeta = allocInvoiceMetaMap?.get(tx.id);
    if (allocMeta) {
      return allocMeta.categories.some((cat) => {
        const lowerCat = cat.toLowerCase();
        return lowerCat === 'product sale' || lowerCat === 'spare part sale' || lowerCat === 'combined sale';
      });
    }
    return false;
  }

  return tx.category.toLowerCase() === normalized;
}

/**
 * Pure deterministic projection of all organization financial events into a
 * deduplicated chronological ledger list with exact paise safety.
 */
export function projectOrgTransactions(
  dataset: OrgLedgerDataset,
  tzOffsetMinutes = 330,
): {
  transactions: OrgUnifiedTransactionDto[];
  allocInvoiceMetaMap: Map<string, { categories: string[]; sourceTypes: string[] }>;
} {
  const modeMap = new Map<string, string>(
    dataset.paymentModes.map((m) => [m.paymentModeId, m.name]),
  );
  const customerMap = new Map<string, Customer>(
    dataset.customers.map((c) => [c.customerId, c]),
  );
  const invoiceMap = new Map<string, Invoice>(
    dataset.invoices.map((inv) => [inv.invoiceId, inv]),
  );
  const purchaseOrderMap = new Map<string, PurchaseOrder>(
    dataset.purchaseOrders.map((po) => [po.purchaseOrderId, po]),
  );
  const salesOrderMap = new Map<string, SalesOrder>(
    dataset.salesOrders.map((so) => [so.salesOrderId, so]),
  );
  const serviceRequestMap = new Map<string, CustomerServiceRequest>(
    (dataset.serviceRequests ?? []).map((sr) => [sr.serviceRequestId, sr]),
  );
  const complaintBySrMap = new Map<string, { complaintId: string; complaintNumber: string }>(
    (dataset.complaints ?? []).map((cmp) => [
      cmp.serviceRequestId,
      { complaintId: cmp.complaintId, complaintNumber: cmp.complaintNumber },
    ]),
  );
  const buildAgentHandover = (
    serviceRequestId: string | null,
    paymentMode: string,
  ): ServiceAgentHandoverDto | null => {
    if (!serviceRequestId) return null;
    const sr = serviceRequestMap.get(serviceRequestId);
    if (!sr) return null;
    const { collectedPaise, submittedPaise, pendingPaise } = computeHandoverAmounts({
      customerPaidAmount: sr.customerPaidAmount,
      officeVerifiedCash: sr.officeVerifiedCash,
      cashHandedOver: sr.cashHandedOver,
      cashShortfall: sr.cashShortfall,
      paymentMode: sr.paymentMode || paymentMode,
    });
    const collectedAmount = fromPaise(collectedPaise);
    const submittedAmount = fromPaise(submittedPaise);
    const remainingAmount = fromPaise(pendingPaise);
    if (!sr.technicianName && collectedAmount <= 0 && remainingAmount <= 0 && !sr.shortfallReason) {
      return null;
    }
    return {
      technicianId: sr.technicianId || null,
      technicianName: sr.technicianName || 'Service Agent',
      collectedAmount,
      submittedAmount,
      remainingAmount,
      shortfallReason: sr.shortfallReason || null,
      settlementNotes: sr.shortfallSettlementNotes || null,
    };
  };
  const creditNoteCodeSet = new Set<string>(
    dataset.creditNotes.map((cn) => cn.code),
  );

  // Map PaymentAllocations by paymentTransactionId
  const allocsByTxId = new Map<string, PaymentAllocation[]>();
  for (const alloc of dataset.allocations) {
    const list = allocsByTxId.get(alloc.paymentTransactionId) ?? [];
    list.push(alloc);
    allocsByTxId.set(alloc.paymentTransactionId, list);
  }

  // Build deduplication sets matching CustomerLedger behavior
  const completedPtReceipts = new Set<string>();
  const completedPtIds = new Set<string>();
  for (const pt of dataset.paymentTransactions) {
    if (pt.status === 'Completed') {
      completedPtReceipts.add(pt.receiptNumber);
      completedPtIds.add(pt.paymentTransactionId);
    }
  }

  // Track Invoices keyed by sourceId and uppercased invoiceNumber for SalesOrder dedup
  const invoiceBySourceOrCode = new Map<string, Invoice>();
  for (const inv of dataset.invoices) {
    if (inv.sourceId && inv.sourceType === 'sales_order') {
      invoiceBySourceOrCode.set(inv.sourceId, inv);
    }
    if (inv.invoiceNumber) {
      invoiceBySourceOrCode.set(inv.invoiceNumber.trim().toUpperCase(), inv);
    }
  }

  // Track Invoices already represented by a non-reversed InvoicePayment or PaymentAllocation
  const invoiceIdsWithPayments = new Set<string>();
  for (const ip of dataset.invoicePayments) {
    if (!ip.isReversed) {
      invoiceIdsWithPayments.add(ip.invoiceId);
    }
  }
  for (const pt of dataset.paymentTransactions) {
    if (pt.status === 'Reversed' || pt.status === 'Cancelled') continue;
    const allocs = allocsByTxId.get(pt.paymentTransactionId) ?? [];
    for (const alloc of allocs) {
      invoiceIdsWithPayments.add(alloc.invoiceId);
    }
  }

  // Sum non-reversed InvoicePayment amounts per invoice
  const invoicePaymentsTotalPaiseByInvId = new Map<string, number>();
  for (const ip of dataset.invoicePayments) {
    if (ip.isReversed) continue;
    const prev = invoicePaymentsTotalPaiseByInvId.get(ip.invoiceId) ?? 0;
    invoicePaymentsTotalPaiseByInvId.set(ip.invoiceId, prev + toPaise(Number(ip.amount || 0)));
  }

  const results: OrgUnifiedTransactionDto[] = [];
  const allocInvoiceMetaMap = new Map<string, { categories: string[]; sourceTypes: string[] }>();

  // Pre-index Credit Note deposit installments so we project each installment individually
  // and never double-count the header credit_notes row or legacy advance-adjustment PaymentTransaction.
  const creditNoteMap = new Map(dataset.creditNotes.map((cn) => [cn.creditNoteId, cn]));
  const cnIdsWithInstallments = new Set<string>();
  const cnPaymentTxIdsWithInstallments = new Set<string>();
  for (const cnp of dataset.creditNotePayments ?? []) {
    if (cnp.isDeleted) continue;
    cnIdsWithInstallments.add(cnp.creditNoteId);
    const parentCn = creditNoteMap.get(cnp.creditNoteId);
    if (parentCn?.paymentTransactionId) {
      cnPaymentTxIdsWithInstallments.add(parentCn.paymentTransactionId);
    }
  }

  // 1. PaymentTransaction receipts (REC-xxxxx)
  for (const pt of dataset.paymentTransactions) {
    if (cnPaymentTxIdsWithInstallments.has(pt.paymentTransactionId)) continue;
    if (pt.paymentMode === 'Credit Note') continue;
    const amountPaise = toPaise(Number(pt.totalAmount || 0));
    if (amountPaise <= 0) continue;

    const allocs = allocsByTxId.get(pt.paymentTransactionId) ?? [];
    const invNumbers: string[] = [];
    const invIds: string[] = [];
    const invCats: string[] = [];
    const invSources: string[] = [];
    let clearedCount = 0;

    for (const alloc of allocs) {
      const inv = invoiceMap.get(alloc.invoiceId);
      if (inv) {
        invNumbers.push(inv.invoiceNumber);
        invIds.push(inv.invoiceId);
        invCats.push(inv.invoiceCategory || 'General');
        invSources.push(inv.sourceType || 'sales_order');
      }
      if (toPaise(Number(alloc.newBalanceDue || 0)) <= 0) {
        clearedCount += 1;
      }
    }

    if (invCats.length > 0) {
      allocInvoiceMetaMap.set(pt.paymentTransactionId, {
        categories: invCats,
        sourceTypes: invSources,
      });
    }

    const isDueCleared = pt.status === 'Completed' && clearedCount > 0;
    const allocatedPaise = toPaise(Number(pt.allocatedAmount || 0));
    let category: OrgTransactionCategory = 'Due Collection';
    if (isDueCleared) {
      category = 'Due Cleared';
    } else if (allocatedPaise <= 0) {
      category = 'Advance Payment';
    }

    const allService = invCats.length > 0 && invCats.every((cat, i) => isServiceInvoiceMeta(cat, invSources[i]));
    const allProduct = invCats.length > 0 && invCats.every((cat) => cat.toLowerCase() === 'product sale');
    const moduleGroup: OrgUnifiedTransactionDto['moduleGroup'] = allService
      ? 'service'
      : allProduct
        ? 'product'
        : allocatedPaise <= 0
          ? 'advance'
          : 'due';

    const docDisplay = invNumbers.length > 0 ? invNumbers.join(', ') : pt.receiptNumber;
    const normalizedStatus: OrgUnifiedTransactionDto['status'] =
      pt.status === 'Reversed' ? 'Reversed' : pt.status === 'Cancelled' ? 'Cancelled' : 'Completed';

    const primaryInv = invIds.length === 1 ? invoiceMap.get(invIds[0]) : undefined;
    const ptTotal = primaryInv ? Number(primaryInv.grandTotal || 0) : null;
    const ptDue = primaryInv ? Math.max(0, Number(primaryInv.balanceDue || 0)) : null;
    const ptDocStatus: OrgUnifiedTransactionDto['documentStatus'] =
      normalizedStatus === 'Reversed'
        ? 'Reversed'
        : primaryInv
          ? ptDue! <= 0
            ? 'Paid'
            : Number(primaryInv.amountPaid || 0) > 0
              ? 'Partially Paid'
              : 'Due'
          : normalizedStatus === 'Completed'
            ? 'Completed'
            : 'Pending';

    const ptTxDate =
      pt.paymentDate && pt.paymentDate % 86400 !== 0
        ? pt.paymentDate
        : pt.createdDate || pt.paymentDate;

    results.push({
      id: pt.paymentTransactionId,
      code: pt.receiptNumber,
      direction: 'Credit',
      category,
      moduleGroup,
      sourceModule: 'payment_transaction',
      partyType: 'Customer',
      partyId: pt.customerId,
      partyName: pt.customerName,
      partyPhone: pt.customerPhone || null,
      documentType: 'receipt',
      documentId: invIds[0] || pt.paymentTransactionId,
      documentNumber: docDisplay,
      receiptNumber: pt.receiptNumber,
      paymentMode: pt.paymentMode,
      channel: normalizePaymentChannel(pt.paymentMode),
      referenceNo: pt.transactionReference || null,
      amount: fromPaise(amountPaise),
      transactionDate: ptTxDate,
      dateKey: epochToDateKey(ptTxDate, tzOffsetMinutes),
      status: normalizedStatus,
      isRealized: normalizedStatus === 'Completed',
      isDueCleared,
      clearedInvoicesCount: isDueCleared ? clearedCount : 0,
      allocatedInvoiceNumbers: invNumbers,
      remarks: pt.notes || (isDueCleared ? `Cleared ${invNumbers.join(', ')}` : null),
      attachmentUrl: null,
      documentTotal: ptTotal,
      remainingDue: ptDue,
      documentStatus: ptDocStatus,
    });
  }

  // Pre-merge multiple service_closure InvoicePayments for the same invoice into one logical row with channelSplit
  const serviceClosureByInvoiceId = new Map<string, InvoicePayment[]>();
  const nonGroupedInvoicePayments: InvoicePayment[] = [];
  for (const ip of dataset.invoicePayments) {
    if (ip.isReversed) continue;
    if (ip.paymentTransactionId || ip.receiptNumber) continue;
    if (ip.paymentMode === 'Credit Note') continue;
    if (
      ip.referenceNo &&
      (completedPtReceipts.has(ip.referenceNo) ||
        completedPtIds.has(ip.referenceNo) ||
        creditNoteCodeSet.has(ip.referenceNo))
    ) {
      continue;
    }
    if (ip.paymentSource === 'service_closure') {
      const list = serviceClosureByInvoiceId.get(ip.invoiceId) ?? [];
      list.push(ip);
      serviceClosureByInvoiceId.set(ip.invoiceId, list);
    } else {
      nonGroupedInvoicePayments.push(ip);
    }
  }

  const normalizedInvoicePayments: Array<{
    ip: InvoicePayment;
    mergedAmountPaise?: number;
    mergedPaymentMode?: string;
    channelSplit?: Array<{ channel: NormalizedPaymentChannel; amount: number }> | null;
  }> = nonGroupedInvoicePayments.map((ip) => ({ ip }));

  for (const group of serviceClosureByInvoiceId.values()) {
    const sortedGroup = [...group].sort(
      (a, b) =>
        Number(a.paymentDate || 0) - Number(b.paymentDate || 0) ||
        Number(a.createdDate || 0) - Number(b.createdDate || 0),
    );
    if (sortedGroup.length === 1) {
      const only = sortedGroup[0];
      const split = parseHandoverSplitFromNotes(only.notes, Number(only.amount || 0));
      normalizedInvoicePayments.push({
        ip: only,
        channelSplit: split,
      });
    } else {
      const primary = sortedGroup[0];
      let totalPaise = 0;
      const byChannelPaise = new Map<NormalizedPaymentChannel, number>();
      for (const item of sortedGroup) {
        const p = toPaise(Number(item.amount || 0));
        if (p <= 0) continue;
        totalPaise += p;
        const ch = normalizePaymentChannel(item.paymentMode);
        byChannelPaise.set(ch, (byChannelPaise.get(ch) ?? 0) + p);
      }
      const split = Array.from(byChannelPaise.entries()).map(([channel, p]) => ({
        channel,
        amount: fromPaise(p),
      }));
      const modeLabel =
        split.length > 1
          ? split.map((s) => s.channel).join(' + ')
          : split[0]?.channel || primary.paymentMode;
      normalizedInvoicePayments.push({
        ip: primary,
        mergedAmountPaise: totalPaise,
        mergedPaymentMode: modeLabel,
        channelSplit: split.length > 0 ? split : null,
      });
    }
  }

  // 2. Unlinked InvoicePayment entries (Sales billing, Customer Product adding, Service Booking, AMC, legacy settlements)
  for (const entry of normalizedInvoicePayments) {
    const ip = entry.ip;
    const amountPaise = entry.mergedAmountPaise ?? toPaise(Number(ip.amount || 0));
    if (amountPaise <= 0) continue;

    const inv = invoiceMap.get(ip.invoiceId);
    const invCategory = inv?.invoiceCategory || 'General';
    const invSourceType = inv?.sourceType || 'sales_order';
    const invBalancePaise = inv ? toPaise(Number(inv.balanceDue || 0)) : -1;

    let category: OrgTransactionCategory = 'Sale Payment';
    let moduleGroup: OrgUnifiedTransactionDto['moduleGroup'] = 'sales';
    let isDueCleared = false;

    const explicitSource = ip.paymentSource || null;
    const isDueSettlement =
      explicitSource === 'due_settlement' ||
      (!explicitSource && isDueSettlementNote(ip.notes));

    if (isDueSettlement) {
      isDueCleared = invBalancePaise === 0;
      category = isDueCleared ? 'Due Cleared' : 'Due Collection';
      moduleGroup = isServiceInvoiceMeta(invCategory, invSourceType) ? 'service' : 'due';
    } else if (explicitSource === 'amc_activation' || isAmcInvoiceMeta(invCategory, invSourceType)) {
      category = 'AMC Subscription';
      moduleGroup = 'service';
    } else if (explicitSource === 'service_closure' || isServiceInvoiceMeta(invCategory, invSourceType)) {
      category = 'Service Payment';
      moduleGroup = 'service';
    } else if (invCategory.toLowerCase() === 'product sale') {
      category = 'Product Sale';
      moduleGroup = 'product';
    }

    const cust = (inv?.customerId && customerMap.get(inv.customerId)) || (ip.customerId ? customerMap.get(ip.customerId) : undefined);
    const partyName = inv?.customerName || cust?.name || 'Customer';
    const partyPhone = inv?.customerPhone || cust?.phone || null;
    const invNumber = inv?.invoiceNumber || 'INVOICE';

    const invTotal = inv ? Number(inv.grandTotal || 0) : fromPaise(amountPaise);
    const invDue = inv ? Math.max(0, Number(inv.balanceDue || 0)) : 0;
    const invDocStatus: OrgUnifiedTransactionDto['documentStatus'] =
      invDue <= 0 ? 'Paid' : Number(inv?.amountPaid || 0) > 0 ? 'Partially Paid' : 'Due';

    const serviceRequestId =
      category === 'Service Payment' &&
      inv?.sourceId &&
      (inv.sourceType === 'service_booking' ||
        inv.sourceType === 'service_request' ||
        inv.sourceType === 'service_closure')
        ? inv.sourceId
        : null;
    if (serviceRequestId) {
      const sr = serviceRequestMap.get(serviceRequestId);
      if (sr && sr.approvalStatus === 'pending') continue;
    }

    const effectiveMode = entry.mergedPaymentMode || ip.paymentMode;
    const cleanRemarks = stripHandoverSplitPrefix(ip.notes) || `${invCategory} payment`;

    results.push({
      id: ip.paymentId,
      code: `${invNumber}-PAY`,
      direction: 'Credit',
      category,
      moduleGroup,
      sourceModule: 'invoice_payment',
      partyType: 'Customer',
      partyId: inv?.customerId ?? ip.customerId ?? null,
      partyName,
      partyPhone,
      documentType: 'invoice',
      documentId: inv?.invoiceId ?? ip.invoiceId,
      documentNumber: invNumber,
      receiptNumber: null,
      paymentMode: effectiveMode,
      channel: normalizePaymentChannel(effectiveMode),
      referenceNo: ip.referenceNo || null,
      amount: fromPaise(amountPaise),
      transactionDate: ip.paymentDate,
      dateKey: epochToDateKey(ip.paymentDate, tzOffsetMinutes),
      status: 'Completed',
      isRealized: true,
      isDueCleared,
      clearedInvoicesCount: isDueCleared ? 1 : 0,
      allocatedInvoiceNumbers: inv ? [inv.invoiceNumber] : [],
      remarks: (() => {
        const base = cleanRemarks || `${invCategory} payment`;
        const advAmt = inv ? Number(inv.advanceAppliedAmount || 0) : 0;
        if (advAmt > 0 && !/used from (credit note|advance)/i.test(base)) {
          return `₹${advAmt} used from credit note, ₹${fromPaise(amountPaise)} paid`;
        }
        return base;
      })(),
      attachmentUrl: null,
      documentTotal: invTotal,
      remainingDue: invDue,
      documentStatus: invDocStatus,
      serviceRequestId,
      serviceScheduledDate: serviceRequestId ? (serviceRequestMap.get(serviceRequestId)?.scheduledDate ?? null) : null,
      serviceCompletedDate: serviceRequestId ? (serviceRequestMap.get(serviceRequestId)?.completedDate ?? null) : null,
      complaintId: serviceRequestId ? (complaintBySrMap.get(serviceRequestId)?.complaintId ?? null) : null,
      complaintNumber: serviceRequestId ? (complaintBySrMap.get(serviceRequestId)?.complaintNumber ?? null) : null,
      agentHandover: buildAgentHandover(serviceRequestId, effectiveMode),
      channelSplit: entry.channelSplit ?? null,
    });
  }

  // 2b. Unpaid invoices without InvoicePayment rows (Service Warranty/AMC ₹0, Approved Service Due, or Unpaid Sales/AMC Due)
  for (const inv of dataset.invoices) {
    if (inv.isDeleted || inv.status === 'Cancelled' || inv.status === 'Void' || inv.status === 'Draft') continue;
    if (invoiceIdsWithPayments.has(inv.invoiceId) || toPaise(Number(inv.amountPaid || 0)) > 0) continue;

    const invCat = (inv.invoiceCategory || '').trim().toLowerCase();
    const invSrc = (inv.sourceType || '').trim().toLowerCase();
    const isServiceBookingInvoice =
      invCat === 'service booking' ||
      invSrc === 'service_booking' ||
      invSrc === 'service_request' ||
      invSrc === 'service_closure';
    const isAmcInvoice = isAmcInvoiceMeta(inv.invoiceCategory, inv.sourceType);
    const zeroSr = isServiceBookingInvoice && inv.sourceId ? serviceRequestMap.get(inv.sourceId) : undefined;
    if (isServiceBookingInvoice && zeroSr && zeroSr.approvalStatus === 'pending') continue;

    const grandPaise = toPaise(Number(inv.grandTotal || 0));
    const balPaise = toPaise(Number(inv.balanceDue || 0));
    const isZeroCovered = isServiceBookingInvoice && grandPaise === 0 && balPaise === 0;
    const isApprovedUnpaidDue = isServiceBookingInvoice
      ? balPaise > 0 && zeroSr?.approvalStatus === 'approved'
      : balPaise > 0;
    if (!isZeroCovered && !isApprovedUnpaidDue) {
      continue;
    }

    const cust = inv.customerId ? customerMap.get(inv.customerId) : undefined;
    const partyName = inv.customerName || cust?.name || 'Customer';
    const partyPhone = inv.customerPhone || cust?.phone || null;
    const invNumber = inv.invoiceNumber || 'INVOICE';
    const invEpoch = inv.invoiceDate || inv.createdDate;
    const createdEpoch = inv.createdDate || invEpoch;
    const txDate =
      invEpoch &&
      createdEpoch &&
      epochToDateKey(invEpoch, tzOffsetMinutes) === epochToDateKey(createdEpoch, tzOffsetMinutes)
        ? createdEpoch
        : invEpoch;

    const rowCategory: OrgTransactionCategory = isServiceBookingInvoice
      ? 'Service Payment'
      : isAmcInvoice
        ? 'AMC Subscription'
        : 'Product Sale';
    const rowModuleGroup = isServiceBookingInvoice || isAmcInvoice ? 'service' : 'product';

    const zeroSrType = (zeroSr?.serviceType || '').trim().toLowerCase();
    const zeroSrCat = (zeroSr?.serviceCategory || '').trim().toLowerCase();
    const coverageType: 'AMC' | 'Warranty' | null = isZeroCovered
      ? zeroSrType === 'amc' || zeroSrCat.includes('amc')
        ? 'AMC'
        : zeroSrType === 'warranty' || zeroSrCat.includes('warranty')
          ? 'Warranty'
          : null
      : null;
    const coverageWaiverAmount = isZeroCovered
      ? Math.max(0, Number(zeroSr?.coverageWaiverAmount ?? 0))
      : null;
    const coverageModeLabel =
      coverageType === 'AMC'
        ? 'AMC Covered'
        : coverageType === 'Warranty'
          ? 'Warranty Covered'
          : 'Warranty / Covered';
    const coverageRemarks =
      coverageType && (coverageWaiverAmount ?? 0) > 0
        ? `Covered under ${coverageType} — ₹${Number(coverageWaiverAmount).toLocaleString('en-IN')} value (zero-billing)`
        : coverageType
          ? `Covered under ${coverageType} — Zero-billing service`
          : 'Under Warranty / Zero-billing service';

    results.push({
      id: inv.invoiceId,
      code: `${invNumber}-PAY`,
      direction: 'Credit',
      category: rowCategory,
      moduleGroup: rowModuleGroup,
      sourceModule: 'invoice_payment',
      partyType: 'Customer',
      partyId: inv.customerId ?? null,
      partyName,
      partyPhone,
      documentType: 'invoice',
      documentId: inv.invoiceId,
      documentNumber: invNumber,
      receiptNumber: null,
      paymentMode: isApprovedUnpaidDue ? 'Customer Due' : coverageModeLabel,
      channel: 'Other',
      referenceNo: null,
      amount: 0,
      transactionDate: txDate,
      dateKey: epochToDateKey(txDate, tzOffsetMinutes),
      status: isApprovedUnpaidDue ? 'Pending' : 'Completed',
      isRealized: isZeroCovered,
      isDueCleared: false,
      clearedInvoicesCount: 0,
      allocatedInvoiceNumbers: [invNumber],
      remarks:
        inv.notes ||
        (isApprovedUnpaidDue
          ? isServiceBookingInvoice
            ? `Approved service invoice with ₹${Number(inv.balanceDue || 0).toLocaleString('en-IN')} customer due`
            : `Unpaid invoice with ₹${Number(inv.balanceDue || 0).toLocaleString('en-IN')} customer due`
          : coverageRemarks),
      attachmentUrl: null,
      documentTotal: Number(inv.grandTotal || 0),
      remainingDue: isApprovedUnpaidDue ? Number(inv.balanceDue || 0) : 0,
      documentStatus: isApprovedUnpaidDue
        ? inv.status === 'Partially Paid'
          ? 'Partially Paid'
          : 'Pending'
        : 'Paid',
      serviceRequestId: isServiceBookingInvoice ? (zeroSr?.serviceRequestId ?? (inv.sourceId || null)) : null,
      serviceScheduledDate: zeroSr?.scheduledDate ?? null,
      serviceCompletedDate: zeroSr?.completedDate ?? null,
      complaintId:
        isServiceBookingInvoice && (zeroSr?.serviceRequestId ?? inv.sourceId)
          ? (complaintBySrMap.get((zeroSr?.serviceRequestId ?? inv.sourceId)!)?.complaintId ?? null)
          : null,
      complaintNumber:
        isServiceBookingInvoice && (zeroSr?.serviceRequestId ?? inv.sourceId)
          ? (complaintBySrMap.get((zeroSr?.serviceRequestId ?? inv.sourceId)!)?.complaintNumber ?? null)
          : null,
      coverageType,
      coverageWaiverAmount,
      isFullCoverage: isZeroCovered ? Boolean(zeroSr?.isFullCoverage || true) : false,
      agentHandover: isServiceBookingInvoice
        ? buildAgentHandover(inv.sourceId || null, isApprovedUnpaidDue ? 'Customer Due' : coverageModeLabel)
        : null,
      channelSplit: null,
    });
  }

  // 3. Direct SalesOrderPayment fallback ONLY when not covered by unified Invoice / InvoicePayment (prevents NewBillingPage double counting)
  const sopSumBySoId = new Map<string, number>();
  for (const sop of dataset.salesOrderPayments) {
    sopSumBySoId.set(
      sop.salesOrderId,
      (sopSumBySoId.get(sop.salesOrderId) ?? 0) + toPaise(Number(sop.amount || 0)),
    );
  }
  for (const sop of dataset.salesOrderPayments) {
    const amountPaise = toPaise(Number(sop.amount || 0));
    if (amountPaise <= 0) continue;

    const so = salesOrderMap.get(sop.salesOrderId);
    if (!so) continue;

    const matchedInv =
      invoiceBySourceOrCode.get(so.salesOrderId) ||
      invoiceBySourceOrCode.get(so.code.trim().toUpperCase());

    if (matchedInv) {
      const invPaidFromIp = invoicePaymentsTotalPaiseByInvId.get(matchedInv.invoiceId) ?? 0;
      const invPaidHeader = toPaise(Number(matchedInv.amountPaid || 0));
      const sopTotalForOrder = sopSumBySoId.get(so.salesOrderId) ?? 0;
      if (Math.max(invPaidFromIp, invPaidHeader) >= sopTotalForOrder && Math.max(invPaidFromIp, invPaidHeader) > 0) {
        continue;
      }
    }

    const modeName = modeMap.get(sop.paymentModeId) || 'Cash';
    const soTotal = Number(so.grandTotal || 0);
    const soDue = Math.max(0, Number(so.balanceDue || 0));
    const soDocStatus: OrgUnifiedTransactionDto['documentStatus'] =
      soDue <= 0 ? 'Paid' : Number(so.amountPaid || 0) > 0 ? 'Partially Paid' : 'Due';
    results.push({
      id: sop.salesOrderPaymentId,
      code: `${so.code}-PAY`,
      direction: 'Credit',
      category: 'Sale Payment',
      moduleGroup: 'sales',
      sourceModule: 'sales_order_payment',
      partyType: 'Customer',
      partyId: so.customerId,
      partyName: so.customerName,
      partyPhone: so.customerPhone || null,
      documentType: 'invoice',
      documentId: so.salesOrderId,
      documentNumber: so.code,
      receiptNumber: null,
      paymentMode: modeName,
      channel: normalizePaymentChannel(modeName),
      referenceNo: sop.referenceNo || null,
      amount: fromPaise(amountPaise),
      transactionDate: sop.paymentDate,
      dateKey: epochToDateKey(sop.paymentDate, tzOffsetMinutes),
      status: 'Completed',
      isRealized: true,
      isDueCleared: false,
      clearedInvoicesCount: 0,
      allocatedInvoiceNumbers: [so.code],
      remarks: sop.notes || `Sales Order ${so.code} payment`,
      attachmentUrl: null,
      documentTotal: soTotal,
      remainingDue: soDue,
      documentStatus: soDocStatus,
    });
  }

  // 4a. Credit Note individual deposit installments (CNP-xxxxx) — supports multi-installment (10% + 10%)
  for (const cnp of dataset.creditNotePayments ?? []) {
    if (cnp.isDeleted) continue;
    const cn = creditNoteMap.get(cnp.creditNoteId);
    if (!cn || !ELIGIBLE_CN_STATUSES.has(cn.status)) continue;
    const amountPaise = toPaise(Number(cnp.amount || 0));
    if (amountPaise <= 0) continue;

    const txDate =
      cnp.paymentDate && cnp.paymentDate % 86400 !== 0
        ? cnp.paymentDate
        : cnp.createdDate || cnp.paymentDate;
    const modeName = cnp.paymentMode || 'Cash';
    const allocatedInvs = cn.convertedInvoiceNumber ? [cn.convertedInvoiceNumber] : [];

    results.push({
      id: cnp.paymentId,
      code: cnp.receiptNumber,
      direction: 'Credit',
      category: 'Credit Note Advance',
      moduleGroup: 'advance',
      sourceModule: 'credit_note',
      partyType: 'Customer',
      partyId: cn.customerId,
      partyName: cn.customerName,
      partyPhone: cn.customerPhone || null,
      documentType: 'credit_note',
      documentId: cn.creditNoteId,
      documentNumber: cn.code,
      receiptNumber: cnp.receiptNumber,
      paymentMode: modeName,
      channel: normalizePaymentChannel(modeName),
      referenceNo: cnp.referenceNo || null,
      amount: fromPaise(amountPaise),
      transactionDate: txDate,
      dateKey: epochToDateKey(txDate, tzOffsetMinutes),
      status: 'Completed',
      isRealized: true,
      isDueCleared: false,
      clearedInvoicesCount: 0,
      allocatedInvoiceNumbers: allocatedInvs,
      remarks:
        cnp.notes ||
        (cn.convertedInvoiceNumber
          ? `Deposit for ${cn.code} (converted to ${cn.convertedInvoiceNumber})`
          : cn.reason),
      attachmentUrl: null,
    });
  }

  // 4b. Legacy / non-converted Credit Note advance receipts (CN-xxxxx without installments or PaymentTransaction)
  for (const cn of dataset.creditNotes) {
    if (!ELIGIBLE_CN_STATUSES.has(cn.status)) continue;
    if (cnIdsWithInstallments.has(cn.creditNoteId)) continue;
    if (cn.paymentTransactionId) continue;
    const creditPaise = toPaise(Number(cn.creditAmount || 0));
    if (creditPaise <= 0) continue;

    // Preserve real creation clock time when issueDate is UTC midnight of the same day
    // so new Credit Notes / Advances appear at the top of Payments with accurate timestamps.
    const txDate =
      cn.issueDate && cn.issueDate % 86400 !== 0
        ? cn.issueDate
        : cn.createdDate || cn.issueDate;
    const modeName = cn.paymentMode || 'Cash';

    results.push({
      id: cn.creditNoteId,
      code: cn.code,
      direction: 'Credit',
      category: 'Credit Note Advance',
      moduleGroup: 'advance',
      sourceModule: 'credit_note',
      partyType: 'Customer',
      partyId: cn.customerId,
      partyName: cn.customerName,
      partyPhone: cn.customerPhone || null,
      documentType: 'credit_note',
      documentId: cn.creditNoteId,
      documentNumber: cn.code,
      receiptNumber: null,
      paymentMode: modeName,
      channel: normalizePaymentChannel(modeName),
      referenceNo: cn.referenceNo || null,
      amount: fromPaise(creditPaise),
      transactionDate: txDate,
      dateKey: epochToDateKey(txDate, tzOffsetMinutes),
      status: 'Completed',
      isRealized: true,
      isDueCleared: false,
      clearedInvoicesCount: 0,
      allocatedInvoiceNumbers: [],
      remarks: cn.notes || cn.reason,
      attachmentUrl: null,
    });
  }

  // 5. Supplier Purchase Order payments (Product / Stock Adding Outflows)
  const poIdsWithPayments = new Set<string>();
  for (const pop of dataset.purchaseOrderPayments) {
    const amountPaise = toPaise(Number(pop.amount || 0));
    if (amountPaise <= 0) continue;

    const po = purchaseOrderMap.get(pop.purchaseOrderId);
    if (!po) continue;
    poIdsWithPayments.add(po.purchaseOrderId);

    const modeName = modeMap.get(pop.paymentModeId) || 'Bank Transfer';
    const poCleared = toPaise(Number(po.balanceDue || 0)) <= 0;

    const poTotal = Number(po.grandTotal || 0);
    const poDue = Math.max(0, Number(po.balanceDue || 0));
    const poDocStatus: OrgUnifiedTransactionDto['documentStatus'] =
      poDue <= 0 ? 'Paid' : Number(po.amountPaid || 0) > 0 ? 'Partially Paid' : 'Due';

    results.push({
      id: pop.purchaseOrderPaymentId,
      code: `${po.code}-PAY`,
      direction: 'Debit',
      category: 'Supplier Purchase',
      moduleGroup: 'purchase',
      sourceModule: 'purchase_order_payment',
      partyType: 'Supplier',
      partyId: po.supplierId,
      partyName: po.supplierName,
      partyPhone: po.supplierPhone || null,
      documentType: 'purchase_order',
      documentId: po.purchaseOrderId,
      documentNumber: po.code,
      receiptNumber: null,
      paymentMode: modeName,
      channel: normalizePaymentChannel(modeName),
      referenceNo: pop.referenceNo || null,
      amount: fromPaise(amountPaise),
      transactionDate:
        pop.paymentDate &&
        pop.createdDate &&
        epochToDateKey(pop.paymentDate, tzOffsetMinutes) ===
          epochToDateKey(pop.createdDate, tzOffsetMinutes)
          ? pop.createdDate
          : pop.paymentDate,
      dateKey: epochToDateKey(pop.paymentDate, tzOffsetMinutes),
      status: 'Completed',
      isRealized: true,
      isDueCleared: poCleared,
      clearedInvoicesCount: poCleared ? 1 : 0,
      allocatedInvoiceNumbers: [po.code],
      remarks: pop.notes || `Stock procurement payment (${po.code})`,
      attachmentUrl: null,
      documentTotal: poTotal,
      remainingDue: poDue,
      documentStatus: poDocStatus,
    });
  }

  // 5b. Completed Purchase Orders with ₹0 paid (Unpaid / Due) so they still appear in All Transactions
  for (const po of dataset.purchaseOrders) {
    if (po.isDeleted || po.status !== 'Completed') continue;
    if (poIdsWithPayments.has(po.purchaseOrderId)) continue;
    const poTotal = Number(po.grandTotal || 0);
    if (toPaise(poTotal) <= 0) continue;
    const poDue = Math.max(0, Number(po.balanceDue ?? poTotal));
    const txDate = po.completedDate || po.poDate || po.createdDate;

    results.push({
      id: po.purchaseOrderId,
      code: po.code,
      direction: 'Debit',
      category: 'Supplier Purchase',
      moduleGroup: 'purchase',
      sourceModule: 'purchase_order_payment',
      partyType: 'Supplier',
      partyId: po.supplierId,
      partyName: po.supplierName,
      partyPhone: po.supplierPhone || null,
      documentType: 'purchase_order',
      documentId: po.purchaseOrderId,
      documentNumber: po.code,
      receiptNumber: null,
      paymentMode: 'Credit / Due',
      channel: 'Other',
      referenceNo: null,
      amount: 0,
      transactionDate: txDate,
      dateKey: epochToDateKey(txDate, tzOffsetMinutes),
      status: 'Pending',
      isRealized: false,
      isDueCleared: false,
      clearedInvoicesCount: 0,
      allocatedInvoiceNumbers: [po.code],
      remarks: po.notes || `Unpaid supplier purchase order (${po.code})`,
      attachmentUrl: null,
      documentTotal: poTotal,
      remainingDue: poDue,
      documentStatus: poDue > 0 ? 'Due' : 'Paid',
    });
  }

  // 6. Operating & Technician Expenses (EXP-xxxxx)
  for (const exp of dataset.expenses) {
    if (exp.paidBy === 'Cash Collected Retention') {
      continue;
    }
    const amountPaise = toPaise(Number(exp.amount || 0));
    if (amountPaise <= 0) continue;

    const { transactionDate, dateKey } = resolveExpenseTimestamps(
      exp.expenseDate,
      exp.createdDate,
      tzOffsetMinutes,
    );
    const partyDisplay =
      exp.paidTo || exp.technicianName || `${exp.expenseFor || 'Office'} · ${exp.expenseCategory}`;
    const isServiceShortfall = (exp.notes || '').toLowerCase().includes('service ');

    results.push({
      id: exp.expenseId,
      code: exp.code || exp.expenseNumber,
      direction: 'Debit',
      category: 'Operating Expense',
      moduleGroup: isServiceShortfall ? 'service' : 'expense',
      sourceModule: 'expense',
      partyType: exp.expenseFor === 'Technician' ? 'Staff' : 'Expense',
      partyId: exp.technicianId,
      partyName: partyDisplay,
      partyPhone: null,
      documentType: 'expense',
      documentId: exp.expenseId,
      documentNumber: exp.code || exp.expenseNumber,
      receiptNumber: null,
      paymentMode: exp.paymentMode,
      channel: normalizePaymentChannel(exp.paymentMode),
      referenceNo: exp.paidBy || null,
      amount: fromPaise(amountPaise),
      transactionDate,
      dateKey,
      status: 'Completed',
      isRealized: true,
      isDueCleared: false,
      clearedInvoicesCount: 0,
      allocatedInvoiceNumbers: [],
      remarks: exp.description || exp.notes || exp.expenseCategory,
      attachmentUrl: exp.receiptUrl || null,
    });
  }

  // 7. Customer Advance / Credit Note Refunds (RFD-xxxxx)
  for (const rfd of dataset.customerRefunds) {
    const amountPaise = toPaise(Number(rfd.refundAmount || 0));
    if (amountPaise <= 0) continue;

    const cust = rfd.customerId ? customerMap.get(rfd.customerId) : undefined;
    // Preserve real creation clock time when refundDate is UTC midnight
    const txDate =
      rfd.refundDate && rfd.refundDate % 86400 !== 0
        ? rfd.refundDate
        : rfd.createdDate || rfd.refundDate;
    const normalizedStatus: OrgUnifiedTransactionDto['status'] =
      rfd.status === 'Reversed' ? 'Reversed' : rfd.status === 'Cancelled' ? 'Cancelled' : 'Completed';

    results.push({
      id: rfd.refundId,
      code: rfd.code,
      direction: 'Debit',
      category: 'Customer Refund',
      moduleGroup: 'refund',
      sourceModule: 'customer_refund',
      partyType: 'Customer',
      partyId: rfd.customerId,
      partyName: cust?.name || 'Customer',
      partyPhone: cust?.phone || null,
      documentType: 'refund',
      documentId: rfd.refundId,
      documentNumber: rfd.code,
      receiptNumber: rfd.code,
      paymentMode: rfd.paymentMode,
      channel: normalizePaymentChannel(rfd.paymentMode),
      referenceNo: rfd.referenceNo || null,
      amount: fromPaise(amountPaise),
      transactionDate: txDate,
      dateKey: epochToDateKey(txDate, tzOffsetMinutes),
      status: normalizedStatus,
      isRealized: normalizedStatus === 'Completed',
      isDueCleared: false,
      clearedInvoicesCount: 0,
      allocatedInvoiceNumbers: [],
      remarks: rfd.notes || `Advance refund (${rfd.refundSource})`,
      attachmentUrl: null,
    });
  }

  // 8. Sales Returns issued as Cash/Digital Refund (SRTN-xxxxx)
  for (const sr of dataset.salesReturns) {
    if (sr.resolution !== 'Refund' || sr.status === 'Cancelled') continue;
    const amountPaise = toPaise(Number(sr.totalReturnAmount || 0));
    if (amountPaise <= 0) continue;

    const modeName = (sr.paymentModeId && modeMap.get(sr.paymentModeId)) || 'Cash';
    const txDate = sr.returnDate || sr.createdDate;

    results.push({
      id: sr.salesReturnId,
      code: sr.code,
      direction: 'Debit',
      category: 'Sales Return Refund',
      moduleGroup: 'refund',
      sourceModule: 'sales_return',
      partyType: 'Customer',
      partyId: sr.customerId,
      partyName: sr.customerName,
      partyPhone: sr.customerPhone || null,
      documentType: 'sales_return',
      documentId: sr.salesOrderId,
      documentNumber: `${sr.salesOrderCode} (${sr.code})`,
      receiptNumber: null,
      paymentMode: modeName,
      channel: normalizePaymentChannel(modeName),
      referenceNo: sr.refundReference || null,
      amount: fromPaise(amountPaise),
      transactionDate: txDate,
      dateKey: epochToDateKey(txDate, tzOffsetMinutes),
      status: 'Completed',
      isRealized: true,
      isDueCleared: false,
      clearedInvoicesCount: 0,
      allocatedInvoiceNumbers: [sr.salesOrderCode],
      remarks: sr.notes || `Sales Return Refund (${sr.code})`,
      attachmentUrl: null,
    });
  }

  // 9. Paid Referral Commissions & Wallet Payouts (Referral Payouts)
  const referralMap = new Map((dataset.referrals || []).map((r) => [r.referralId, r]));
  for (const payout of dataset.referralPayouts || []) {
    const isCompleted = payout.status === 'Completed';
    const isReversed = payout.status === 'Reversed';
    if (!isCompleted && !isReversed) continue;

    const amountPaise = toPaise(Number(payout.amount || 0));
    if (amountPaise <= 0) continue;

    const ref = referralMap.get(payout.referralId);
    const txDate = payout.paidAt || payout.updatedDate || payout.createdDate;
    const payMode = payout.paymentMode || 'Bank Transfer';

    results.push({
      id: payout.referralPayoutId,
      code: payout.payoutCode,
      direction: 'Debit',
      category: 'Referral Payout',
      moduleGroup: 'referral',
      sourceModule: 'referral_commission',
      partyType: 'Referral',
      partyId: payout.referralId,
      partyName: ref?.name || 'Referral Partner',
      partyPhone: ref?.phone || null,
      documentType: 'referral_payout',
      documentId: payout.referralId,
      documentNumber: payout.payoutCode,
      receiptNumber: payout.paymentReference || null,
      paymentMode: payMode,
      channel: normalizePaymentChannel(payMode),
      referenceNo: payout.paymentReference || null,
      amount: fromPaise(amountPaise),
      transactionDate: txDate,
      dateKey: epochToDateKey(txDate, tzOffsetMinutes),
      status: isReversed ? 'Reversed' : 'Completed',
      isRealized: isCompleted,
      isDueCleared: false,
      clearedInvoicesCount: 0,
      allocatedInvoiceNumbers: [],
      remarks: payout.notes || `Referral commission payout (${payout.payoutCode})`,
      attachmentUrl: null,
    });
  }

  for (const comm of dataset.referralCommissions || []) {
    const isPaid = comm.status === 'Paid';
    const isPostPaidReversed = comm.status === 'Reversed' && Boolean(comm.paidAt);
    if (!isPaid && !isPostPaidReversed) continue;

    const amountPaise = toPaise(Number(comm.commissionAmount || 0));
    if (amountPaise <= 0) continue;

    const ref = referralMap.get(comm.referralId);
    const txDate = comm.paidAt || comm.updatedDate || comm.createdDate;
    const payMode = comm.paymentMode || 'Bank Transfer';

    results.push({
      id: comm.referralCommissionId,
      code: ref?.code || comm.invoiceNumber || comm.referralCommissionId.slice(0, 8),
      direction: 'Debit',
      category: 'Referral Payout',
      moduleGroup: 'referral',
      sourceModule: 'referral_commission',
      partyType: 'Referral',
      partyId: comm.referralId,
      partyName: ref?.name || 'Referral Partner',
      partyPhone: ref?.phone || null,
      documentType: 'referral_payout',
      documentId: comm.referralId,
      documentNumber: comm.invoiceNumber || ref?.code || 'Commission Payout',
      receiptNumber: comm.paymentReference || null,
      paymentMode: payMode,
      channel: normalizePaymentChannel(payMode),
      referenceNo: comm.paymentReference || null,
      amount: fromPaise(amountPaise),
      transactionDate: txDate,
      dateKey: epochToDateKey(txDate, tzOffsetMinutes),
      status: isPostPaidReversed ? 'Reversed' : 'Completed',
      isRealized: isPaid,
      isDueCleared: false,
      clearedInvoicesCount: 0,
      allocatedInvoiceNumbers: comm.invoiceNumber ? [comm.invoiceNumber] : [],
      remarks:
        comm.paymentNotes ||
        `Referral commission for ${comm.productName}${comm.invoiceNumber ? ` (${comm.invoiceNumber})` : ''}`,
      attachmentUrl: null,
    });
  }

  results.sort((a, b) => b.transactionDate - a.transactionDate);
  return { transactions: results, allocInvoiceMetaMap };
}

export function buildOrgDayWiseLedger(
  allTransactions: OrgUnifiedTransactionDto[],
  query: OrgLedgerQuery,
  allocInvoiceMetaMap?: Map<string, { categories: string[]; sourceTypes: string[] }>,
): OrgLedgerResponseDto {
  const tzOffset = query.tzOffsetMinutes ?? 330;
  const realized = allTransactions.filter((t) => {
    if (!t.isRealized) return false;
    if (query.direction !== 'all' && t.direction !== query.direction) return false;
    if (!matchesCategoryFilter(t, query.category, allocInvoiceMetaMap)) return false;
    return true;
  });

  // Sort strictly ascending for cumulative running balance calculation
  const chronological = [...realized].sort((a, b) => a.transactionDate - b.transactionDate);

  const lower = parseDateBound(query.fromDate, false, tzOffset);
  let openingPaise = 0;
  const inRange: OrgUnifiedTransactionDto[] = [];

  for (const tx of chronological) {
    const txSignedPaise =
      tx.direction === 'Credit'
        ? toPaise(tx.amount)
        : -toPaise(tx.amount);

    const isBeforeLower =
      lower &&
      ((lower.kind === 'dateKey' && tx.dateKey < lower.value) ||
        (lower.kind === 'epoch' && tx.transactionDate < lower.value));

    if (isBeforeLower) {
      openingPaise += txSignedPaise;
      continue;
    }

    if (matchesDateBounds(tx, query.fromDate, query.toDate, tzOffset)) {
      inRange.push(tx);
    }
  }

  const byDay = new Map<string, OrgUnifiedTransactionDto[]>();
  for (const tx of inRange) {
    const list = byDay.get(tx.dateKey) ?? [];
    list.push(tx);
    byDay.set(tx.dateKey, list);
  }

  const sortedDays = Array.from(byDay.keys()).sort((a, b) => a.localeCompare(b));
  let runningPaise = openingPaise;
  let totalCreditPaise = 0;
  let totalDebitPaise = 0;

  const days: OrgDayWiseLedgerRowDto[] = sortedDays.map((dateKey) => {
    const dayTxns = byDay.get(dateKey) ?? [];
    const dayOpeningPaise = runningPaise;
    let dayCreditPaise = 0;
    let dayDebitPaise = 0;

    for (const tx of dayTxns) {
      const amtPaise = toPaise(tx.amount);
      if (tx.direction === 'Credit') {
        dayCreditPaise += amtPaise;
      } else {
        dayDebitPaise += amtPaise;
      }
    }

    const dayNetPaise = dayCreditPaise - dayDebitPaise;
    const dayClosingPaise = dayOpeningPaise + dayNetPaise;
    runningPaise = dayClosingPaise;
    totalCreditPaise += dayCreditPaise;
    totalDebitPaise += dayDebitPaise;

    return {
      dateKey,
      openingBalance: fromPaise(dayOpeningPaise),
      totalCredit: fromPaise(dayCreditPaise),
      totalDebit: fromPaise(dayDebitPaise),
      netChange: fromPaise(dayNetPaise),
      closingBalance: fromPaise(dayClosingPaise),
      transactionCount: dayTxns.length,
      transactions: [...dayTxns].sort((a, b) => b.transactionDate - a.transactionDate),
    };
  });

  // Display newest day first in UI table while preserving cumulative chronological balances
  const daysDescending = [...days].reverse();

  return {
    openingBalanceBeforeRange: fromPaise(openingPaise),
    totalCredit: fromPaise(totalCreditPaise),
    totalDebit: fromPaise(totalDebitPaise),
    netChange: fromPaise(totalCreditPaise - totalDebitPaise),
    finalClosingBalance: fromPaise(runningPaise),
    days: daysDescending,
  };
}

export function computeOrgPaymentsSummary(
  allTransactions: OrgUnifiedTransactionDto[],
  dueItems: OrgPendingDueItemDto[],
  tzOffsetMinutes = 330,
  fromDate?: string,
  toDate?: string,
  nowEpoch = Math.floor(Date.now() / 1000),
  invoices: Invoice[] = [],
  creditNotes: CreditNote[] = [],
  salesOrders: SalesOrder[] = [],
  serviceRequests: CustomerServiceRequest[] = [],
  complaints: Array<{
    complaintId: string;
    complaintNumber: string;
    serviceRequestId: string;
    isRemark?: boolean;
    createdDate?: number;
  }> = [],
  productCategoryNames: Record<string, string> = {},
): OrgPaymentsSummaryDto {
  const todayKey = epochToDateKey(nowEpoch, tzOffsetMinutes);
  const monthPrefix = todayKey.slice(0, 7);

  let openingCashPaise = 0;
  let collectedTodayPaise = 0;
  let outflowTodayPaise = 0;
  let expensesTodayPaise = 0;
  let staffCashInHandTodayPaise = 0;
  const staffCashHoldingMap = new Map<
    string,
    {
      staffId: string | null;
      staffName: string;
      collectedPaise: number;
      submittedPaise: number;
      remainingPaise: number;
      serviceCount: number;
    }
  >();

  let totalCreditPaise = 0;
  let totalDebitPaise = 0;
  let realizedCreditCount = 0;
  let realizedDebitCount = 0;
  let monthCollectedPaise = 0;
  let monthOutflowPaise = 0;
  let dueClearedCount = 0;
  let dueClearedPaise = 0;
  let totalCoveredValuePaise = 0;
  let reversedCount = 0;
  let serviceCollectedPaise = 0;
  let productCollectedPaise = 0;
  let purchasePaidPaise = 0;
  let expensePaidPaise = 0;
  let referralPayoutPaise = 0;

  const channelMap = new Map<
    NormalizedPaymentChannel,
    { creditPaise: number; debitPaise: number; count: number }
  >(CHANNEL_ORDER.map((ch) => [ch, { creditPaise: 0, debitPaise: 0, count: 0 }]));

  const todayChannelMap = new Map<
    NormalizedPaymentChannel,
    { creditPaise: number; debitPaise: number; count: number }
  >(CHANNEL_ORDER.map((ch) => [ch, { creditPaise: 0, debitPaise: 0, count: 0 }]));

  for (const tx of allTransactions) {
    if (tx.isRealized) {
      const signedPaise = tx.direction === 'Credit' ? toPaise(tx.amount) : -toPaise(tx.amount);
      if (tx.direction === 'Credit' && tx.agentHandover && tx.agentHandover.remainingAmount > 0) {
        const remPaise = toPaise(tx.agentHandover.remainingAmount);
        staffCashInHandTodayPaise += remPaise;
        const staffKey = tx.agentHandover.technicianId || tx.agentHandover.technicianName.toLowerCase();
        const existingStaff = staffCashHoldingMap.get(staffKey) ?? {
          staffId: tx.agentHandover.technicianId,
          staffName: tx.agentHandover.technicianName,
          collectedPaise: 0,
          submittedPaise: 0,
          remainingPaise: 0,
          serviceCount: 0,
        };
        existingStaff.collectedPaise += toPaise(tx.agentHandover.collectedAmount);
        existingStaff.submittedPaise += toPaise(tx.agentHandover.submittedAmount);
        existingStaff.remainingPaise += remPaise;
        existingStaff.serviceCount += 1;
        staffCashHoldingMap.set(staffKey, existingStaff);
      }
      if (tx.dateKey < todayKey) {
        openingCashPaise += signedPaise;
      } else if (tx.dateKey === todayKey) {
        if (tx.direction === 'Credit') {
          collectedTodayPaise += toPaise(tx.amount);
          if (tx.channelSplit && tx.channelSplit.length > 0) {
            for (const part of tx.channelSplit) {
              const partBucket = todayChannelMap.get(part.channel) ?? todayChannelMap.get('Other')!;
              partBucket.count += 1;
              partBucket.creditPaise += toPaise(part.amount);
            }
          } else {
            const todayBucket = todayChannelMap.get(tx.channel) ?? todayChannelMap.get('Other')!;
            todayBucket.count += 1;
            todayBucket.creditPaise += toPaise(tx.amount);
          }
        } else {
          const todayBucket = todayChannelMap.get(tx.channel) ?? todayChannelMap.get('Other')!;
          todayBucket.count += 1;
          outflowTodayPaise += toPaise(tx.amount);
          todayBucket.debitPaise += toPaise(tx.amount);
          if (tx.category === 'Operating Expense') {
            expensesTodayPaise += toPaise(tx.amount);
          }
        }
      }
    }

    if (!matchesDateBounds(tx, fromDate, toDate, tzOffsetMinutes)) continue;

    if (tx.status === 'Reversed') {
      reversedCount += 1;
    }
    if (!tx.isRealized) continue;

    const amtPaise = toPaise(tx.amount);
    if (tx.direction === 'Credit') {
      totalCreditPaise += amtPaise;
      realizedCreditCount += 1;
      if (tx.channelSplit && tx.channelSplit.length > 0) {
        for (const part of tx.channelSplit) {
          const partBucket = channelMap.get(part.channel) ?? channelMap.get('Other')!;
          partBucket.count += 1;
          partBucket.creditPaise += toPaise(part.amount);
        }
      } else {
        const chBucket = channelMap.get(tx.channel) ?? channelMap.get('Other')!;
        chBucket.count += 1;
        chBucket.creditPaise += amtPaise;
      }

      if (tx.dateKey.startsWith(monthPrefix)) {
        monthCollectedPaise += amtPaise;
      }
      if (tx.isDueCleared) {
        dueClearedCount += 1;
        dueClearedPaise += amtPaise;
      }
      if (tx.moduleGroup === 'service' || tx.category === 'Service Payment' || tx.category === 'AMC Subscription') {
        serviceCollectedPaise += amtPaise;
      }
      if (tx.moduleGroup === 'product' || tx.category === 'Product Sale' || tx.category === 'Sale Payment') {
        productCollectedPaise += amtPaise;
      }
      if (tx.coverageWaiverAmount && tx.coverageWaiverAmount > 0) {
        totalCoveredValuePaise += toPaise(Number(tx.coverageWaiverAmount));
      }
    } else {
      const chBucket = channelMap.get(tx.channel) ?? channelMap.get('Other')!;
      chBucket.count += 1;
      totalDebitPaise += amtPaise;
      realizedDebitCount += 1;
      chBucket.debitPaise += amtPaise;

      if (tx.dateKey.startsWith(monthPrefix)) {
        monthOutflowPaise += amtPaise;
      }
      if (tx.category === 'Supplier Purchase') {
        purchasePaidPaise += amtPaise;
      } else if (tx.category === 'Operating Expense') {
        expensePaidPaise += amtPaise;
      } else if (tx.category === 'Referral Payout') {
        referralPayoutPaise += amtPaise;
      }
    }
  }

  let pendingCustPaise = 0;
  let pendingCustCount = 0;
  let overdueCustPaise = 0;
  let overdueCustCount = 0;
  let pendingSupplierPaise = 0;
  let pendingSupplierCount = 0;

  for (const item of dueItems) {
    const outPaise = toPaise(item.outstandingAmount);
    if (outPaise <= 0) continue;

    if (item.dueType === 'customer_due') {
      pendingCustPaise += outPaise;
      pendingCustCount += 1;
      if (item.status === 'Overdue') {
        overdueCustPaise += outPaise;
        overdueCustCount += 1;
      }
    } else {
      pendingSupplierPaise += outPaise;
      pendingSupplierCount += 1;
    }
  }

  const channels: OrgChannelSummaryDto[] = CHANNEL_ORDER.map((channel) => {
    const bucket = channelMap.get(channel)!;
    return {
      channel,
      creditAmount: fromPaise(bucket.creditPaise),
      debitAmount: fromPaise(bucket.debitPaise),
      netAmount: fromPaise(bucket.creditPaise - bucket.debitPaise),
      count: bucket.count,
    };
  });

  const todayChannels: OrgChannelSummaryDto[] = CHANNEL_ORDER.map((channel) => {
    const bucket = todayChannelMap.get(channel)!;
    return {
      channel,
      creditAmount: fromPaise(bucket.creditPaise),
      debitAmount: fromPaise(bucket.debitPaise),
      netAmount: fromPaise(bucket.creditPaise - bucket.debitPaise),
      count: bucket.count,
    };
  });

  let periodSalesPaise = 0;
  let salesTodayPaise = 0;
  let dueTodayPaise = 0;
  for (const inv of invoices) {
    if (inv.isDeleted || inv.status === 'Cancelled' || inv.status === 'Void') continue;
    const invEpoch = inv.invoiceDate || inv.createdDate;
    const invDateKey = epochToDateKey(invEpoch, tzOffsetMinutes);
    const invTotalPaise = toPaise(Number(inv.grandTotal || 0));
    const invDuePaise = Math.max(0, toPaise(Number(inv.balanceDue || 0)));

    if (invDateKey === todayKey) {
      salesTodayPaise += invTotalPaise;
      dueTodayPaise += invDuePaise;
    }
    if (matchesDateBounds({ transactionDate: invEpoch, dateKey: invDateKey }, fromDate, toDate, tzOffsetMinutes)) {
      periodSalesPaise += invTotalPaise;
    }
  }

  const staffCashHoldingList: StaffCashHoldingSummaryDto[] = Array.from(staffCashHoldingMap.values())
    .map((item) => ({
      staffId: item.staffId,
      staffName: item.staffName,
      collectedAmount: fromPaise(item.collectedPaise),
      submittedAmount: fromPaise(item.submittedPaise),
      remainingAmount: fromPaise(item.remainingPaise),
      serviceCount: item.serviceCount,
    }))
    .sort((a, b) => b.remainingAmount - a.remainingAmount);

  // Build detailed range-aware Breakdown (defaults to todayKey when no fromDate/toDate supplied)
  const bdFromKey = fromDate || todayKey;
  const bdToKey = toDate || bdFromKey;
  const inBreakdownRange = (dateKey: string): boolean => dateKey >= bdFromKey && dateKey <= bdToKey;

  const cnNoteTypeMap = new Map<string, string>();
  for (const cn of creditNotes) {
    cnNoteTypeMap.set(cn.creditNoteId, cn.noteType || 'product');
  }
  const soSegmentMap = new Map<string, 'B2B' | 'B2C'>();
  for (const so of salesOrders) {
    soSegmentMap.set(so.salesOrderId, so.customerSegment === 'B2B' ? 'B2B' : 'B2C');
  }
  const srLookupMap = new Map<string, CustomerServiceRequest>();
  for (const sr of serviceRequests) {
    srLookupMap.set(sr.serviceRequestId, sr);
  }

  // Services, B2B/B2C & Category-wise invoice breakdown
  let svcCompletedCount = 0;
  let svcBilledPaise = 0;
  let svcPaidPaise = 0;
  let svcDuePaise = 0;
  let svcPaidCount = 0;
  let svcZeroCount = 0;
  let svcWarrantyCount = 0;
  let svcWarrantyValPaise = 0;
  let svcAmcCount = 0;
  let svcAmcValPaise = 0;
  let svcStaffHeldPaise = 0;
  let svcOpenCount = 0;
  let svcOpenDuePaise = 0;

  const svcByCatMap = new Map<
    string,
    {
      callCount: number;
      paidCount: number;
      zeroBillingCount: number;
      billedPaise: number;
      collectedPaise: number;
      duePaise: number;
      coveredPaise: number;
    }
  >();
  const svcByProdCatMap = new Map<
    string,
    {
      callCount: number;
      paidCount: number;
      zeroBillingCount: number;
      billedPaise: number;
      collectedPaise: number;
      duePaise: number;
      coveredPaise: number;
    }
  >();
  // Count all non-deleted complaints & recall remarks created in the selected breakdown range
  // (independent of whether a service invoice was created on the same day).
  let bdComplaintsCount = 0;
  let bdRemarksCount = 0;
  const seenComplaintIds = new Set<string>();
  for (const cmp of complaints) {
    if (!cmp.complaintId || seenComplaintIds.has(cmp.complaintId)) continue;
    const cmpDate = cmp.createdDate;
    if (cmpDate !== undefined) {
      const cmpKey = epochToDateKey(cmpDate, tzOffsetMinutes);
      if (!inBreakdownRange(cmpKey)) continue;
    }
    seenComplaintIds.add(cmp.complaintId);
    bdComplaintsCount += 1;
    if (cmp.isRemark) {
      bdRemarksCount += 1;
    }
  }
  const svcItems: NonNullable<OrgTodayBreakdownDto['services']['items']> = [];

  const b2b = { count: 0, billedPaise: 0, collectedPaise: 0, duePaise: 0 };
  const b2c = { count: 0, billedPaise: 0, collectedPaise: 0, duePaise: 0 };
  const catMap = new Map<string, { count: number; billedPaise: number; collectedPaise: number; duePaise: number }>();
  const salesProdCatMap = new Map<string, { count: number; billedPaise: number; collectedPaise: number; duePaise: number }>();

  for (const inv of invoices) {
    if (inv.isDeleted || inv.status === 'Cancelled' || inv.status === 'Void') continue;
    const invKey = epochToDateKey(inv.invoiceDate || inv.createdDate, tzOffsetMinutes);
    if (!inBreakdownRange(invKey)) continue;

    const totalP = toPaise(Number(inv.grandTotal || 0));
    const paidP = toPaise(Number(inv.amountPaid || 0));
    const dueP = Math.max(0, toPaise(Number(inv.balanceDue || 0)));
    const isSvc = isServiceInvoiceMeta(inv.invoiceCategory, inv.sourceType);
    const catName = (inv.invoiceCategory || 'General').trim() || 'General';

    if (isSvc) {
      svcCompletedCount += 1;
      svcBilledPaise += totalP;
      svcPaidPaise += paidP;
      svcDuePaise += dueP;
      if (totalP === 0) {
        svcZeroCount += 1;
      } else if (paidP > 0) {
        svcPaidCount += 1;
      }

      const linkedSr = inv.sourceId ? srLookupMap.get(inv.sourceId) : undefined;
      const srCatRaw = (linkedSr?.serviceCategory || '').trim();
      const srTypeRaw = (linkedSr?.serviceType || '').toLowerCase();
      const svcCategory = srCatRaw || catName || 'Service Booking';
      const waiverP = toPaise(Math.max(0, Number(linkedSr?.coverageWaiverAmount ?? 0)));

      const isAmcCall = srTypeRaw === 'amc' || svcCategory.toLowerCase().includes('amc');
      const isWarrantyCall =
        !isAmcCall && (srTypeRaw === 'warranty' || svcCategory.toLowerCase().includes('warranty'));
      const isOpenCall = dueP > 0;
      if (isOpenCall) {
        svcOpenCount += 1;
        svcOpenDuePaise += dueP;
      }

      const classifiedType: 'Warranty' | 'AMC' | 'Paid' | 'Open' = isAmcCall
        ? 'AMC'
        : isWarrantyCall
          ? 'Warranty'
          : isOpenCall
            ? 'Open'
            : 'Paid';

      const svcCatBucket = svcByCatMap.get(svcCategory) ?? {
        callCount: 0,
        paidCount: 0,
        zeroBillingCount: 0,
        billedPaise: 0,
        collectedPaise: 0,
        duePaise: 0,
        coveredPaise: 0,
      };
      svcCatBucket.callCount += 1;
      if (totalP === 0) svcCatBucket.zeroBillingCount += 1;
      else if (paidP > 0) svcCatBucket.paidCount += 1;
      svcCatBucket.billedPaise += totalP;
      svcCatBucket.collectedPaise += paidP;
      svcCatBucket.duePaise += dueP;
      svcCatBucket.coveredPaise += waiverP;
      svcByCatMap.set(svcCategory, svcCatBucket);

      const prodCatId = inv.productCategoryId || null;
      const prodCatName = (prodCatId && productCategoryNames[prodCatId]) || 'Uncategorized';
      const prodCatBucket = svcByProdCatMap.get(prodCatName) ?? {
        callCount: 0,
        paidCount: 0,
        zeroBillingCount: 0,
        billedPaise: 0,
        collectedPaise: 0,
        duePaise: 0,
        coveredPaise: 0,
      };
      prodCatBucket.callCount += 1;
      if (totalP === 0) prodCatBucket.zeroBillingCount += 1;
      else if (paidP > 0) prodCatBucket.paidCount += 1;
      prodCatBucket.billedPaise += totalP;
      prodCatBucket.collectedPaise += paidP;
      prodCatBucket.duePaise += dueP;
      prodCatBucket.coveredPaise += waiverP;
      svcByProdCatMap.set(prodCatName, prodCatBucket);

      svcItems.push({
        id: inv.invoiceId,
        requestNumber: linkedSr?.requestNumber ?? null,
        invoiceNumber: inv.invoiceNumber,
        customerName: inv.customerName || 'Customer',
        category: svcCategory,
        serviceType: classifiedType,
        billedAmount: fromPaise(totalP),
        paidAmount: fromPaise(paidP),
        dueAmount: fromPaise(dueP),
        coveredValue: fromPaise(waiverP),
      });
    } else {
      const seg =
        inv.salesSourceType === 'referral' && inv.sourceId && soSegmentMap.has(inv.sourceId)
          ? soSegmentMap.get(inv.sourceId)!
          : inv.sourceId && soSegmentMap.has(inv.sourceId)
            ? soSegmentMap.get(inv.sourceId)!
            : 'B2C';
      const target = seg === 'B2B' ? b2b : b2c;
      target.count += 1;
      target.billedPaise += totalP;
      target.collectedPaise += paidP;
      target.duePaise += dueP;

      // Exclude Service Bookings from Sales Category & Product Category breakdowns
      // (already covered in the Services & Coverage tab).
      const catBucket = catMap.get(catName) ?? { count: 0, billedPaise: 0, collectedPaise: 0, duePaise: 0 };
      catBucket.count += 1;
      catBucket.billedPaise += totalP;
      catBucket.collectedPaise += paidP;
      catBucket.duePaise += dueP;
      catMap.set(catName, catBucket);

      const invProdCatName = (inv.productCategoryId && productCategoryNames[inv.productCategoryId]) || 'Uncategorized';
      const invProdCatBucket = salesProdCatMap.get(invProdCatName) ?? { count: 0, billedPaise: 0, collectedPaise: 0, duePaise: 0 };
      invProdCatBucket.count += 1;
      invProdCatBucket.billedPaise += totalP;
      invProdCatBucket.collectedPaise += paidP;
      invProdCatBucket.duePaise += dueP;
      salesProdCatMap.set(invProdCatName, invProdCatBucket);
    }
  }

  // Transaction-level breakdown for Warranty/AMC waivers, staff held, CNs/Advances/Refunds/Dues/Outflows
  let bdInflowPaise = 0;
  let bdOutflowPaise = 0;
  let productCnCount = 0;
  let productCnPaise = 0;
  let directAdvCount = 0;
  let directAdvPaise = 0;
  let refundCount = 0;
  let refundPaise = 0;
  let bdDueClearedCount = 0;
  let bdDueClearedPaise = 0;
  let bdDueCollectionCount = 0;
  let bdDueCollectionPaise = 0;
  let expCount = 0;
  let expPaise = 0;
  let poCount = 0;
  let poPaise = 0;
  let salesRetRefundPaise = 0;
  let refPayoutPaise = 0;
  const outflowItems: NonNullable<OrgTodayBreakdownDto['outflows']['items']> = [];

  const bdChannelMap = new Map<
    NormalizedPaymentChannel,
    { creditPaise: number; debitPaise: number; count: number }
  >();
  for (const ch of CHANNEL_ORDER) {
    bdChannelMap.set(ch, { creditPaise: 0, debitPaise: 0, count: 0 });
  }

  for (const tx of allTransactions) {
    if (!inBreakdownRange(tx.dateKey)) continue;
    const amtP = toPaise(Number(tx.amount || 0));

    if (tx.coverageType === 'Warranty') {
      svcWarrantyCount += 1;
      svcWarrantyValPaise += toPaise(Number(tx.coverageWaiverAmount || 0));
    } else if (tx.coverageType === 'AMC') {
      svcAmcCount += 1;
      svcAmcValPaise += toPaise(Number(tx.coverageWaiverAmount || 0));
    }

    if (!tx.isRealized) continue;
    const chBucket = bdChannelMap.get(tx.channel) ?? { creditPaise: 0, debitPaise: 0, count: 0 };
    chBucket.count += 1;
    if (tx.direction === 'Credit') {
      chBucket.creditPaise += amtP;
    } else {
      chBucket.debitPaise += amtP;
    }
    bdChannelMap.set(tx.channel, chBucket);

    if (tx.direction === 'Credit') {
      bdInflowPaise += amtP;
      if (tx.agentHandover && Number(tx.agentHandover.remainingAmount || 0) > 0) {
        svcStaffHeldPaise += toPaise(Number(tx.agentHandover.remainingAmount || 0));
      }
      if (tx.sourceModule === 'credit_note') {
        const noteType = tx.documentId ? cnNoteTypeMap.get(tx.documentId) : 'product';
        if (noteType === 'direct') {
          directAdvCount += 1;
          directAdvPaise += amtP;
        } else {
          productCnCount += 1;
          productCnPaise += amtP;
        }
      }
      if (tx.isDueCleared) {
        bdDueClearedCount += Math.max(1, Number(tx.clearedInvoicesCount || 0));
        bdDueClearedPaise += amtP;
      } else if (tx.category === 'Due Collection') {
        bdDueCollectionCount += 1;
        bdDueCollectionPaise += amtP;
      }
    } else {
      bdOutflowPaise += amtP;
      outflowItems.push({
        id: tx.id,
        code: tx.code,
        category: tx.category,
        partyName: tx.partyName || '—',
        documentNumber: tx.documentNumber || tx.code,
        paymentMode: tx.paymentMode || 'Cash',
        amount: fromPaise(amtP),
        remarks: tx.remarks || null,
        transactionDate: tx.transactionDate,
      });
      if (tx.sourceModule === 'expense' || tx.category === 'Operating Expense') {
        expCount += 1;
        expPaise += amtP;
      } else if (tx.sourceModule === 'purchase_order_payment' || tx.category === 'Supplier Purchase') {
        poCount += 1;
        poPaise += amtP;
      } else if (tx.sourceModule === 'customer_refund' || tx.category === 'Customer Refund') {
        refundCount += 1;
        refundPaise += amtP;
      } else if (tx.sourceModule === 'sales_return' || tx.category === 'Sales Return Refund') {
        salesRetRefundPaise += amtP;
      } else if (tx.sourceModule === 'referral_commission' || tx.category === 'Referral Payout') {
        refPayoutPaise += amtP;
      }
    }
  }

  const bdChannels: OrgChannelSummaryDto[] = CHANNEL_ORDER.map((channel) => {
    const b = bdChannelMap.get(channel)!;
    return {
      channel,
      creditAmount: fromPaise(b.creditPaise),
      debitAmount: fromPaise(b.debitPaise),
      netAmount: fromPaise(b.creditPaise - b.debitPaise),
      count: b.count,
    };
  });

  const todayBreakdown: OrgTodayBreakdownDto = {
    fromDateKey: bdFromKey,
    toDateKey: bdToKey,
    netToday: fromPaise(bdInflowPaise - bdOutflowPaise),
    receivedToday: fromPaise(bdInflowPaise),
    paidOutToday: fromPaise(bdOutflowPaise),
    officeCollectedToday: fromPaise(Math.max(0, bdInflowPaise - svcStaffHeldPaise)),
    channels: bdChannels,
    services: {
      completedCount: svcCompletedCount,
      billedAmount: fromPaise(svcBilledPaise),
      customerPaidAmount: fromPaise(svcPaidPaise),
      customerDueAmount: fromPaise(svcDuePaise),
      staffHeldAmount: fromPaise(svcStaffHeldPaise),
      officeCollectedAmount: fromPaise(Math.max(0, svcPaidPaise - svcStaffHeldPaise)),
      paidServiceCount: svcPaidCount,
      zeroBillingCount: svcZeroCount,
      warrantyCount: svcWarrantyCount,
      warrantyValueGiven: fromPaise(svcWarrantyValPaise),
      amcCount: svcAmcCount,
      amcValueGiven: fromPaise(svcAmcValPaise),
      openInvoiceCount: svcOpenCount,
      openInvoiceDueAmount: fromPaise(svcOpenDuePaise),
      complaintsCount: bdComplaintsCount,
      remarksCount: bdRemarksCount,
      byProductCategory: Array.from(svcByProdCatMap.entries())
        .map(([category, v]) => ({
          category,
          callCount: v.callCount,
          paidCount: v.paidCount,
          zeroBillingCount: v.zeroBillingCount,
          billedAmount: fromPaise(v.billedPaise),
          collectedAmount: fromPaise(v.collectedPaise),
          dueAmount: fromPaise(v.duePaise),
          coveredValue: fromPaise(v.coveredPaise),
        }))
        .sort((a, b) => b.callCount - a.callCount || b.billedAmount - a.billedAmount),
      byCategory: Array.from(svcByCatMap.entries())
        .map(([category, v]) => ({
          category,
          callCount: v.callCount,
          paidCount: v.paidCount,
          zeroBillingCount: v.zeroBillingCount,
          billedAmount: fromPaise(v.billedPaise),
          collectedAmount: fromPaise(v.collectedPaise),
          dueAmount: fromPaise(v.duePaise),
          coveredValue: fromPaise(v.coveredPaise),
        }))
        .sort((a, b) => b.callCount - a.callCount || b.billedAmount - a.billedAmount),
      items: svcItems.sort((a, b) => a.category.localeCompare(b.category)),
    },
    salesBySegment: {
      b2b: {
        count: b2b.count,
        billedAmount: fromPaise(b2b.billedPaise),
        collectedAmount: fromPaise(b2b.collectedPaise),
        dueAmount: fromPaise(b2b.duePaise),
      },
      b2c: {
        count: b2c.count,
        billedAmount: fromPaise(b2c.billedPaise),
        collectedAmount: fromPaise(b2c.collectedPaise),
        dueAmount: fromPaise(b2c.duePaise),
      },
    },
    salesByProductCategory: Array.from(salesProdCatMap.entries())
      .map(([category, v]) => ({
        category,
        count: v.count,
        billedAmount: fromPaise(v.billedPaise),
        collectedAmount: fromPaise(v.collectedPaise),
        dueAmount: fromPaise(v.duePaise),
      }))
      .sort((a, b) => b.billedAmount - a.billedAmount),
    salesByCategory: Array.from(catMap.entries())
      .map(([category, v]) => ({
        category,
        count: v.count,
        billedAmount: fromPaise(v.billedPaise),
        collectedAmount: fromPaise(v.collectedPaise),
        dueAmount: fromPaise(v.duePaise),
      }))
      .sort((a, b) => b.billedAmount - a.billedAmount),
    advancesAndDues: {
      productCreditNoteCount: productCnCount,
      productCreditNoteAmount: fromPaise(productCnPaise),
      directAdvanceCount: directAdvCount,
      directAdvanceAmount: fromPaise(directAdvPaise),
      refundReturnCount: refundCount,
      refundReturnAmount: fromPaise(refundPaise),
      dueClearedCount: bdDueClearedCount,
      dueClearedAmount: fromPaise(bdDueClearedPaise),
      dueCollectionCount: bdDueCollectionCount,
      dueCollectionAmount: fromPaise(bdDueCollectionPaise),
    },
    outflows: {
      expenseCount: expCount,
      expenseAmount: fromPaise(expPaise),
      purchaseOrderCount: poCount,
      purchaseOrderAmount: fromPaise(poPaise),
      refundAmount: fromPaise(refundPaise),
      salesReturnRefundAmount: fromPaise(salesRetRefundPaise),
      referralPayoutAmount: fromPaise(refPayoutPaise),
      totalOutflowAmount: fromPaise(bdOutflowPaise),
      items: outflowItems.sort((a, b) => b.transactionDate - a.transactionDate),
    },
  };

  return {
    totalCredit: fromPaise(totalCreditPaise),
    totalDebit: fromPaise(totalDebitPaise),
    netCashflow: fromPaise(totalCreditPaise - totalDebitPaise),
    realizedCreditCount,
    realizedDebitCount,
    monthCollected: fromPaise(monthCollectedPaise),
    monthOutflow: fromPaise(monthOutflowPaise),
    monthNetCashflow: fromPaise(monthCollectedPaise - monthOutflowPaise),
    dueClearedCount,
    totalCoveredValueGiven: fromPaise(totalCoveredValuePaise),
    dueClearedAmount: fromPaise(dueClearedPaise),
    pendingCustomerDueAmount: fromPaise(pendingCustPaise),
    pendingCustomerDueCount: pendingCustCount,
    overdueCustomerDueAmount: fromPaise(overdueCustPaise),
    overdueCustomerDueCount: overdueCustCount,
    pendingSupplierPayableAmount: fromPaise(pendingSupplierPaise),
    pendingSupplierPayableCount: pendingSupplierCount,
    reversedCount,
    serviceCollectedAmount: fromPaise(serviceCollectedPaise),
    productCollectedAmount: fromPaise(productCollectedPaise),
    purchasePaidAmount: fromPaise(purchasePaidPaise),
    expensePaidAmount: fromPaise(expensePaidPaise),
    referralPayoutAmount: fromPaise(referralPayoutPaise),
    periodSales: fromPaise(periodSalesPaise),
    todaySummary: {
      openingCash: fromPaise(openingCashPaise),
      salesToday: fromPaise(salesTodayPaise),
      collectedToday: fromPaise(collectedTodayPaise),
      dueToday: fromPaise(dueTodayPaise),
      expensesToday: fromPaise(expensesTodayPaise),
      outgoingToday: fromPaise(outflowTodayPaise),
      closingCash: fromPaise(openingCashPaise + collectedTodayPaise - outflowTodayPaise),
      staffCashInHandToday: fromPaise(staffCashInHandTodayPaise),
      staffCashHoldingList,
    },
    todayChannels,
    todayBreakdown,
    channels,
  };
}

function escapeCsvCell(raw: string | number | null | undefined): string {
  let str = raw === null || raw === undefined ? '' : String(raw);
  // Neutralize spreadsheet formula injection characters
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatOrgLedgerCsv(
  ledger: OrgLedgerResponseDto,
): string {
  const header = [
    'Date',
    'Code / Ref',
    'Document #',
    'Party / Account',
    'Direction',
    'Category',
    'Payment Mode',
    'Status',
    'Due Cleared',
    'Credit (INR)',
    'Debit (INR)',
    'Day Opening (INR)',
    'Day Closing (INR)',
    'Remarks',
  ]
    .map(escapeCsvCell)
    .join(',');

  const lines: string[] = [header];
  const chronologicalDays = [...ledger.days].reverse();

  for (const day of chronologicalDays) {
    const sortedTxns = [...day.transactions].sort((a, b) => a.transactionDate - b.transactionDate);
    for (let i = 0; i < sortedTxns.length; i += 1) {
      const tx = sortedTxns[i];
      const creditVal = tx.direction === 'Credit' ? tx.amount.toFixed(2) : '';
      const debitVal = tx.direction === 'Debit' ? tx.amount.toFixed(2) : '';
      lines.push(
        [
          day.dateKey,
          tx.code,
          tx.documentNumber,
          tx.partyName,
          tx.direction,
          tx.category,
          tx.paymentMode,
          tx.status,
          tx.isDueCleared ? 'Yes' : 'No',
          creditVal,
          debitVal,
          i === 0 ? day.openingBalance.toFixed(2) : '',
          i === sortedTxns.length - 1 ? day.closingBalance.toFixed(2) : '',
          tx.remarks || '',
        ]
          .map(escapeCsvCell)
          .join(','),
      );
    }
  }

  return `\uFEFF${lines.join('\r\n')}`;
}

export class PaymentsLedgerService {
  private static async loadFilteredExpenses(
    organizationId: string,
    lowerEpoch: number | undefined,
    upperEpoch: number | undefined,
    tzOffset: number,
  ): Promise<Expense[]> {
    const repo = dbConfig.getRepository(Expense);
    if (lowerEpoch === undefined && upperEpoch === undefined) {
      return repo.find({ where: { organizationId } });
    }

    const qb = repo
      .createQueryBuilder('exp')
      .where('exp.organizationId = :organizationId', { organizationId });

    const isoClauses: string[] = ["exp.expenseDate ~ '^\\d{4}-\\d{2}-\\d{2}$'"];
    const fallbackClauses: string[] = ["exp.expenseDate !~ '^\\d{4}-\\d{2}-\\d{2}$'"];
    const params: Record<string, string | number> = {};

    if (lowerEpoch !== undefined) {
      isoClauses.push('exp.expenseDate >= :expFromDateKey');
      fallbackClauses.push('exp.createdDate >= :expLowerEpoch');
      params.expFromDateKey = epochToDateKey(lowerEpoch, tzOffset);
      params.expLowerEpoch = lowerEpoch;
    }
    if (upperEpoch !== undefined) {
      isoClauses.push('exp.expenseDate <= :expToDateKey');
      fallbackClauses.push('exp.createdDate <= :expUpperEpoch');
      params.expToDateKey = epochToDateKey(upperEpoch, tzOffset);
      params.expUpperEpoch = upperEpoch;
    }

    qb.andWhere(
      `((${isoClauses.join(' AND ')}) OR (${fallbackClauses.join(' AND ')}))`,
      params,
    );

    return qb.getMany();
  }

  private static async loadOrgDataset(
    organizationId: string,
    opts?: { fromDate?: string; toDate?: string; tzOffsetMinutes?: number; includePreRange?: boolean },
  ): Promise<OrgLedgerDataset> {
    const tzOffset = opts?.tzOffsetMinutes ?? 330;
    const lowerEpoch = opts?.includePreRange
      ? undefined
      : parseBoundToEpoch(opts?.fromDate, false, tzOffset);
    const upperEpoch = parseBoundToEpoch(opts?.toDate, true, tzOffset);
    const dateFilter = buildEpochFilter(lowerEpoch, upperEpoch);

    const [
      paymentTransactions,
      invoicePayments,
      salesOrderPayments,
      purchaseOrderPayments,
      paymentModes,
      expenses,
      creditNotes,
      creditNotePayments,
      customerRefunds,
      salesReturns,
      referralCommissions,
      referralPayouts,
    ] = await Promise.all([
      dbConfig.getRepository(PaymentTransaction).find({
        where: dateFilter
          ? { organizationId, isDeleted: false, paymentDate: dateFilter }
          : { organizationId, isDeleted: false },
      }),
      dbConfig.getRepository(InvoicePayment).find({
        where: dateFilter
          ? { organizationId, paymentDate: dateFilter }
          : { organizationId },
      }),
      dbConfig.getRepository(SalesOrderPayment).find({
        where: dateFilter
          ? { organizationId, paymentDate: dateFilter }
          : { organizationId },
      }),
      dbConfig.getRepository(PurchaseOrderPayment).find({
        where: dateFilter
          ? { organizationId, paymentDate: dateFilter }
          : { organizationId },
      }),
      dbConfig.getRepository(PaymentMode).find({
        where: { organizationId },
      }),
      this.loadFilteredExpenses(
        organizationId,
        dateFilter ? lowerEpoch : undefined,
        dateFilter ? upperEpoch : undefined,
        tzOffset,
      ),
      dbConfig.getRepository(CreditNote).find({
        where: dateFilter
          ? { organizationId, isDeleted: false, issueDate: dateFilter }
          : { organizationId, isDeleted: false },
      }),
      dbConfig.getRepository(CreditNotePayment).find({
        where: dateFilter
          ? { organizationId, isDeleted: false, paymentDate: dateFilter }
          : { organizationId, isDeleted: false },
      }),
      dbConfig.getRepository(CustomerRefund).find({
        where: dateFilter
          ? { organizationId, isDeleted: false, refundDate: dateFilter }
          : { organizationId, isDeleted: false },
      }),
      dbConfig.getRepository(SalesReturn).find({
        where: dateFilter
          ? { organizationId, isDeleted: false, returnDate: dateFilter }
          : { organizationId, isDeleted: false },
      }),
      dbConfig.getRepository(ReferralCommission).find({
        where: dateFilter
          ? [
              { organizationId, status: 'Paid', paidAt: dateFilter },
              { organizationId, status: 'Reversed', paidAt: dateFilter },
            ]
          : [
              { organizationId, status: 'Paid' },
              { organizationId, status: 'Reversed' },
            ],
      }),
      dbConfig.getRepository(ReferralPayout).find({
        where: dateFilter
          ? { organizationId, paidAt: dateFilter }
          : { organizationId },
      }),
    ]);

    const txIds = paymentTransactions.map((t) => t.paymentTransactionId);
    const allocations =
      txIds.length > 0
        ? await dbConfig.getRepository(PaymentAllocation).find({
            where: { organizationId, paymentTransactionId: In(txIds) },
          })
        : [];

    const isBoundedRange = Boolean(dateFilter);
    const soIds = Array.from(new Set(salesOrderPayments.map((s) => s.salesOrderId)));
    const poIds = Array.from(new Set(purchaseOrderPayments.map((p) => p.purchaseOrderId)));

    const [salesOrders, purchaseOrders] = await Promise.all([
      isBoundedRange
        ? soIds.length > 0
          ? dbConfig.getRepository(SalesOrder).find({
              where: { organizationId, isDeleted: false, salesOrderId: In(soIds) },
            })
          : Promise.resolve([])
        : dbConfig.getRepository(SalesOrder).find({
            where: { organizationId, isDeleted: false },
          }),
      dbConfig.getRepository(PurchaseOrder).find({
        where: { organizationId, isDeleted: false },
      }),
    ]);

    const invIds = Array.from(
      new Set([
        ...allocations.map((a) => a.invoiceId),
        ...invoicePayments.map((ip) => ip.invoiceId),
      ]),
    );
    const soCodes = salesOrders.map((so) => so.code);

    let invoices: Invoice[] = [];
    if (!isBoundedRange) {
      invoices = await dbConfig.getRepository(Invoice).find({
        where: { organizationId, isDeleted: false },
      });
    } else {
      const invQb = dbConfig
        .getRepository(Invoice)
        .createQueryBuilder('inv')
        .where('inv.organizationId = :organizationId AND inv.isDeleted = false', { organizationId });
      const clauses: string[] = [];
      const params: Record<string, string[] | number> = {};
      if (invIds.length > 0) {
        clauses.push('inv.invoiceId IN (:...invIds)');
        params.invIds = invIds;
      }
      if (soIds.length > 0) {
        clauses.push("(inv.sourceType = 'sales_order' AND inv.sourceId IN (:...soIds))");
        params.soIds = soIds;
      }
      if (soCodes.length > 0) {
        clauses.push('inv.invoiceNumber IN (:...soCodes)');
        params.soCodes = soCodes;
      }
      if (lowerEpoch !== undefined && upperEpoch !== undefined) {
        clauses.push(
          "(((inv.sourceType IN ('service_booking', 'service_request', 'service_closure') AND inv.grandTotal = 0) OR (inv.amountPaid = 0 AND inv.balanceDue > 0)) AND COALESCE(NULLIF(inv.invoiceDate, 0), inv.createdDate) BETWEEN :invLower AND :invUpper)",
        );
        params.invLower = lowerEpoch;
        params.invUpper = upperEpoch;
      } else if (lowerEpoch !== undefined) {
        clauses.push(
          "(((inv.sourceType IN ('service_booking', 'service_request', 'service_closure') AND inv.grandTotal = 0) OR (inv.amountPaid = 0 AND inv.balanceDue > 0)) AND COALESCE(NULLIF(inv.invoiceDate, 0), inv.createdDate) >= :invLower)",
        );
        params.invLower = lowerEpoch;
      } else if (upperEpoch !== undefined) {
        clauses.push(
          "(((inv.sourceType IN ('service_booking', 'service_request', 'service_closure') AND inv.grandTotal = 0) OR (inv.amountPaid = 0 AND inv.balanceDue > 0)) AND COALESCE(NULLIF(inv.invoiceDate, 0), inv.createdDate) <= :invUpper)",
        );
        params.invUpper = upperEpoch;
      }
      if (clauses.length > 0) {
        invQb.andWhere(`(${clauses.join(' OR ')})`, params);
        invoices = await invQb.getMany();
      }
    }

    const custIds = Array.from(
      new Set(
        [
          ...invoices.map((i) => i.customerId),
          ...invoicePayments.map((ip) => ip.customerId),
          ...customerRefunds.map((r) => r.customerId),
          ...paymentTransactions.map((pt) => pt.customerId),
          ...salesOrders.map((so) => so.customerId),
        ].filter((id): id is string => Boolean(id)),
      ),
    );
    const customers =
      custIds.length > 0
        ? await dbConfig.getRepository(Customer).find({
            where: { organizationId, customerId: In(custIds) },
          })
        : [];

    const serviceReqIds = Array.from(
      new Set(
        invoices
          .filter(
            (i) =>
              i.sourceId &&
              (i.sourceType === 'service_booking' ||
                i.sourceType === 'service_request' ||
                i.sourceType === 'service_closure'),
          )
          .map((i) => i.sourceId as string),
      ),
    );
    const serviceRequests = isBoundedRange
      ? serviceReqIds.length > 0
        ? await dbConfig.getRepository(CustomerServiceRequest).find({
            where: { organizationId, isDeleted: false, serviceRequestId: In(serviceReqIds) },
          })
        : []
      : await dbConfig.getRepository(CustomerServiceRequest).find({
          where: { organizationId, isDeleted: false, status: 'Completed' },
        });

    const referralIds = Array.from(
      new Set(
        [
          ...referralCommissions.map((rc) => rc.referralId),
          ...referralPayouts.map((rp) => rp.referralId),
        ].filter((id): id is string => Boolean(id)),
      ),
    );
    const referrals =
      referralIds.length > 0
        ? await dbConfig.getRepository(Referral).find({
            where: { organizationId, referralId: In(referralIds) },
          })
        : [];

    const srIdsForComplaints = serviceRequests
      .map((sr) => sr.serviceRequestId)
      .filter((id): id is string => Boolean(id));
    // Load all complaints linked to loaded SRs OR created within the selected date window
    const complaints = (await dbConfig
      .query(
        srIdsForComplaints.length > 0
          ? `SELECT complaint_id AS "complaintId",
                    complaint_number AS "complaintNumber",
                    service_request_id AS "serviceRequestId",
                    COALESCE(is_remark, FALSE) AS "isRemark",
                    created_date AS "createdDate"
             FROM complaints
             WHERE organization_id = $1
               AND is_deleted = FALSE
               AND (
                 service_request_id = ANY($2::uuid[])
                 OR ($3::bigint IS NOT NULL AND $4::bigint IS NOT NULL AND created_date BETWEEN $3 AND $4)
                 OR ($3::bigint IS NULL AND $4::bigint IS NULL)
               )
             ORDER BY created_date DESC`
          : `SELECT complaint_id AS "complaintId",
                    complaint_number AS "complaintNumber",
                    service_request_id AS "serviceRequestId",
                    COALESCE(is_remark, FALSE) AS "isRemark",
                    created_date AS "createdDate"
             FROM complaints
             WHERE organization_id = $1
               AND is_deleted = FALSE
               AND (
                 ($2::bigint IS NOT NULL AND $3::bigint IS NOT NULL AND created_date BETWEEN $2 AND $3)
                 OR ($2::bigint IS NULL AND $3::bigint IS NULL)
               )
             ORDER BY created_date DESC`,
        srIdsForComplaints.length > 0
          ? [organizationId, srIdsForComplaints, lowerEpoch ?? null, upperEpoch ?? null]
          : [organizationId, lowerEpoch ?? null, upperEpoch ?? null],
      )
      .catch(() => [])) as Array<{
      complaintId: string;
      complaintNumber: string;
      serviceRequestId: string;
      isRemark?: boolean;
      createdDate?: number;
    }>;

    const prodCatIds = Array.from(
      new Set(
        invoices
          .map((inv) => inv.productCategoryId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const productCategoryNames: Record<string, string> = {};
    if (prodCatIds.length > 0) {
      const catRows = (await dbConfig
        .query(
          `SELECT product_category_id AS "id", name
           FROM product_categories
           WHERE organization_id = $1
             AND product_category_id = ANY($2::uuid[])`,
          [organizationId, prodCatIds],
        )
        .catch(() => [])) as Array<{ id: string; name: string }>;
      for (const row of catRows) {
        if (row.id && row.name) productCategoryNames[row.id] = row.name;
      }
    }

    // Ensure parent CreditNote headers are loaded for all filtered CreditNotePayment installments
    const loadedCnIds = new Set(creditNotes.map((cn) => cn.creditNoteId));
    const missingCnIds = Array.from(
      new Set(
        creditNotePayments
          .map((cnp) => cnp.creditNoteId)
          .filter((id) => Boolean(id) && !loadedCnIds.has(id)),
      ),
    );
    if (missingCnIds.length > 0) {
      const extraCreditNotes = await dbConfig.getRepository(CreditNote).find({
        where: { organizationId, isDeleted: false, creditNoteId: In(missingCnIds) },
      });
      creditNotes.push(...extraCreditNotes);
    }

    return {
      paymentTransactions,
      allocations,
      invoices,
      invoicePayments,
      salesOrders,
      salesOrderPayments,
      purchaseOrders,
      purchaseOrderPayments,
      paymentModes,
      expenses,
      creditNotes,
      creditNotePayments,
      customerRefunds,
      salesReturns,
      customers,
      serviceRequests,
      complaints,
      productCategoryNames,
      referralCommissions,
      referralPayouts,
      referrals,
    };
  }

  private static buildDueExposureItems(
    duePayments: DuePayment[],
    invoices: Invoice[],
    purchaseOrders: PurchaseOrder[],
    nowEpoch = Math.floor(Date.now() / 1000),
    pendingApprovalInvoiceIds: Set<string> = new Set(),
  ): OrgPendingDueItemDto[] {
    const todayMidnightEpoch = nowEpoch - (nowEpoch % 86400);
    const items: OrgPendingDueItemDto[] = [];
    const seenInvoiceIds = new Set<string>();
    const invMap = new Map(invoices.map((i) => [i.invoiceId, i]));

    for (const dp of duePayments) {
      seenInvoiceIds.add(dp.invoiceId);
      if (pendingApprovalInvoiceIds.has(dp.invoiceId)) continue;
      const inv = invMap.get(dp.invoiceId);
      const originalAmount = Number(dp.originalAmount || inv?.grandTotal || 0);
      const paidAmount = Number(dp.paidAmount || inv?.amountPaid || 0);
      const outstandingAmount = Number(dp.outstandingAmount ?? inv?.balanceDue ?? 0);
      const outPaise = toPaise(outstandingAmount);
      const paidPaise = toPaise(paidAmount);

      let status: OrgPendingDueItemDto['status'] = 'Pending';
      if (outPaise <= 0) {
        status = 'Settled';
      } else if (dp.dueDate && dp.dueDate < todayMidnightEpoch) {
        status = 'Overdue';
      } else if (paidPaise > 0) {
        status = 'Partially Paid';
      }

      const partyKey = dp.customerId
        ? dp.customerId
        : buildWalkInCustomerKey(dp.customerPhone, dp.customerName, dp.invoiceId);

      items.push({
        id: dp.duePaymentId,
        dueType: 'customer_due',
        documentId: dp.invoiceId,
        documentNumber: inv?.invoiceNumber || dp.invoiceId,
        partyKey,
        partyId: dp.customerId,
        partyName: dp.customerName,
        partyPhone: dp.customerPhone,
        category: dp.invoiceCategory || inv?.invoiceCategory || 'General',
        originalAmount,
        paidAmount,
        outstandingAmount,
        issueDate: inv?.invoiceDate || dp.createdDate,
        dueDate: dp.dueDate,
        status,
        notes: dp.notes || null,
      });
    }

    // Fallback: include any open invoice lacking a due_payments row
    for (const inv of invoices) {
      if (seenInvoiceIds.has(inv.invoiceId)) continue;
      if (pendingApprovalInvoiceIds.has(inv.invoiceId)) continue;
      if (inv.status === 'Cancelled' || inv.status === 'Draft') continue;
      const outPaise = toPaise(Number(inv.balanceDue || 0));
      if (outPaise <= 0) continue;

      const paidPaise = toPaise(Number(inv.amountPaid || 0));
      let status: OrgPendingDueItemDto['status'] = 'Pending';
      if (inv.dueDate && inv.dueDate < todayMidnightEpoch) {
        status = 'Overdue';
      } else if (paidPaise > 0) {
        status = 'Partially Paid';
      }

      const partyKey = inv.customerId
        ? inv.customerId
        : buildWalkInCustomerKey(inv.customerPhone, inv.customerName, inv.invoiceId);

      items.push({
        id: inv.invoiceId,
        dueType: 'customer_due',
        documentId: inv.invoiceId,
        documentNumber: inv.invoiceNumber,
        partyKey,
        partyId: inv.customerId,
        partyName: inv.customerName,
        partyPhone: inv.customerPhone,
        category: inv.invoiceCategory || 'General',
        originalAmount: Number(inv.grandTotal || 0),
        paidAmount: Number(inv.amountPaid || 0),
        outstandingAmount: Number(inv.balanceDue || 0),
        issueDate: inv.invoiceDate,
        dueDate: inv.dueDate,
        status,
        notes: inv.notes || null,
      });
    }

    // Include supplier Purchase Orders with open/settled balance context
    for (const po of purchaseOrders) {
      const grandPaise = toPaise(Number(po.grandTotal || 0));
      if (grandPaise <= 0) continue;
      const outPaise = toPaise(Number(po.balanceDue || 0));
      const paidPaise = toPaise(Number(po.amountPaid || 0));

      let status: OrgPendingDueItemDto['status'] = 'Settled';
      if (outPaise > 0) {
        status = paidPaise > 0 ? 'Partially Paid' : 'Pending';
      }

      items.push({
        id: po.purchaseOrderId,
        dueType: 'supplier_payable',
        documentId: po.purchaseOrderId,
        documentNumber: po.code,
        partyKey: po.supplierId || po.code,
        partyId: po.supplierId,
        partyName: po.supplierName,
        partyPhone: po.supplierPhone,
        category: 'Supplier Purchase Order',
        originalAmount: Number(po.grandTotal || 0),
        paidAmount: Number(po.amountPaid || 0),
        outstandingAmount: Number(po.balanceDue || 0),
        issueDate: po.poDate,
        dueDate: null,
        status,
        notes: po.notes || null,
      });
    }

    return items;
  }

  static async getOverview(
    organizationId: string,
    opts?: { fromDate?: string; toDate?: string; tzOffsetMinutes?: number },
  ): Promise<OrgPaymentsSummaryDto> {
    const [dataset, duePayments] = await Promise.all([
      this.loadOrgDataset(organizationId),
      dbConfig.getRepository(DuePayment).find({ where: { organizationId, isDeleted: false } }),
    ]);

    const tzOffset = opts?.tzOffsetMinutes ?? 330;
    const { transactions } = projectOrgTransactions(dataset, tzOffset);
    const pendingApprovalInvoiceIds = new Set(
      (dataset.serviceRequests ?? [])
        .filter((sr) => sr.approvalStatus === 'pending' && sr.invoiceId)
        .map((sr) => sr.invoiceId as string),
    );
    const dueItems = this.buildDueExposureItems(
      duePayments,
      dataset.invoices,
      dataset.purchaseOrders,
      Math.floor(Date.now() / 1000),
      pendingApprovalInvoiceIds,
    );

    return computeOrgPaymentsSummary(
      transactions,
      dueItems,
      tzOffset,
      opts?.fromDate,
      opts?.toDate,
      Math.floor(Date.now() / 1000),
      dataset.invoices,
      dataset.creditNotes,
      dataset.salesOrders,
      dataset.serviceRequests ?? [],
      dataset.complaints ?? [],
      dataset.productCategoryNames ?? {},
    );
  }

  static async listTransactions(
    organizationId: string,
    query: OrgTransactionsQuery,
  ): Promise<{
    data: OrgUnifiedTransactionDto[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const tzOffset = query.tzOffsetMinutes ?? 330;
    const dataset = await this.loadOrgDataset(organizationId, {
      fromDate: query.fromDate,
      toDate: query.toDate,
      tzOffsetMinutes: tzOffset,
      includePreRange: false,
    });
    const { transactions, allocInvoiceMetaMap } = projectOrgTransactions(dataset, tzOffset);
    const customerSegmentById = new Map<string, 'B2B' | 'B2C'>();
    for (const c of dataset.customers) {
      customerSegmentById.set(
        c.customerId,
        String(c.customerSegment || 'B2C').trim().toUpperCase() === 'B2B' ? 'B2B' : 'B2C',
      );
    }
    const b2bOrderCodes = new Set<string>();
    for (const so of dataset.salesOrders) {
      if (so.customerSegment === 'B2B' || so.customerGstin?.trim()) {
        b2bOrderCodes.add(so.code.toUpperCase());
      }
    }
    for (const tx of transactions) {
      if (tx.partyType === 'Customer' && tx.partyId) {
        tx.customerSegment = customerSegmentById.get(tx.partyId) ?? 'B2C';
      } else if (tx.partyType === 'Customer') {
        const isGuestB2b =
          (tx.documentNumber && b2bOrderCodes.has(tx.documentNumber.toUpperCase())) ||
          tx.allocatedInvoiceNumbers.some((n) => b2bOrderCodes.has(n.toUpperCase()));
        tx.customerSegment = isGuestB2b ? 'B2B' : 'B2C';
      } else {
        tx.customerSegment = null;
      }
    }

    const searchLower = (query.search || '').trim().toLowerCase();
    const filtered = transactions.filter((tx) => {
      if (query.direction !== 'all' && tx.direction !== query.direction) return false;
      if (query.status !== 'all' && tx.status !== query.status) return false;
      if (query.paymentStatus === 'paid' && Number(tx.remainingDue ?? 0) > 0) return false;
      if (query.paymentStatus === 'due' && Number(tx.remainingDue ?? 0) <= 0) return false;
      if (query.customerSegment !== 'all') {
        if (tx.partyType !== 'Customer' || tx.customerSegment !== query.customerSegment) {
          return false;
        }
      }
      if (!matchesCategoryFilter(tx, query.category, allocInvoiceMetaMap)) return false;
      if (query.source !== 'all' && tx.sourceModule !== query.source) return false;
      if (
        query.paymentMode !== 'all' &&
        tx.channel.toLowerCase() !== query.paymentMode.trim().toLowerCase() &&
        tx.paymentMode.toLowerCase() !== query.paymentMode.trim().toLowerCase()
      ) {
        return false;
      }
      if (!matchesDateBounds(tx, query.fromDate, query.toDate, tzOffset)) return false;

      if (searchLower) {
        const haystack = [
          tx.code,
          tx.documentNumber,
          tx.partyName,
          tx.partyPhone || '',
          tx.paymentMode,
          tx.referenceNo || '',
          tx.category,
          tx.remarks || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(searchLower)) return false;
      }
      return true;
    });

    if (query.sortOrder === 'asc') {
      filtered.sort(
        (a, b) =>
          a.transactionDate - b.transactionDate ||
          (a.code || '').localeCompare(b.code || '') ||
          (a.id || '').localeCompare(b.id || ''),
      );
    } else {
      filtered.sort(
        (a, b) =>
          b.transactionDate - a.transactionDate ||
          (b.code || '').localeCompare(a.code || '') ||
          (b.id || '').localeCompare(a.id || ''),
      );
    }

    const total = filtered.length;
    const page = Math.max(1, query.page || 1);
    const limit = Math.max(1, Math.min(200, query.limit || 20));
    const totalPages = Math.ceil(total / limit) || 1;
    const offset = (page - 1) * limit;

    return {
      data: filtered.slice(offset, offset + limit),
      total,
      page,
      limit,
      totalPages,
    };
  }

  static async getDayWiseLedger(
    organizationId: string,
    query: OrgLedgerQuery,
  ): Promise<OrgLedgerResponseDto> {
    const tzOffset = query.tzOffsetMinutes ?? 330;
    const dataset = await this.loadOrgDataset(organizationId, {
      toDate: query.toDate,
      tzOffsetMinutes: tzOffset,
      includePreRange: true,
    });
    const { transactions, allocInvoiceMetaMap } = projectOrgTransactions(dataset, tzOffset);

    return buildOrgDayWiseLedger(transactions, query, allocInvoiceMetaMap);
  }

  static async listDues(
    organizationId: string,
    query: OrgDuesQuery,
  ): Promise<OrgPendingDueItemDto[]> {
    const [duePayments, invoices, purchaseOrders, pendingSrs] = await Promise.all([
      dbConfig.getRepository(DuePayment).find({ where: { organizationId, isDeleted: false } }),
      dbConfig.getRepository(Invoice).find({ where: { organizationId, isDeleted: false } }),
      dbConfig.getRepository(PurchaseOrder).find({ where: { organizationId, isDeleted: false } }),
      dbConfig.getRepository(CustomerServiceRequest).find({
        where: { organizationId, isDeleted: false, approvalStatus: 'pending' },
        select: ['invoiceId'],
      }),
    ]);

    const pendingApprovalInvoiceIds = new Set(
      pendingSrs
        .map((sr) => sr.invoiceId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    );
    const items = this.buildDueExposureItems(
      duePayments,
      invoices,
      purchaseOrders,
      Math.floor(Date.now() / 1000),
      pendingApprovalInvoiceIds,
    );
    const searchLower = (query.search || '').trim().toLowerCase();
    const catFilter = (query.category || 'all').trim().toLowerCase();

    const filtered = items.filter((item) => {
      if (query.dueType !== 'all' && item.dueType !== query.dueType) return false;
      if (query.status === 'active' && item.outstandingAmount <= 0) return false;
      if (query.status === 'overdue' && item.status !== 'Overdue') return false;
      if (query.status === 'settled' && item.outstandingAmount > 0) return false;

      if (catFilter !== 'all' && item.category.toLowerCase() !== catFilter) {
        return false;
      }
      if (searchLower) {
        const haystack = [
          item.documentNumber,
          item.partyName,
          item.partyPhone || '',
          item.category,
          item.notes || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(searchLower)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (a.status === 'Overdue' && b.status !== 'Overdue') return -1;
      if (b.status === 'Overdue' && a.status !== 'Overdue') return 1;
      return (b.issueDate || 0) - (a.issueDate || 0);
    });

    return filtered;
  }
}

