import { EntityManager, In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { Customer } from '../../models/entities/customer';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { DuePayment } from '../../models/entities/due-payment';
import { PaymentTransaction } from '../../models/entities/payment-transaction';
import { PaymentAllocation } from '../../models/entities/payment-allocation';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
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

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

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
   * Collect payment against one or multiple invoices atomically.
   */
  static async collectPayment(
    orgId: string,
    input: CollectPaymentInput,
    userId: string | null
  ) {
    return await dbConfig.transaction(async (manager) => {
      const nowEpoch = Math.floor(Date.now() / 1000);
      const paymentDate = input.paymentDate
        ? (typeof input.paymentDate === 'string' ? Math.floor(new Date(input.paymentDate).getTime() / 1000) : Math.floor(input.paymentDate > 9999999999 ? input.paymentDate / 1000 : input.paymentDate))
        : nowEpoch;

      const nextPromisedEpoch = input.nextPromisedDate
        ? (typeof input.nextPromisedDate === 'string' ? Math.floor(new Date(input.nextPromisedDate).getTime() / 1000) : Math.floor(input.nextPromisedDate > 9999999999 ? input.nextPromisedDate / 1000 : input.nextPromisedDate))
        : null;

      // 1. Pessimistic lock on Customer
      let targetCustId = input.customerId;
      const custRepo = manager.getRepository(Customer);
      let customer: Customer | null = null;

      if (isUuid(targetCustId)) {
        customer = await custRepo
          .createQueryBuilder('c')
          .setLock('pessimistic_write')
          .where('c.customerId = :cid AND c.isDeleted = false', { cid: targetCustId })
          .getOne();
      } else {
        customer = await custRepo
          .createQueryBuilder('c')
          .setLock('pessimistic_write')
          .where('c.code = :code AND c.isDeleted = false', { code: targetCustId })
          .getOne();
      }

      if (!customer) {
        throw new Error(`Customer '${input.customerId}' not found or has been deleted`);
      }

      targetCustId = customer.customerId;
      const effectiveOrgId = customer.organizationId || orgId;

      // 2. Validate total amount and allocations
      const totalAmount = Number(input.totalAmount);
      if (isNaN(totalAmount) || totalAmount <= 0) {
        throw new Error('Total payment amount must be greater than zero');
      }

      const totalAllocated = input.allocations.reduce((sum, a) => sum + Number(a.amount), 0);
      if (totalAllocated > totalAmount + 0.001) {
        throw new Error(`Sum of allocations (₹${totalAllocated.toFixed(2)}) cannot exceed total payment amount (₹${totalAmount.toFixed(2)})`);
      }

      const unallocatedAmount = Math.max(0, totalAmount - totalAllocated);

      // 3. Pessimistic lock and update on each targeted Invoice
      const invoiceRepo = manager.getRepository(Invoice);
      const dueRepo = manager.getRepository(DuePayment);
      const invPaymentRepo = manager.getRepository(InvoicePayment);
      const allocationRepo = manager.getRepository(PaymentAllocation);

      // Generate receipt number atomically
      const receiptNumber = await PaymentsService.getNextReceiptNumber(manager, effectiveOrgId);

      // Create PaymentTransaction header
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
        allocatedAmount: totalAllocated,
        unallocatedAmount,
        nextPromisedDate: nextPromisedEpoch,
        collectedBy: isUuid(input.collectedBy) ? input.collectedBy : (isUuid(userId) ? userId : null),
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
      const seenInvoiceIds = new Set<string>();

      for (const alloc of input.allocations) {
        if (seenInvoiceIds.has(alloc.invoiceId)) {
          throw new Error(`Duplicate invoice allocation for invoice '${alloc.invoiceId}'`);
        }
        seenInvoiceIds.add(alloc.invoiceId);

        const allocAmt = round2(Number(alloc.amount));
        if (allocAmt <= 0) continue;

        const invoice = await invoiceRepo
          .createQueryBuilder('inv')
          .setLock('pessimistic_write')
          .where('inv.invoiceId = :invId AND inv.organizationId = :orgId AND inv.customerId = :custId AND inv.isDeleted = false', {
            invId: alloc.invoiceId,
            orgId: effectiveOrgId,
            custId: targetCustId,
          })
          .getOne();

        if (!invoice) {
          throw new Error(`Invoice '${alloc.invoiceId}' not found for this customer`);
        }

        const prevBalance = round2(Number(invoice.balanceDue));
        if (allocAmt > prevBalance + 0.001) {
          throw new Error(
            `Allocated amount (₹${allocAmt.toFixed(2)}) for invoice '${invoice.invoiceNumber}' exceeds outstanding balance (₹${prevBalance.toFixed(2)})`
          );
        }

        const prevPaid = round2(Number(invoice.amountPaid) || 0);
        const newPaid = round2(prevPaid + allocAmt);
        const newBalance = round2(Math.max(0, prevBalance - allocAmt));

        // Update Invoice
        invoice.amountPaid = newPaid;
        invoice.balanceDue = newBalance;
        invoice.status = newBalance <= 0 ? 'Paid' : 'Partially Paid';
        if (nextPromisedEpoch) {
          invoice.dueDate = nextPromisedEpoch;
        }
        invoice.updatedDate = nowEpoch;
        invoice.updatedBy = isUuid(userId) ? userId : invoice.updatedBy;
        await invoiceRepo.save(invoice);

        // Sync DuePayment record if present
        try {
          const duePayment = await dueRepo.findOne({
            where: { invoiceId: invoice.invoiceId, isDeleted: false },
          });
          if (duePayment) {
            duePayment.paidAmount = Number(duePayment.paidAmount || 0) + allocAmt;
            duePayment.outstandingAmount = newBalance;
            duePayment.status = newBalance <= 0 ? 'Settled' : 'Partially Paid';
            if (nextPromisedEpoch) {
              duePayment.dueDate = nextPromisedEpoch;
            }
            duePayment.updatedDate = nowEpoch;
            duePayment.updatedBy = isUuid(userId) ? userId : duePayment.updatedBy;
            await dueRepo.save(duePayment);
          }
        } catch (dueErr) {
          console.warn('[PaymentsService] Error updating linked due payment:', dueErr);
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

        // Create backward-compatible InvoicePayment record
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
   * Retrieve full printable receipt data with allocations breakdown and customer profile.
   */
  static async getReceipt(orgId: string, receiptNumberOrId: string) {
    const txRepo = dbConfig.getRepository(PaymentTransaction);
    const qb = txRepo.createQueryBuilder('tx')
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
      where: { paymentTransactionId: tx.paymentTransactionId },
      relations: ['invoice'],
      order: { createdDate: 'ASC' },
    });

    // Load customer profile
    const custRepo = dbConfig.getRepository(Customer);
    const customer = await custRepo.findOne({
      where: { customerId: tx.customerId },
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
   * Return financial statement of accounts (Ledger) for customer.
   */
  static async getCustomerLedger(customerId: string, organizationId?: string) {
    if (!isUuid(customerId)) {
      return {
        customer: null,
        summary: {
          totalInvoiced: 0,
          totalPaid: 0,
          currentOutstanding: 0,
          ledgerCount: 0,
        },
        entries: [],
      };
    }

    const custRepo = dbConfig.getRepository(Customer);
    const customer = await custRepo.findOne({
      where: { customerId },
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
        debit: Number(inv.grandTotal || 0),
        credit: 0,
        runningBalance: 0,
      });
    }

    // Map Payments as Credits (reduces receivable / balance customer owes)
    for (const tx of transactions) {
      entries.push({
        id: tx.paymentTransactionId,
        date: tx.paymentDate,
        type: 'PAYMENT',
        referenceNumber: tx.receiptNumber,
        description: `Payment Received (${tx.paymentMode})`,
        debit: 0,
        credit: Number(tx.totalAmount || 0),
        runningBalance: 0,
      });
    }

    // Chronological order
    entries.sort((a, b) => a.date - b.date);

    let running = 0;
    let totalInvoiced = 0;
    let totalPaid = 0;

    for (const entry of entries) {
      running = round2(running + entry.debit - entry.credit);
      entry.runningBalance = running;
      totalInvoiced = round2(totalInvoiced + entry.debit);
      totalPaid = round2(totalPaid + entry.credit);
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
        totalInvoiced,
        totalPaid,
        currentOutstanding: running,
        ledgerCount: entries.length,
      },
      entries,
    };
  }

  /**
   * Return all invoice IDs for a customer that have ever been tracked as a due payment
   * (Pending, Partially Paid, Overdue, or Settled/Received via collection allocations).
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
      .where('tx.customerId = :customerId AND tx.isDeleted = false', { customerId });

    if (organizationId) {
      allocQb.andWhere('tx.organizationId = :organizationId', { organizationId });
    }
    const allocRows = await allocQb.getRawMany<{ invoiceId: string }>();

    const invPaymentRepo = dbConfig.getRepository(InvoicePayment);
    const invPayQb = invPaymentRepo
      .createQueryBuilder('ip')
      .select('DISTINCT ip.invoiceId', 'invoiceId')
      .where('ip.customerId = :customerId', { customerId })
      .andWhere("(ip.notes IS NULL OR ip.notes <> 'Initial invoice settlement')");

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
   * Return payment allocations for a specific invoice.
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
      notes: a.notes,
    }));
  }
}
