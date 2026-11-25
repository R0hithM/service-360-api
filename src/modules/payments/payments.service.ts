import { EntityManager, In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { Customer } from '../../models/entities/customer';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { DuePayment } from '../../models/entities/due-payment';
import { PaymentTransaction } from '../../models/entities/payment-transaction';
import { PaymentAllocation } from '../../models/entities/payment-allocation';
import { fromPaise, sumPaise, toPaise } from '../../utils/currency';
import { CollectPaymentInput } from './payments.schema';

const isUuid = (val?: string | null): boolean =>
  Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val).trim()));

export function normalizePhoneKey(phone?: string | null): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length >= 7) return digits.slice(-10);
  return '';
}

export function buildWalkInCustomerKey(
  phone?: string | null,
  name?: string | null,
  invoiceId?: string | null
): string {
  const phoneKey = normalizePhoneKey(phone);
  const cleanName = (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const isGeneric = !cleanName || cleanName === 'walk-in customer' || cleanName === 'walkin' || cleanName === 'walk-in';

  // Require both valid phone and distinct name to avoid grouping collisions
  if (phoneKey && !isGeneric) {
    return `walkin:pn:${phoneKey}:${encodeURIComponent(cleanName)}`;
  }

  // If phone or name is missing/ambiguous, fall back to persistent per-invoice walk-in key
  if (invoiceId) {
    return `walkin:inv:${invoiceId}`;
  }

  return '';
}

export function matchesWalkInKey(
  key: string,
  phone?: string | null,
  name?: string | null,
  invoiceId?: string | null
): boolean {
  if (key.startsWith('walkin:pn:')) {
    const parts = key.slice('walkin:pn:'.length).split(':');
    const targetPhone = parts[0];
    const targetName = decodeURIComponent(parts.slice(1).join(':'));
    const phoneKey = normalizePhoneKey(phone);
    const cleanName = (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    return phoneKey === targetPhone && cleanName === targetName;
  }
  if (key.startsWith('walkin:inv:')) {
    const targetInvId = key.slice('walkin:inv:'.length);
    return Boolean(invoiceId && invoiceId === targetInvId);
  }
  // Backward compatibility with legacy walkin formats
  if (key.startsWith('walkin:p:')) {
    return normalizePhoneKey(phone) === key.slice('walkin:p:'.length);
  }
  if (key.startsWith('walkin:n:')) {
    const cleanName = (name || 'walk-in customer').trim().toLowerCase().replace(/\s+/g, ' ');
    return cleanName === decodeURIComponent(key.slice('walkin:n:'.length));
  }
  return false;
}

export interface DueCustomerInvoiceSummaryDto {
  invoiceId: string;
  invoiceNumber: string;
  invoiceCategory: string;
  sourceType: string;
  invoiceDate: number;
  createdDate: number;
  dueDate: number | null;
  grandTotal: number;
  amountPaid: number;
  balanceDue: number;
  status: string;
  notes: string | null;
  dueNote: string | null;
}

export interface DueCustomerSummaryDto {
  customerKey: string;
  customerId: string | null;
  customerCode: string;
  customerType: 'regular' | 'service_guest' | 'walkin';
  isGuest: boolean;
  customerName: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  totalBilled: number;
  totalPaid: number;
  totalDueAmount: number;
  overdueAmount: number;
  activeDueInvoicesCount: number;
  clearedDueInvoicesCount: number;
  earliestDueDate: number | null;
  latestCreatedDate: number;
  invoices: DueCustomerInvoiceSummaryDto[];
}

export interface LedgerEntry {
  id: string;
  date: number;
  type: 'INVOICE' | 'PAYMENT';
  referenceNumber: string;
  description: string;
  debit: number;
  credit: number;
  runningBalance: number;
}

export interface CustomerPaymentAllocationDto {
  allocationId: string;
  invoiceId: string;
  invoiceNumber: string;
  invoiceCategory: string;
  allocatedAmount: number;
  previousBalanceDue: number;
  newBalanceDue: number;
}

function parseEpochSeconds(val: number | string | null | undefined, fallback: number): number;
function parseEpochSeconds(val: number | string | null | undefined, fallback: null): number | null;
function parseEpochSeconds(val: number | string | null | undefined, fallback: number | null): number | null {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'string') {
    const ms = new Date(val).getTime();
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : fallback;
  }
  return Math.floor(val > 9999999999 ? val / 1000 : val);
}

export class PaymentsService {
  /**
   * Atomically allocate the next sequential receipt number (e.g. REC-10001)
   * using PostgreSQL ON CONFLICT DO UPDATE so concurrent cold-start calls
   * across different customers in the same organization never race on insert.
   */
  private static async getNextReceiptNumber(manager: EntityManager, organizationId: string): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const rows = (await manager.query(
      `
      INSERT INTO organization_code_sequences (
        organization_id, master_table, code_prefix, last_number, created_date, updated_date
      )
      VALUES ($1, $2, $3, $4, $5, $5)
      ON CONFLICT (organization_id, master_table)
      DO UPDATE SET
        last_number = organization_code_sequences.last_number + 1,
        updated_date = EXCLUDED.updated_date
      RETURNING code_prefix, last_number
      `,
      [organizationId, 'payment_receipts', 'REC', 10001, now]
    )) as Array<{ code_prefix: string; last_number: number }>;

    const row = rows[0];
    return `${row?.code_prefix || 'REC'}-${Number(row?.last_number || 10001)}`;
  }

  /**
   * Collect payment against one or multiple invoices atomically using integer paise arithmetic
   * and pessimistic row-level locks.
   */
  static async collectPayment(orgId: string, input: CollectPaymentInput, userId: string | null) {
    return await dbConfig.transaction(async (manager) => {
      const nowEpoch = Math.floor(Date.now() / 1000);
      const paymentDate = parseEpochSeconds(input.paymentDate, nowEpoch);
      const nextPromisedEpoch = parseEpochSeconds(input.nextPromisedDate, null);

      const rawCustomerKey = input.customerId ? String(input.customerId).trim() : '';
      if (!rawCustomerKey) {
        throw new Error('Customer ID or explicit walk-in buyer key is required for payment collection');
      }

      const isWalkInCollection = rawCustomerKey.startsWith('walkin:');

      if (isWalkInCollection) {
        if (
          rawCustomerKey === 'walkin:n:walk-in customer' ||
          rawCustomerKey === 'walkin:n:' ||
          rawCustomerKey === 'walkin:'
        ) {
          throw new Error(
            'Missing or ambiguous walk-in buyer metadata. Provide an explicit registered customer account or explicit walk-in identifier.'
          );
        }

        const isExplicitKey =
          (rawCustomerKey.startsWith('walkin:pn:') &&
            rawCustomerKey.slice('walkin:pn:'.length).split(':').length >= 2 &&
            rawCustomerKey.slice('walkin:pn:'.length).split(':')[0].length >= 7) ||
          (rawCustomerKey.startsWith('walkin:inv:') && isUuid(rawCustomerKey.slice('walkin:inv:'.length))) ||
          (rawCustomerKey.startsWith('walkin:p:') && rawCustomerKey.slice('walkin:p:'.length).length >= 7);

        if (!isExplicitKey) {
          throw new Error(
            `Invalid or ambiguous walk-in buyer key: '${rawCustomerKey}'. Explicit phone and name, or invoice identifier is required.`
          );
        }
      }

      let customer: Customer | null = null;
      let targetCustId: string | null = null;
      const effectiveOrgId = orgId;

      if (!isWalkInCollection) {
        // 1. Pessimistic lock on Customer scoped strictly to caller's organizationId
        const custRepo = manager.getRepository(Customer);
        const custQb = custRepo
          .createQueryBuilder('c')
          .setLock('pessimistic_write')
          .where('c.organizationId = :orgId AND c.isDeleted = false', { orgId });

        if (isUuid(rawCustomerKey)) {
          custQb.andWhere('c.customerId = :cid', { cid: rawCustomerKey });
        } else {
          custQb.andWhere('c.code = :code', { code: rawCustomerKey });
        }

        customer = await custQb.getOne();
        if (!customer) {
          throw new Error(`Customer '${rawCustomerKey}' not found in organization or has been deleted`);
        }
        targetCustId = customer.customerId;
      }

      // 2. Validate duplicate invoice IDs and total vs allocations in integer paise
      const seenInvoiceIds = new Set<string>();
      for (const alloc of input.allocations) {
        if (seenInvoiceIds.has(alloc.invoiceId)) {
          throw new Error(`Duplicate invoice allocation for invoice '${alloc.invoiceId}'`);
        }
        seenInvoiceIds.add(alloc.invoiceId);
      }

      const totalAmountPaise = toPaise(Number(input.totalAmount));
      if (totalAmountPaise <= 0) {
        throw new Error('Total payment amount must be greater than zero');
      }

      const totalAllocatedPaise = sumPaise(input.allocations.map((a) => Number(a.amount)));
      if (totalAllocatedPaise <= 0) {
        throw new Error('Total allocated amount must be greater than zero');
      }

      if (totalAllocatedPaise > totalAmountPaise) {
        throw new Error(
          `Sum of allocations (₹${fromPaise(totalAllocatedPaise).toFixed(2)}) cannot exceed total payment amount (₹${fromPaise(totalAmountPaise).toFixed(2)})`
        );
      }

      const unallocatedPaise = totalAmountPaise - totalAllocatedPaise;
      if (unallocatedPaise > 0 && !input.allowUnallocatedAdvance) {
        throw new Error(
          `Allocated amount (₹${fromPaise(totalAllocatedPaise).toFixed(2)}) must match collected amount (₹${fromPaise(totalAmountPaise).toFixed(2)}) unless allowUnallocatedAdvance is explicitly enabled`
        );
      }

      const totalAmount = fromPaise(totalAmountPaise);
      const allocatedAmount = fromPaise(totalAllocatedPaise);
      const unallocatedAmount = fromPaise(unallocatedPaise);

      // 3. Acquire pessimistic locks on invoices in deterministic ID order to avoid deadlocks
      const sortedAllocations = [...input.allocations].sort((a, b) => a.invoiceId.localeCompare(b.invoiceId));
      const invoiceRepo = manager.getRepository(Invoice);
      const dueRepo = manager.getRepository(DuePayment);
      const invPaymentRepo = manager.getRepository(InvoicePayment);
      const allocationRepo = manager.getRepository(PaymentAllocation);

      const lockedInvoices = new Map<string, Invoice>();
      for (const alloc of sortedAllocations) {
        const invQb = invoiceRepo
          .createQueryBuilder('inv')
          .setLock('pessimistic_write')
          .where('inv.invoiceId = :invId AND inv.organizationId = :orgId AND inv.isDeleted = false', {
            invId: alloc.invoiceId,
            orgId: effectiveOrgId,
          });

        const invoice = await invQb.getOne();
        if (!invoice) {
          throw new Error(`Invoice '${alloc.invoiceId}' not found for this customer`);
        }
        lockedInvoices.set(alloc.invoiceId, invoice);
      }

      // Explicitly prevent mixed walk-in and registered buyer allocations
      const allLocked = sortedAllocations.map((a) => lockedInvoices.get(a.invoiceId)!);
      const walkInInvoices = allLocked.filter((inv) => inv.customerId === null);
      const registeredInvoices = allLocked.filter((inv) => inv.customerId !== null);

      if (walkInInvoices.length > 0 && registeredInvoices.length > 0) {
        throw new Error(
          'Cannot mix walk-in (unregistered) invoices and registered customer invoices in a single payment transaction'
        );
      }

      if (!isWalkInCollection) {
        if (walkInInvoices.length > 0) {
          throw new Error('Cannot allocate registered customer payment against walk-in invoices');
        }
        for (const inv of registeredInvoices) {
          if (inv.customerId !== targetCustId) {
            throw new Error(`Invoice '${inv.invoiceNumber}' belongs to a different registered customer`);
          }
        }
      } else {
        if (registeredInvoices.length > 0) {
          throw new Error('Cannot allocate walk-in payment against registered customer invoices');
        }
        for (const inv of walkInInvoices) {
          if (!matchesWalkInKey(rawCustomerKey, inv.customerPhone, inv.customerName, inv.invoiceId)) {
            throw new Error(`Invoice '${inv.invoiceNumber}' belongs to a different walk-in buyer`);
          }
        }
      }

      let firstLockedInvoice: Invoice | null = null;
      for (const alloc of sortedAllocations) {
        const invoice = lockedInvoices.get(alloc.invoiceId)!;
        const allocPaise = toPaise(Number(alloc.amount));
        const prevBalancePaise = toPaise(Number(invoice.balanceDue));
        if (allocPaise > prevBalancePaise) {
          throw new Error(
            `Allocated amount (₹${fromPaise(allocPaise).toFixed(2)}) for invoice '${invoice.invoiceNumber}' exceeds outstanding balance (₹${fromPaise(prevBalancePaise).toFixed(2)})`
          );
        }
        if (!firstLockedInvoice) firstLockedInvoice = invoice;
      }

      const txCustomerName = customer?.name || firstLockedInvoice?.customerName || 'Walk-in Customer';
      const txCustomerPhone = customer?.phone || firstLockedInvoice?.customerPhone || null;

      // 4. Generate receipt number atomically only after all validations pass
      const receiptNumber = await PaymentsService.getNextReceiptNumber(manager, effectiveOrgId);

      // 5. Create PaymentTransaction header
      const txRepo = manager.getRepository(PaymentTransaction);
      const newTx = txRepo.create({
        organizationId: effectiveOrgId,
        receiptNumber,
        customerId: targetCustId,
        customerName: txCustomerName,
        customerPhone: txCustomerPhone,
        paymentDate,
        paymentMode: input.paymentMode,
        transactionReference: input.transactionReference || null,
        totalAmount,
        allocatedAmount,
        unallocatedAmount,
        nextPromisedDate: nextPromisedEpoch,
        collectedBy: isUuid(input.collectedBy) ? input.collectedBy : isUuid(userId) ? userId : null,
        collectedByName: input.collectedByName || null,
        cashHandedOver: input.cashHandedOver !== undefined ? input.cashHandedOver : null,
        officeVerifiedCash: input.officeVerifiedCash !== undefined ? input.officeVerifiedCash : null,
        cashShortfall: input.cashShortfall !== undefined ? input.cashShortfall : null,
        shortfallReason: input.shortfallReason || null,
        notes: input.notes || null,
        status: 'Completed',
        isDeleted: false,
        createdBy: isUuid(userId) ? userId : null,
        updatedBy: isUuid(userId) ? userId : null,
        createdDate: nowEpoch,
        updatedDate: nowEpoch,
      });

      const savedTx = await txRepo.save(newTx);
      const savedAllocations: PaymentAllocation[] = [];

      // 6. Apply invoice balance updates, DuePayment sync, PaymentAllocation, and InvoicePayment
      for (const alloc of sortedAllocations) {
        const allocPaise = toPaise(Number(alloc.amount));
        if (allocPaise <= 0) continue;

        const invoice = lockedInvoices.get(alloc.invoiceId);
        if (!invoice) {
          throw new Error(`Locked invoice '${alloc.invoiceId}' missing`);
        }

        const prevBalancePaise = toPaise(Number(invoice.balanceDue));
        const prevPaidPaise = toPaise(Number(invoice.amountPaid) || 0);
        const newPaidPaise = prevPaidPaise + allocPaise;
        const newBalancePaise = Math.max(0, prevBalancePaise - allocPaise);

        const allocAmt = fromPaise(allocPaise);
        const prevBalance = fromPaise(prevBalancePaise);
        const newPaid = fromPaise(newPaidPaise);
        const newBalance = fromPaise(newBalancePaise);

        // Update Invoice
        invoice.amountPaid = newPaid;
        invoice.balanceDue = newBalance;
        invoice.status = newBalancePaise <= 0 ? 'Paid' : 'Partially Paid';
        if (nextPromisedEpoch && newBalancePaise > 0) {
          invoice.dueDate = nextPromisedEpoch;
        }
        invoice.updatedDate = nowEpoch;
        invoice.updatedBy = isUuid(userId) ? userId : invoice.updatedBy;
        await invoiceRepo.save(invoice);

        // Sync DuePayment record if present
        const duePayment = await dueRepo.findOne({
          where: { invoiceId: invoice.invoiceId, organizationId: effectiveOrgId, isDeleted: false },
        });
        if (duePayment) {
          const dpPaidPaise = toPaise(Number(duePayment.paidAmount || 0)) + allocPaise;
          duePayment.paidAmount = fromPaise(dpPaidPaise);
          duePayment.outstandingAmount = newBalance;
          duePayment.status = newBalancePaise <= 0 ? 'Settled' : 'Partially Paid';
          if (nextPromisedEpoch && newBalancePaise > 0) {
            duePayment.dueDate = nextPromisedEpoch;
          }
          const promisedRemark = (alloc.notes ?? input.notes ?? '').trim();
          if (promisedRemark && newBalancePaise > 0) {
            duePayment.notes = promisedRemark;
          }
          duePayment.updatedDate = nowEpoch;
          duePayment.updatedBy = isUuid(userId) ? userId : duePayment.updatedBy;
          await dueRepo.save(duePayment);
        }

        // Create PaymentAllocation record
        const allocation = allocationRepo.create({
          organizationId: effectiveOrgId,
          paymentTransactionId: savedTx.paymentTransactionId,
          invoiceId: invoice.invoiceId,
          allocatedAmount: allocAmt,
          previousBalanceDue: prevBalance,
          newBalanceDue: newBalance,
          notes: alloc.notes || null,
          createdDate: nowEpoch,
        });
        const savedAlloc = await allocationRepo.save(allocation);
        savedAllocations.push(savedAlloc);

        // Create backward-compatible InvoicePayment record linked via FK
        const invPayment = invPaymentRepo.create({
          organizationId: effectiveOrgId,
          invoiceId: invoice.invoiceId,
          customerId: targetCustId,
          paymentMode: input.paymentMode,
          amount: allocAmt,
          paymentDate,
          referenceNo: input.transactionReference || null,
          paymentTransactionId: savedTx.paymentTransactionId,
          receiptNumber,
          isReversed: false,
          notes: alloc.notes || input.notes || 'Payment Allocation',
          createdDate: nowEpoch,
          updatedDate: nowEpoch,
          createdBy: isUuid(userId) ? userId : null,
          updatedBy: isUuid(userId) ? userId : null,
        });
        await invPaymentRepo.save(invPayment);
      }

      return {
        paymentTransaction: savedTx,
        allocations: savedAllocations,
        receiptNumber,
      };
    });
  }

  /**
   * Atomically reverse a completed payment transaction:
   * - Locks payment transaction, allocations, and affected invoices
   * - Reverts invoice amountPaid, balanceDue, and status
   * - Reverts linked DuePayment amounts and status
   * - Marks backward-compatible InvoicePayment rows isReversed = true
   * - Preserves original payment_transactions audit record with status = 'Reversed'
   */
  static async reversePayment(
    orgId: string,
    receiptNumberOrId: string,
    reason: string,
    userId: string | null
  ) {
    return await dbConfig.transaction(async (manager) => {
      const nowEpoch = Math.floor(Date.now() / 1000);
      const txRepo = manager.getRepository(PaymentTransaction);
      const allocRepo = manager.getRepository(PaymentAllocation);
      const invoiceRepo = manager.getRepository(Invoice);
      const dueRepo = manager.getRepository(DuePayment);
      const invPaymentRepo = manager.getRepository(InvoicePayment);

      const tx = await txRepo
        .createQueryBuilder('tx')
        .setLock('pessimistic_write')
        .where('tx.organizationId = :orgId AND tx.isDeleted = false', { orgId })
        .andWhere('(tx.receiptNumber = :val OR tx.paymentTransactionId = :uuidVal)', {
          val: receiptNumberOrId,
          uuidVal: isUuid(receiptNumberOrId) ? receiptNumberOrId : '00000000-0000-0000-0000-000000000000',
        })
        .getOne();

      if (!tx) {
        throw new Error(`Payment transaction '${receiptNumberOrId}' not found`);
      }

      if (tx.status !== 'Completed') {
        throw new Error(`Cannot reverse payment '${tx.receiptNumber}' with current status '${tx.status}'`);
      }

      const allocations = await allocRepo.find({
        where: { paymentTransactionId: tx.paymentTransactionId, organizationId: orgId },
        order: { invoiceId: 'ASC' },
      });

      const revertedInvoices: Array<{
        invoiceId: string;
        invoiceNumber: string;
        newAmountPaid: number;
        newBalanceDue: number;
        newStatus: string;
      }> = [];

      for (const alloc of allocations) {
        const invoice = await invoiceRepo
          .createQueryBuilder('inv')
          .setLock('pessimistic_write')
          .where('inv.invoiceId = :invId AND inv.organizationId = :orgId AND inv.isDeleted = false', {
            invId: alloc.invoiceId,
            orgId,
          })
          .getOne();

        if (!invoice) {
          throw new Error(`Linked invoice '${alloc.invoiceId}' not found during reversal`);
        }

        const allocPaise = toPaise(Number(alloc.allocatedAmount));
        const grandTotalPaise = toPaise(Number(invoice.grandTotal));
        const curPaidPaise = toPaise(Number(invoice.amountPaid) || 0);
        const curBalancePaise = toPaise(Number(invoice.balanceDue) || 0);

        const newPaidPaise = Math.max(0, curPaidPaise - allocPaise);
        const newBalancePaise = Math.min(grandTotalPaise, curBalancePaise + allocPaise);

        const newPaid = fromPaise(newPaidPaise);
        const newBalance = fromPaise(newBalancePaise);
        const isPastDue = Boolean(invoice.dueDate && invoice.dueDate < nowEpoch);
        const newInvoiceStatus =
          newBalancePaise <= 0
            ? 'Paid'
            : newPaidPaise > 0
              ? 'Partially Paid'
              : isPastDue
                ? 'Overdue'
                : 'Pending';

        invoice.amountPaid = newPaid;
        invoice.balanceDue = newBalance;
        invoice.status = newInvoiceStatus;
        invoice.updatedDate = nowEpoch;
        invoice.updatedBy = isUuid(userId) ? userId : invoice.updatedBy;
        await invoiceRepo.save(invoice);

        revertedInvoices.push({
          invoiceId: invoice.invoiceId,
          invoiceNumber: invoice.invoiceNumber,
          newAmountPaid: newPaid,
          newBalanceDue: newBalance,
          newStatus: newInvoiceStatus,
        });

        // Sync linked DuePayment
        const duePayment = await dueRepo.findOne({
          where: { invoiceId: invoice.invoiceId, organizationId: orgId, isDeleted: false },
        });
        if (duePayment) {
          const dpPaidPaise = Math.max(0, toPaise(Number(duePayment.paidAmount || 0)) - allocPaise);
          duePayment.paidAmount = fromPaise(dpPaidPaise);
          duePayment.outstandingAmount = newBalance;
          const dpPastDue = Boolean(duePayment.dueDate && duePayment.dueDate < nowEpoch);
          duePayment.status =
            newBalancePaise <= 0
              ? 'Settled'
              : dpPaidPaise > 0
                ? 'Partially Paid'
                : dpPastDue
                  ? 'Overdue'
                  : 'Pending';
          duePayment.updatedDate = nowEpoch;
          duePayment.updatedBy = isUuid(userId) ? userId : duePayment.updatedBy;
          await dueRepo.save(duePayment);
        }
      }

      // Mark linked InvoicePayment entries reversed while retaining audit trail
      await invPaymentRepo
        .createQueryBuilder()
        .update(InvoicePayment)
        .set({
          isReversed: true,
          updatedDate: nowEpoch,
          updatedBy: isUuid(userId) ? userId : null,
        })
        .where('payment_transaction_id = :txId AND organization_id = :orgId', {
          txId: tx.paymentTransactionId,
          orgId,
        })
        .execute();

      tx.status = 'Reversed';
      tx.reversalReason = reason;
      tx.reversalDate = nowEpoch;
      tx.reversedBy = isUuid(userId) ? userId : null;
      tx.updatedDate = nowEpoch;
      tx.updatedBy = isUuid(userId) ? userId : tx.updatedBy;
      const savedTx = await txRepo.save(tx);

      return {
        paymentTransaction: savedTx,
        revertedInvoices,
      };
    });
  }

  /**
   * Retrieve full printable receipt data with allocations breakdown and customer profile.
   */
  static async getReceipt(orgId: string, receiptNumberOrId: string) {
    const txRepo = dbConfig.getRepository(PaymentTransaction);
    const qb = txRepo
      .createQueryBuilder('tx')
      .where('tx.isDeleted = false')
      .andWhere('tx.organizationId = :orgId', { orgId })
      .andWhere('(tx.receiptNumber = :val OR tx.paymentTransactionId = :uuidVal)', {
        val: receiptNumberOrId,
        uuidVal: isUuid(receiptNumberOrId) ? receiptNumberOrId : '00000000-0000-0000-0000-000000000000',
      });

    const tx = await qb.getOne();
    if (!tx) {
      return null;
    }

    // Load allocations
    const allocRepo = dbConfig.getRepository(PaymentAllocation);
    const allocations = await allocRepo.find({
      where: { paymentTransactionId: tx.paymentTransactionId, organizationId: orgId },
      relations: ['invoice'],
      order: { createdDate: 'ASC' },
    });

    // Load customer profile when linked to a customer row; fall back to walk-in metadata on the receipt
    let customer: Customer | null = null;
    if (tx.customerId) {
      const custRepo = dbConfig.getRepository(Customer);
      customer = await custRepo.findOne({
        where: { customerId: tx.customerId, organizationId: orgId },
      });
    }

    return {
      transaction: tx,
      allocations: allocations.map((a) => ({
        allocationId: a.allocationId,
        invoiceId: a.invoiceId,
        invoiceNumber: a.invoice?.invoiceNumber || 'INV-UNKNOWN',
        invoiceCategory: a.invoice?.invoiceCategory || 'General',
        grandTotal: Number(a.invoice?.grandTotal || 0),
        dueDate: a.invoice?.dueDate || null,
        allocatedAmount: Number(a.allocatedAmount),
        previousBalanceDue: Number(a.previousBalanceDue),
        newBalanceDue: Number(a.newBalanceDue),
        notes: a.notes,
      })),
      customer: customer
        ? {
            customerId: customer.customerId,
            code: customer.code,
            name: customer.name,
            phone: customer.phone,
            email: customer.email,
            address: customer.address || customer.addressArea || null,
            gstin: customer.gstin || null,
          }
        : {
            customerId: 'WALK-IN',
            code: 'WALK-IN',
            name: tx.customerName,
            phone: tx.customerPhone,
            email: allocations[0]?.invoice?.customerEmail || null,
            address: allocations[0]?.invoice?.customerAddress || null,
            gstin: null,
          },
    };
  }

  /**
   * List all payments collected for a given customer or walk-in billing key.
   */
  static async getCustomerPayments(customerId: string, organizationId?: string) {
    const txRepo = dbConfig.getRepository(PaymentTransaction);
    const allocRepo = dbConfig.getRepository(PaymentAllocation);
    const isWalkIn = customerId.startsWith('walkin:');

    if (!isUuid(customerId) && !isWalkIn) {
      return [];
    }

    let transactions: PaymentTransaction[] = [];
    if (isWalkIn) {
      if (customerId.startsWith('walkin:inv:')) {
        const targetInvId = customerId.slice('walkin:inv:'.length);
        const allocs = await allocRepo.find({
          where: { invoiceId: targetInvId },
        });
        const txIds = allocs.map((a) => a.paymentTransactionId);
        if (txIds.length > 0) {
          const qb = txRepo
            .createQueryBuilder('tx')
            .where('tx.paymentTransactionId IN (:...txIds) AND tx.isDeleted = false', { txIds });
          if (organizationId) qb.andWhere('tx.organizationId = :organizationId', { organizationId });
          qb.orderBy('tx.paymentDate', 'DESC');
          transactions = await qb.getMany();
        }
      } else {
        const qb = txRepo
          .createQueryBuilder('tx')
          .where('tx.customerId IS NULL AND tx.isDeleted = false');
        if (organizationId) qb.andWhere('tx.organizationId = :organizationId', { organizationId });
        qb.orderBy('tx.paymentDate', 'DESC');
        const candidates = await qb.getMany();
        transactions = candidates.filter((t) => matchesWalkInKey(customerId, t.customerPhone, t.customerName));
      }
    } else {
      const whereClause = organizationId
        ? { customerId, organizationId, isDeleted: false }
        : { customerId, isDeleted: false };
      transactions = await txRepo.find({
        where: whereClause,
        order: { paymentDate: 'DESC' },
      });
    }

    if (transactions.length === 0) {
      return [];
    }

    const txIds = transactions.map((t) => t.paymentTransactionId);
    const allocations = await allocRepo.find({
      where: { paymentTransactionId: In(txIds) },
      relations: ['invoice'],
    });

    const allocMap = new Map<string, CustomerPaymentAllocationDto[]>();
    for (const a of allocations) {
      const list = allocMap.get(a.paymentTransactionId) || [];
      list.push({
        allocationId: a.allocationId,
        invoiceId: a.invoiceId,
        invoiceNumber: a.invoice?.invoiceNumber || 'INV-UNKNOWN',
        invoiceCategory: a.invoice?.invoiceCategory || 'General',
        allocatedAmount: Number(a.allocatedAmount),
        previousBalanceDue: Number(a.previousBalanceDue),
        newBalanceDue: Number(a.newBalanceDue),
      });
      allocMap.set(a.paymentTransactionId, list);
    }

    return transactions.map((t) => ({
      ...t,
      allocations: allocMap.get(t.paymentTransactionId) || [],
    }));
  }

  /**
   * Return financial statement of accounts (Ledger) for customer or walk-in billing buyer using integer paise.
   * Only Completed (non-reversed, non-cancelled) payment receipts are credited.
   */
  static async getCustomerLedger(customerId: string, organizationId?: string) {
    const isWalkIn = customerId.startsWith('walkin:');
    if (!isUuid(customerId) && !isWalkIn) {
      return {
        customer: null,
        summary: {
          totalInvoiced: 0,
          totalPaid: 0,
          totalAllocated: 0,
          totalUnallocatedAdvance: 0,
          currentOutstanding: 0,
          ledgerCount: 0,
        },
        entries: [],
      };
    }

    const invRepo = dbConfig.getRepository(Invoice);
    const txRepo = dbConfig.getRepository(PaymentTransaction);
    let customerSummary: { customerId: string; code: string; name: string; phone?: string | null; email?: string | null } | null = null;
    let invoices: Invoice[] = [];
    let transactions: PaymentTransaction[] = [];

    if (isWalkIn) {
      if (customerId.startsWith('walkin:inv:')) {
        const targetInvId = customerId.slice('walkin:inv:'.length);
        const inv = await invRepo.findOne({
          where: organizationId
            ? { invoiceId: targetInvId, organizationId, isDeleted: false }
            : { invoiceId: targetInvId, isDeleted: false },
        });
        invoices = inv ? [inv] : [];

        const allocRepo = dbConfig.getRepository(PaymentAllocation);
        const allocs = await allocRepo.find({ where: { invoiceId: targetInvId } });
        const txIds = allocs.map((a) => a.paymentTransactionId);
        if (txIds.length > 0) {
          const txQb = txRepo
            .createQueryBuilder('tx')
            .where("tx.paymentTransactionId IN (:...txIds) AND tx.isDeleted = false AND tx.status = 'Completed'", { txIds });
          if (organizationId) txQb.andWhere('tx.organizationId = :organizationId', { organizationId });
          txQb.orderBy('tx.paymentDate', 'ASC');
          transactions = await txQb.getMany();
        }

        if (invoices.length > 0 || transactions.length > 0) {
          customerSummary = {
            customerId,
            code: 'WALK-IN',
            name: invoices[0]?.customerName || transactions[0]?.customerName || 'Walk-in Customer',
            phone: invoices[0]?.customerPhone || transactions[0]?.customerPhone || null,
            email: invoices[0]?.customerEmail || null,
          };
        }
      } else {
        const invQb = invRepo
          .createQueryBuilder('inv')
          .where('inv.customerId IS NULL AND inv.isDeleted = false');
        if (organizationId) invQb.andWhere('inv.organizationId = :organizationId', { organizationId });
        invQb.orderBy('inv.createdDate', 'ASC');
        invoices = (await invQb.getMany()).filter((i) =>
          matchesWalkInKey(customerId, i.customerPhone, i.customerName, i.invoiceId)
        );

        const txQb = txRepo
          .createQueryBuilder('tx')
          .where("tx.customerId IS NULL AND tx.isDeleted = false AND tx.status = 'Completed'");
        if (organizationId) txQb.andWhere('tx.organizationId = :organizationId', { organizationId });
        txQb.orderBy('tx.paymentDate', 'ASC');
        transactions = (await txQb.getMany()).filter((t) =>
          matchesWalkInKey(customerId, t.customerPhone, t.customerName)
        );

        if (invoices.length > 0 || transactions.length > 0) {
          customerSummary = {
            customerId,
            code: 'WALK-IN',
            name: invoices[0]?.customerName || transactions[0]?.customerName || 'Walk-in Customer',
            phone: invoices[0]?.customerPhone || transactions[0]?.customerPhone || null,
            email: invoices[0]?.customerEmail || null,
          };
        }
      }
    } else {
      const custRepo = dbConfig.getRepository(Customer);
      const customer = await custRepo.findOne({
        where: organizationId ? { customerId, organizationId } : { customerId },
      });
      if (customer) {
        customerSummary = {
          customerId: customer.customerId,
          code: customer.code,
          name: customer.name,
          phone: customer.phone,
          email: customer.email,
        };
      }

      invoices = await invRepo.find({
        where: organizationId
          ? { customerId, organizationId, isDeleted: false }
          : { customerId, isDeleted: false },
        order: { createdDate: 'ASC' },
      });

      transactions = await txRepo.find({
        where: organizationId
          ? { customerId, organizationId, isDeleted: false, status: 'Completed' }
          : { customerId, isDeleted: false, status: 'Completed' },
        order: { paymentDate: 'ASC' },
      });
    }

    const entries: LedgerEntry[] = [];

    // Map Invoices as Debits (increases receivable / balance customer owes)
    for (const inv of invoices) {
      entries.push({
        id: inv.invoiceId,
        date: inv.createdDate,
        type: 'INVOICE',
        referenceNumber: inv.invoiceNumber,
        description: `${inv.invoiceCategory} Invoice`,
        debit: fromPaise(toPaise(Number(inv.grandTotal || 0))),
        credit: 0,
        runningBalance: 0,
      });
    }

    // Map Completed PaymentTransaction receipts as Credits (reduces receivable)
    let totalAllocatedPaise = 0;
    let totalUnallocatedPaise = 0;

    for (const tx of transactions) {
      const txTotalPaise = toPaise(Number(tx.totalAmount || 0));
      const txAllocPaise = toPaise(Number(tx.allocatedAmount || 0));
      const txUnallocPaise = toPaise(Number(tx.unallocatedAmount || 0));

      totalAllocatedPaise += txAllocPaise;
      totalUnallocatedPaise += txUnallocPaise;

      const advSuffix =
        txUnallocPaise > 0 ? ` — Includes ₹${fromPaise(txUnallocPaise).toLocaleString('en-IN')} Advance` : '';

      entries.push({
        id: tx.paymentTransactionId,
        date: tx.paymentDate,
        type: 'PAYMENT',
        referenceNumber: tx.receiptNumber,
        description: `Payment Received (${tx.paymentMode})${advSuffix}`,
        debit: 0,
        credit: fromPaise(txTotalPaise),
        runningBalance: 0,
      });
    }

    // Also include non-reversed initial payments recorded before receipt collections (where paymentTransactionId IS NULL and receiptNumber IS NULL)
    if (invoices.length > 0) {
      const invPaymentRepo = dbConfig.getRepository(InvoicePayment);
      const initialPayments = await invPaymentRepo
        .createQueryBuilder('ip')
        .where('ip.invoiceId IN (:...invIds)', { invIds: invoices.map((i) => i.invoiceId) })
        .andWhere('ip.paymentTransactionId IS NULL')
        .andWhere('ip.receiptNumber IS NULL')
        .andWhere('ip.isReversed = false')
        .andWhere(
          `NOT EXISTS (
            SELECT 1 FROM payment_transactions pt
            WHERE (pt.receipt_number = ip.reference_no OR pt.payment_transaction_id::text = ip.reference_no)
              AND pt.organization_id = ip.organization_id
              AND pt.status = 'Completed'
              AND pt.is_deleted = false
          )`
        )
        .getMany();

      const creditedReceiptNumbers = new Set<string>(transactions.map((t) => t.receiptNumber));

      for (const ip of initialPayments) {
        const ipPaise = toPaise(Number(ip.amount || 0));
        if (ipPaise <= 0) continue;
        if (ip.referenceNo && creditedReceiptNumbers.has(ip.referenceNo)) continue;

        const matchedInv = invoices.find((i) => i.invoiceId === ip.invoiceId);
        entries.push({
          id: ip.paymentId,
          date: ip.paymentDate,
          type: 'PAYMENT',
          referenceNumber: matchedInv?.invoiceNumber ? `${matchedInv.invoiceNumber}-INIT` : 'INITIAL-PAY',
          description: `Initial Invoice Payment (${ip.paymentMode})`,
          debit: 0,
          credit: fromPaise(ipPaise),
          runningBalance: 0,
        });
      }
    }

    // Chronological order
    entries.sort((a, b) => a.date - b.date);

    let runningPaise = 0;
    let totalInvoicedPaise = 0;
    let totalPaidPaise = 0;

    for (const entry of entries) {
      const debitPaise = toPaise(entry.debit);
      const creditPaise = toPaise(entry.credit);
      runningPaise += debitPaise - creditPaise;
      entry.runningBalance = fromPaise(runningPaise);
      totalInvoicedPaise += debitPaise;
      totalPaidPaise += creditPaise;
    }

    return {
      customer: customerSummary,
      summary: {
        totalInvoiced: fromPaise(totalInvoicedPaise),
        totalPaid: fromPaise(totalPaidPaise),
        totalAllocated: fromPaise(totalAllocatedPaise),
        totalUnallocatedAdvance: fromPaise(totalUnallocatedPaise),
        currentOutstanding: fromPaise(runningPaise),
        ledgerCount: entries.length,
      },
      entries,
    };
  }

  /**
   * Return all active and settled due accounts (existing customers, service guests, and walk-in billing buyers)
   * aggregated cleanly per buyer for the Due Payments module.
   */
  static async getDueCustomersSummary(organizationId: string): Promise<DueCustomerSummaryDto[]> {
    const nowEpoch = Math.floor(Date.now() / 1000);
    const invRepo = dbConfig.getRepository(Invoice);

    const trackedInvoices = await invRepo
      .createQueryBuilder('inv')
      .where('inv.organizationId = :organizationId AND inv.isDeleted = false', { organizationId })
      .andWhere("inv.status NOT IN ('Cancelled', 'Void')")
      .andWhere(
        `(
          inv.balanceDue > 0
          OR EXISTS (
            SELECT 1 FROM due_payments dp
            WHERE dp.invoice_id = inv.invoice_id AND dp.organization_id = inv.organization_id AND dp.is_deleted = false
          )
          OR EXISTS (
            SELECT 1 FROM payment_allocations pa
            INNER JOIN payment_transactions pt ON pt.payment_transaction_id = pa.payment_transaction_id
            WHERE pa.invoice_id = inv.invoice_id AND pt.organization_id = inv.organization_id AND pt.is_deleted = false AND pt.status = 'Completed'
          )
          OR EXISTS (
            SELECT 1 FROM invoice_payments ip
            WHERE ip.invoice_id = inv.invoice_id AND ip.organization_id = inv.organization_id AND ip.is_reversed = false
              AND (ip.payment_transaction_id IS NOT NULL OR ip.receipt_number IS NOT NULL)
          )
        )`
      )
      .orderBy('inv.createdDate', 'DESC')
      .addOrderBy('inv.invoiceDate', 'DESC')
      .getMany();

    if (trackedInvoices.length === 0) {
      return [];
    }

    const dueNoteByInvoiceId = new Map<string, string | null>();
    const dueRows = await dbConfig.getRepository(DuePayment).find({
      where: {
        organizationId,
        invoiceId: In(trackedInvoices.map((i) => i.invoiceId)),
        isDeleted: false,
      },
    });
    for (const dp of dueRows) {
      dueNoteByInvoiceId.set(dp.invoiceId, dp.notes || null);
    }

    const custIds = Array.from(
      new Set(trackedInvoices.map((i) => i.customerId).filter((id): id is string => Boolean(id && isUuid(id))))
    );
    const customerMap = new Map<string, Customer>();
    if (custIds.length > 0) {
      const custRows = await dbConfig.getRepository(Customer).find({
        where: { organizationId, customerId: In(custIds), isDeleted: false },
      });
      for (const c of custRows) {
        customerMap.set(c.customerId, c);
      }
    }

    interface GroupBucket {
      customerKey: string;
      customerId: string | null;
      customerCode: string;
      customerType: 'regular' | 'service_guest' | 'walkin';
      isGuest: boolean;
      customerName: string;
      phone: string | null;
      email: string | null;
      address: string | null;
      city: string | null;
      totalBilledPaise: number;
      totalPaidPaise: number;
      totalDuePaise: number;
      overduePaise: number;
      activeDueInvoicesCount: number;
      clearedDueInvoicesCount: number;
      earliestDueDate: number | null;
      latestCreatedDate: number;
      invoices: DueCustomerInvoiceSummaryDto[];
    }

    const groups = new Map<string, GroupBucket>();

    for (const inv of trackedInvoices) {
      const linkedCustomer = inv.customerId ? customerMap.get(inv.customerId) : undefined;
      const groupKey =
        inv.customerId || buildWalkInCustomerKey(inv.customerPhone, inv.customerName, inv.invoiceId);

      if (!groups.has(groupKey)) {
        const customerType: 'regular' | 'service_guest' | 'walkin' = inv.customerId
          ? linkedCustomer?.isGuest
            ? 'service_guest'
            : 'regular'
          : 'walkin';

        groups.set(groupKey, {
          customerKey: groupKey,
          customerId: inv.customerId || null,
          customerCode: linkedCustomer?.code || (inv.customerId ? 'CUS' : 'WALK-IN'),
          customerType,
          isGuest: Boolean(linkedCustomer?.isGuest || !inv.customerId),
          customerName: linkedCustomer?.name || inv.customerName || 'Walk-in Customer',
          phone: linkedCustomer?.phone || inv.customerPhone || null,
          email: linkedCustomer?.email || inv.customerEmail || null,
          address: linkedCustomer?.address || linkedCustomer?.addressArea || inv.customerAddress || null,
          city: linkedCustomer?.city || null,
          totalBilledPaise: 0,
          totalPaidPaise: 0,
          totalDuePaise: 0,
          overduePaise: 0,
          activeDueInvoicesCount: 0,
          clearedDueInvoicesCount: 0,
          earliestDueDate: null,
          latestCreatedDate: 0,
          invoices: [],
        });
      }

      const bucket = groups.get(groupKey)!;
      const grandTotalPaise = Math.max(0, toPaise(Number(inv.grandTotal || 0)));
      const amountPaidPaise = Math.max(0, toPaise(Number(inv.amountPaid || 0)));
      const balanceDuePaise = Math.max(0, toPaise(Number(inv.balanceDue || 0)));
      const invCreatedEpoch = Number(inv.createdDate || inv.invoiceDate || 0);

      bucket.totalBilledPaise += grandTotalPaise;
      bucket.totalPaidPaise += amountPaidPaise;
      bucket.totalDuePaise += balanceDuePaise;
      if (invCreatedEpoch > bucket.latestCreatedDate) {
        bucket.latestCreatedDate = invCreatedEpoch;
      }

      if (balanceDuePaise > 0) {
        bucket.activeDueInvoicesCount += 1;
        const isPastDue = Boolean(inv.dueDate && inv.dueDate < nowEpoch) || inv.status === 'Overdue';
        if (isPastDue) {
          bucket.overduePaise += balanceDuePaise;
        }
        if (inv.dueDate && (bucket.earliestDueDate === null || inv.dueDate < bucket.earliestDueDate)) {
          bucket.earliestDueDate = inv.dueDate;
        }
      } else {
        bucket.clearedDueInvoicesCount += 1;
      }

      bucket.invoices.push({
        invoiceId: inv.invoiceId,
        invoiceNumber: inv.invoiceNumber,
        invoiceCategory: inv.invoiceCategory,
        sourceType: inv.sourceType,
        invoiceDate: inv.invoiceDate,
        createdDate: invCreatedEpoch,
        dueDate: inv.dueDate,
        grandTotal: fromPaise(grandTotalPaise),
        amountPaid: fromPaise(amountPaidPaise),
        balanceDue: fromPaise(balanceDuePaise),
        status: inv.status,
        notes: inv.notes,
        dueNote: dueNoteByInvoiceId.get(inv.invoiceId) ?? null,
      });
    }

    const result: DueCustomerSummaryDto[] = Array.from(groups.values()).map((g) => ({
      customerKey: g.customerKey,
      customerId: g.customerId,
      customerCode: g.customerCode,
      customerType: g.customerType,
      isGuest: g.isGuest,
      customerName: g.customerName,
      phone: g.phone,
      email: g.email,
      address: g.address,
      city: g.city,
      totalBilled: fromPaise(g.totalBilledPaise),
      totalPaid: fromPaise(g.totalPaidPaise),
      totalDueAmount: fromPaise(g.totalDuePaise),
      overdueAmount: fromPaise(g.overduePaise),
      activeDueInvoicesCount: g.activeDueInvoicesCount,
      clearedDueInvoicesCount: g.clearedDueInvoicesCount,
      earliestDueDate: g.earliestDueDate,
      latestCreatedDate: g.latestCreatedDate,
      invoices: g.invoices,
    }));

    // Sort: Newly added due accounts / invoices at the top (newest createdDate descending)
    result.sort((a, b) => {
      if (b.latestCreatedDate !== a.latestCreatedDate) {
        return b.latestCreatedDate - a.latestCreatedDate;
      }
      if (b.totalDueAmount !== a.totalDueAmount) {
        return b.totalDueAmount - a.totalDueAmount;
      }
      return a.customerName.localeCompare(b.customerName);
    });

    return result;
  }

  /**
   * Return all invoice IDs for a customer that have ever been tracked as a due payment
   * (Pending, Partially Paid, Overdue, or Settled/Received via active Completed collections).
   * Explicitly excludes Cancelled and Reversed transactions.
   */
  static async getCustomerDueInvoiceIds(customerId: string, organizationId?: string): Promise<string[]> {
    if (!isUuid(customerId)) {
      return [];
    }

    const dueRepo = dbConfig.getRepository(DuePayment);
    const dueRows = await dueRepo.find({
      select: ['invoiceId'],
      where: organizationId
        ? { customerId, organizationId, isDeleted: false }
        : { customerId, isDeleted: false },
    });

    const allocRepo = dbConfig.getRepository(PaymentAllocation);
    const allocQb = allocRepo
      .createQueryBuilder('pa')
      .innerJoin(PaymentTransaction, 'tx', 'tx.paymentTransactionId = pa.paymentTransactionId')
      .select('DISTINCT pa.invoiceId', 'invoiceId')
      .where("tx.customerId = :customerId AND tx.isDeleted = false AND tx.status = 'Completed'", { customerId });

    if (organizationId) {
      allocQb.andWhere('tx.organizationId = :organizationId', { organizationId });
    }
    const allocRows = await allocQb.getRawMany<{ invoiceId: string }>();

    const invPaymentRepo = dbConfig.getRepository(InvoicePayment);
    const invPayQb = invPaymentRepo
      .createQueryBuilder('ip')
      .leftJoin(PaymentTransaction, 'tx', 'tx.paymentTransactionId = ip.paymentTransactionId')
      .select('DISTINCT ip.invoiceId', 'invoiceId')
      .where('ip.customerId = :customerId', { customerId })
      .andWhere('ip.isReversed = false')
      .andWhere("(ip.notes IS NULL OR ip.notes <> 'Initial invoice settlement')")
      .andWhere("(tx.paymentTransactionId IS NULL OR (tx.isDeleted = false AND tx.status = 'Completed'))");

    if (organizationId) {
      invPayQb.andWhere('ip.organizationId = :organizationId', { organizationId });
    }
    const invPayRows = await invPayQb.getRawMany<{ invoiceId: string }>();

    const idSet = new Set<string>();
    for (const r of dueRows) if (r.invoiceId) idSet.add(r.invoiceId);
    for (const r of allocRows) if (r.invoiceId) idSet.add(r.invoiceId);
    for (const r of invPayRows) if (r.invoiceId) idSet.add(r.invoiceId);

    return Array.from(idSet);
  }

  /**
   * Return payment allocations and audit status for a specific invoice.
   */
  static async getInvoicePaymentHistory(invoiceIdOrNumber: string, organizationId?: string) {
    let targetInvoiceId = invoiceIdOrNumber;
    if (!isUuid(targetInvoiceId)) {
      const invRepo = dbConfig.getRepository(Invoice);
      const found = await invRepo.findOne({
        where: organizationId
          ? { invoiceNumber: targetInvoiceId, organizationId, isDeleted: false }
          : { invoiceNumber: targetInvoiceId, isDeleted: false },
      });
      if (!found) {
        return [];
      }
      targetInvoiceId = found.invoiceId;
    }

    const allocRepo = dbConfig.getRepository(PaymentAllocation);
    const allocations = await allocRepo.find({
      where: organizationId ? { invoiceId: targetInvoiceId, organizationId } : { invoiceId: targetInvoiceId },
      relations: ['paymentTransaction'],
      order: { createdDate: 'DESC' },
    });

    return allocations.map((a) => ({
      allocationId: a.allocationId,
      allocatedAmount: Number(a.allocatedAmount),
      previousBalanceDue: Number(a.previousBalanceDue),
      newBalanceDue: Number(a.newBalanceDue),
      createdDate: a.createdDate,
      receiptNumber: a.paymentTransaction?.receiptNumber || 'N/A',
      paymentDate: a.paymentTransaction?.paymentDate || a.createdDate,
      paymentMode: a.paymentTransaction?.paymentMode || 'Cash',
      transactionReference: a.paymentTransaction?.transactionReference || null,
      collectedByName: a.paymentTransaction?.collectedByName || null,
      status: a.paymentTransaction?.status || 'Completed',
      reversalReason: a.paymentTransaction?.reversalReason || null,
      notes: a.notes,
    }));
  }
}
