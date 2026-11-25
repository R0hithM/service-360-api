import { EntityManager, In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { Customer } from '../../models/entities/customer';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { DuePayment } from '../../models/entities/due-payment';
import { PaymentTransaction } from '../../models/entities/payment-transaction';
import { PaymentAllocation } from '../../models/entities/payment-allocation';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { fromPaise, sumPaise, toPaise } from '../../utils/currency';
import { CollectPaymentInput } from './payments.schema';

const isUuid = (val?: string | null): boolean =>
  Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val).trim()));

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
   * Monotonically generate the next sequential receipt number (e.g. REC-10001)
   * using pessimistic write locking on organization_code_sequences.
   */
  private static async getNextReceiptNumber(manager: EntityManager, organizationId: string): Promise<string> {
    const seqRepo = manager.getRepository(OrganizationCodeSequence);
    let seq = await seqRepo
      .createQueryBuilder('seq')
      .setLock('pessimistic_write')
      .where('seq.organizationId = :organizationId AND seq.masterTable = :masterTable', {
        organizationId,
        masterTable: 'payment_receipts',
      })
      .getOne();

    const now = Math.floor(Date.now() / 1000);
    if (!seq) {
      seq = seqRepo.create({
        organizationId,
        masterTable: 'payment_receipts',
        codePrefix: 'REC',
        lastNumber: 10000,
        createdDate: now,
        updatedDate: now,
      });
    }

    seq.lastNumber += 1;
    seq.updatedDate = now;
    await seqRepo.save(seq);

    return `${seq.codePrefix || 'REC'}-${seq.lastNumber}`;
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

      // 1. Pessimistic lock on Customer scoped strictly to caller's organizationId
      const custRepo = manager.getRepository(Customer);
      const custQb = custRepo
        .createQueryBuilder('c')
        .setLock('pessimistic_write')
        .where('c.organizationId = :orgId AND c.isDeleted = false', { orgId });

      if (isUuid(input.customerId)) {
        custQb.andWhere('c.customerId = :cid', { cid: input.customerId });
      } else {
        custQb.andWhere('c.code = :code', { code: input.customerId });
      }

      const customer = await custQb.getOne();
      if (!customer) {
        throw new Error(`Customer '${input.customerId}' not found in organization or has been deleted`);
      }

      const targetCustId = customer.customerId;
      const effectiveOrgId = orgId;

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
        const allocPaise = toPaise(Number(alloc.amount));
        const invoice = await invoiceRepo
          .createQueryBuilder('inv')
          .setLock('pessimistic_write')
          .where(
            'inv.invoiceId = :invId AND inv.organizationId = :orgId AND inv.customerId = :custId AND inv.isDeleted = false',
            {
              invId: alloc.invoiceId,
              orgId: effectiveOrgId,
              custId: targetCustId,
            }
          )
          .getOne();

        if (!invoice) {
          throw new Error(`Invoice '${alloc.invoiceId}' not found for this customer`);
        }

        const prevBalancePaise = toPaise(Number(invoice.balanceDue));
        if (allocPaise > prevBalancePaise) {
          throw new Error(
            `Allocated amount (₹${fromPaise(allocPaise).toFixed(2)}) for invoice '${invoice.invoiceNumber}' exceeds outstanding balance (₹${fromPaise(prevBalancePaise).toFixed(2)})`
          );
        }

        lockedInvoices.set(alloc.invoiceId, invoice);
      }

      // 4. Generate receipt number atomically only after all validations pass
      const receiptNumber = await PaymentsService.getNextReceiptNumber(manager, effectiveOrgId);

      // 5. Create PaymentTransaction header
      const txRepo = manager.getRepository(PaymentTransaction);
      const newTx = txRepo.create({
        organizationId: effectiveOrgId,
        receiptNumber,
        customerId: targetCustId,
        customerName: customer.name,
        customerPhone: customer.phone || null,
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

    // Load customer profile
    const custRepo = dbConfig.getRepository(Customer);
    const customer = await custRepo.findOne({
      where: { customerId: tx.customerId, organizationId: orgId },
    });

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
        : null,
    };
  }

  /**
   * List all payments collected for a given customer.
   */
  static async getCustomerPayments(customerId: string, organizationId?: string) {
    const txRepo = dbConfig.getRepository(PaymentTransaction);
    const allocRepo = dbConfig.getRepository(PaymentAllocation);

    if (!isUuid(customerId)) {
      return [];
    }

    const whereClause = organizationId
      ? { customerId, organizationId, isDeleted: false }
      : { customerId, isDeleted: false };

    const transactions = await txRepo.find({
      where: whereClause,
      order: { paymentDate: 'DESC' },
    });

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
   * Return financial statement of accounts (Ledger) for customer using integer paise arithmetic.
   * Only Completed (non-reversed, non-cancelled) payment receipts are credited.
   */
  static async getCustomerLedger(customerId: string, organizationId?: string) {
    if (!isUuid(customerId)) {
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

    const custRepo = dbConfig.getRepository(Customer);
    const customer = await custRepo.findOne({
      where: organizationId ? { customerId, organizationId } : { customerId },
    });

    const invRepo = dbConfig.getRepository(Invoice);
    const invoices = await invRepo.find({
      where: organizationId
        ? { customerId, organizationId, isDeleted: false }
        : { customerId, isDeleted: false },
      order: { createdDate: 'ASC' },
    });

    const txRepo = dbConfig.getRepository(PaymentTransaction);
    const transactions = await txRepo.find({
      where: organizationId
        ? { customerId, organizationId, isDeleted: false, status: 'Completed' }
        : { customerId, isDeleted: false, status: 'Completed' },
      order: { paymentDate: 'ASC' },
    });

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

    // Map Completed Payments as Credits (reduces receivable / balance customer owes)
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
      customer: customer
        ? {
            customerId: customer.customerId,
            code: customer.code,
            name: customer.name,
            phone: customer.phone,
            email: customer.email,
          }
        : null,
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
