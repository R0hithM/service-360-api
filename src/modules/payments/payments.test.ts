import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CollectPaymentSchema,
  OrgDuesQuerySchema,
  OrgLedgerQuerySchema,
  OrgTransactionsQuerySchema,
  RefundCustomerAdvanceSchema,
  ReversePaymentSchema,
} from './payments.schema';
import {
  buildOrgDayWiseLedger,
  computeOrgPaymentsSummary,
  formatOrgLedgerCsv,
  matchesCategoryFilter,
  normalizePaymentChannel,
  OrgLedgerDataset,
  projectOrgTransactions,
} from './payments-ledger.service';
import { PaymentsService } from './payments.service';
import { fromPaise, sumPaise, toPaise } from '../../utils/currency';

describe('Payments Module - Unit Tests', () => {
  const validCustUuid = '11111111-1111-4111-8111-111111111111';
  const validInvUuid1 = '22222222-2222-4222-8222-222222222222';
  const validInvUuid2 = '33333333-3333-4333-8333-333333333333';

  describe('Validation Schemas (Zod)', () => {
    it('should validate single invoice payment payload', () => {
      const payload = {
        customerId: validCustUuid,
        paymentMode: 'Cash' as const,
        totalAmount: 1500,
        allocations: [
          {
            invoiceId: validInvUuid1,
            amount: 1500,
            notes: 'Full payment',
          },
        ],
        notes: 'Cash collected at customer location',
      };

      const result = CollectPaymentSchema.safeParse(payload);
      assert.equal(result.success, true);
      if (result.success) {
        assert.equal(result.data.totalAmount, 1500);
        assert.equal(result.data.allocations.length, 1);
        assert.equal(result.data.allocations[0].amount, 1500);
      }
    });

    it('should validate multi-invoice consolidated payment payload', () => {
      const payload = {
        customerId: validCustUuid,
        paymentMode: 'UPI' as const,
        transactionReference: 'UPI-REF-998877',
        totalAmount: 5000,
        allocations: [
          {
            invoiceId: validInvUuid1,
            amount: 3000,
            notes: 'Oldest invoice cleared',
          },
          {
            invoiceId: validInvUuid2,
            amount: 2000,
            notes: 'Partial payment against latest AMC',
          },
        ],
        nextPromisedDate: 1735689600,
        collectedByName: 'Alex Field Agent',
      };

      const result = CollectPaymentSchema.safeParse(payload);
      assert.equal(result.success, true);
      if (result.success) {
        assert.equal(result.data.totalAmount, 5000);
        assert.equal(result.data.allocations.length, 2);
        assert.equal(result.data.allocations[0].amount + result.data.allocations[1].amount, 5000);
      }
    });

    it('should reject payment when totalAmount is non-positive or 0', () => {
      const payload = {
        customerId: validCustUuid,
        paymentMode: 'Cash' as const,
        totalAmount: 0,
        allocations: [{ invoiceId: validInvUuid1, amount: 0 }],
      };

      const result = CollectPaymentSchema.safeParse(payload);
      assert.equal(result.success, false);
    });

    it('should reject payment with empty allocations array', () => {
      const payload = {
        customerId: validCustUuid,
        paymentMode: 'Cash' as const,
        totalAmount: 2000,
        allocations: [],
      };

      const result = CollectPaymentSchema.safeParse(payload);
      assert.equal(result.success, false);
    });

    it('should reject allocation with invalid invoice UUID', () => {
      const payload = {
        customerId: validCustUuid,
        paymentMode: 'Cash' as const,
        totalAmount: 2000,
        allocations: [{ invoiceId: 'not-a-valid-uuid', amount: 2000 }],
      };

      const result = CollectPaymentSchema.safeParse(payload);
      assert.equal(result.success, false);
    });
  });

  describe('Ledger Running Balance Calculation', () => {
    it('should compute running balances and chronological debits/credits accurately', () => {
      interface MockEntry {
        type: 'INVOICE' | 'PAYMENT';
        debit: number;
        credit: number;
        date: number;
      }

      const mockEntries: MockEntry[] = [
        { type: 'INVOICE', debit: 10000, credit: 0, date: 100 },
        { type: 'PAYMENT', debit: 0, credit: 4000, date: 200 },
        { type: 'INVOICE', debit: 5000, credit: 0, date: 300 },
        { type: 'PAYMENT', debit: 0, credit: 6000, date: 400 },
      ];

      let running = 0;
      const computed = mockEntries.map((e) => {
        running += e.debit - e.credit;
        return { ...e, balance: running };
      });

      assert.equal(computed[0].balance, 10000);
      assert.equal(computed[1].balance, 6000);
      assert.equal(computed[2].balance, 11000);
      assert.equal(computed[3].balance, 5000);
      assert.equal(running, 5000);
    });
  });

  describe('Non-UUID Safety Guards', () => {
    it('should return empty payment list and zero ledger for non-UUID customer identifier without throwing', async () => {
      const payments = await PaymentsService.getCustomerPayments('non-uuid-customer');
      assert.deepEqual(payments, []);

      const ledger = await PaymentsService.getCustomerLedger('non-uuid-customer');
      assert.equal(ledger.summary.currentOutstanding, 0);
      assert.deepEqual(ledger.entries, []);

      const dueInvoiceIds = await PaymentsService.getCustomerDueInvoiceIds('non-uuid-customer');
      assert.deepEqual(dueInvoiceIds, []);
    });
  });

  describe('Integer Minor-Unit (Paise) Currency Arithmetic', () => {
    it('should eliminate IEEE-754 floating-point drift on decimal additions and subtractions', () => {
      assert.equal(fromPaise(toPaise(0.1) + toPaise(0.2)), 0.3);
      assert.equal(fromPaise(toPaise(1500.1) - toPaise(500.05)), 1000.05);
      assert.equal(sumPaise([333.33, 333.33, 333.34]), 100000);
      assert.equal(fromPaise(sumPaise([333.33, 333.33, 333.34])), 1000);
    });

    it('should reject non-finite monetary values', () => {
      assert.throws(() => toPaise(Number.NaN), /Invalid monetary amount/);
      assert.throws(() => toPaise(Number.POSITIVE_INFINITY), /Invalid monetary amount/);
    });
  });

  describe('Advance Policy & Reversal Schema Validation', () => {
    it('should default allowUnallocatedAdvance to false and reject >2 decimal precision', () => {
      const valid = CollectPaymentSchema.safeParse({
        customerId: validCustUuid,
        paymentMode: 'Cash',
        totalAmount: 1000.5,
        allocations: [{ invoiceId: validInvUuid1, amount: 1000.5 }],
      });
      assert.equal(valid.success, true);
      if (valid.success) {
        assert.equal(valid.data.allowUnallocatedAdvance, false);
      }

      const invalidPrecision = CollectPaymentSchema.safeParse({
        customerId: validCustUuid,
        paymentMode: 'Cash',
        totalAmount: 1000.555,
        allocations: [{ invoiceId: validInvUuid1, amount: 1000.55 }],
      });
      assert.equal(invalidPrecision.success, false);
    });

    it('should enforce minimum reversal reason length in ReversePaymentSchema', () => {
      assert.equal(ReversePaymentSchema.safeParse({ reason: 'ok' }).success, false);
      assert.equal(ReversePaymentSchema.safeParse({ reason: 'Cheque bounced by bank' }).success, true);
    });

    it('should validate RefundCustomerAdvanceSchema positive 2-decimal amounts and paymentMode', () => {
      const ok = RefundCustomerAdvanceSchema.safeParse({
        refundAmount: 1000,
        paymentMode: 'Bank Transfer',
        referenceNo: 'UTR-ADV-1',
      });
      assert.equal(ok.success, true);

      const zero = RefundCustomerAdvanceSchema.safeParse({
        refundAmount: 0,
        paymentMode: 'Cash',
      });
      assert.equal(zero.success, false);

      const tooManyDecimals = RefundCustomerAdvanceSchema.safeParse({
        refundAmount: 100.123,
        paymentMode: 'Cash',
      });
      assert.equal(tooManyDecimals.success, false);
    });
  });

  describe('Unified Organization Ledger Projections & Deduplication', () => {
    const emptyDataset = (): OrgLedgerDataset => ({
      paymentTransactions: [],
      allocations: [],
      invoices: [],
      invoicePayments: [],
      salesOrders: [],
      salesOrderPayments: [],
      purchaseOrders: [],
      purchaseOrderPayments: [],
      paymentModes: [
        {
          paymentModeId: 'pm-cash',
          organizationId: 'org-1',
          code: 'PM-01',
          name: 'Cash',
          paymentType: 'Cash',
          currency: 'INR',
          upiId: null,
          bankName: null,
          accountNo: null,
          ifsc: null,
          gateway: null,
          charge: 0,
          ledgerAccount: null,
          instantSettlement: true,
          description: null,
          isActive: true,
          displayOrder: 1,
          color: null,
          isDefault: true,
          createdDate: 1700000000,
          updatedDate: 1700000000,
          createdBy: null,
          updatedBy: null,
        },
        {
          paymentModeId: 'pm-upi',
          organizationId: 'org-1',
          code: 'PM-02',
          name: 'GPay UPI',
          paymentType: 'UPI',
          currency: 'INR',
          upiId: 'biz@upi',
          bankName: null,
          accountNo: null,
          ifsc: null,
          gateway: null,
          charge: 0,
          ledgerAccount: null,
          instantSettlement: true,
          description: null,
          isActive: true,
          displayOrder: 2,
          color: null,
          isDefault: false,
          createdDate: 1700000000,
          updatedDate: 1700000000,
          createdBy: null,
          updatedBy: null,
        },
      ],
      expenses: [],
      creditNotes: [],
      customerRefunds: [],
      salesReturns: [],
      customers: [],
    });

    it('should validate unified query schemas and normalize payment channels', () => {
      assert.equal(normalizePaymentChannel('GPay UPI'), 'UPI');
      assert.equal(normalizePaymentChannel('NEFT Bank Transfer'), 'Bank Transfer');
      assert.equal(normalizePaymentChannel('HDFC Debit Card'), 'Card');
      assert.equal(normalizePaymentChannel('Post-dated Cheque'), 'Cheque');
      assert.equal(normalizePaymentChannel(null), 'Cash');

      const txQ = OrgTransactionsQuerySchema.safeParse({ direction: 'Credit', page: '2', limit: '50' });
      assert.equal(txQ.success, true);
      const ledgerQ = OrgLedgerQuerySchema.safeParse({ fromDate: '2026-11-01', toDate: '2026-11-30' });
      assert.equal(ledgerQ.success, true);
      const duesQ = OrgDuesQuerySchema.safeParse({ dueType: 'customer_due', status: 'overdue' });
      assert.equal(duesQ.success, true);
    });

    it('should deduplicate SalesOrder dual-writes, PaymentTransaction-linked InvoicePayments, and converted CreditNotes', () => {
      const ds = emptyDataset();
      const day1 = 1793529000; // 2026-11-01 IST afternoon
      const day2 = day1 + 86400; // 2026-11-02

      // Dual-write Sale: SalesOrder + SalesOrderPayment AND unified Invoice + InvoicePayment
      ds.salesOrders.push({
        salesOrderId: 'so-1',
        organizationId: 'org-1',
        code: 'INV00100',
        customerId: null,
        customerName: 'Ramesh Dual',
        customerPhone: '9000000001',
        customerGstin: null,
        customerSegment: null,
        orderDate: day1,
        grossAmount: 1000,
        discountAmount: 0,
        taxableAmount: 1000,
        taxAmount: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        otherCharges: 0,
        roundOff: 0,
        grandTotal: 1000,
        amountPaid: 1000,
        balanceDue: 0,
        status: 'Completed',
        completedDate: day1,
        notes: null,
        isDeleted: false,
        createdDate: day1,
        updatedDate: day1,
        createdBy: null,
        updatedBy: null,
      });
      ds.salesOrderPayments.push({
        salesOrderPaymentId: 'sop-1',
        organizationId: 'org-1',
        salesOrderId: 'so-1',
        paymentModeId: 'pm-cash',
        amount: 1000,
        paymentDate: day1,
        referenceNo: null,
        notes: null,
        createdDate: day1,
        updatedDate: day1,
        createdBy: null,
        updatedBy: null,
      });
      ds.invoices.push({
        invoiceId: 'inv-1',
        organizationId: 'org-1',
        invoiceNumber: 'INV00100',
        customerId: null,
        customerName: 'Ramesh Dual',
        customerPhone: '9000000001',
        customerEmail: null,
        customerAddress: null,
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        sourceId: 'so-1',
        salesSourceType: 'lead_source',
        salesLeadSourceId: null,
        salesReferralId: null,
        salesSourceName: null,
        invoiceDate: day1,
        dueDate: day1,
        subtotal: 1000,
        taxAmount: 0,
        discountAmount: 0,
        exchangeAmount: 0,
        grandTotal: 1000,
        amountPaid: 1000,
        balanceDue: 0,
        status: 'Paid',
        paymentTerms: null,
        notes: null,
        isDeleted: false,
        createdDate: day1,
        updatedDate: day1,
        createdBy: null,
        updatedBy: null,
      });
      ds.invoicePayments.push({
        paymentId: 'ip-1',
        organizationId: 'org-1',
        invoiceId: 'inv-1',
        customerId: null,
        paymentMode: 'Cash',
        amount: 1000,
        paymentDate: day1,
        referenceNo: null,
        paymentTransactionId: null,
        receiptNumber: null,
        paymentSource: 'initial_invoice',
        isReversed: false,
        notes: 'Initial counter settlement note',
        createdDate: day1,
        updatedDate: day1,
        createdBy: null,
        updatedBy: null,
      });

      // Due Invoice settled via PaymentTransaction (creates both PT and linked IP) -> must count ONCE as Due Cleared
      ds.invoices.push({
        invoiceId: 'inv-2',
        organizationId: 'org-1',
        invoiceNumber: 'INV00101',
        customerId: 'c-2',
        customerName: 'Sita Service',
        customerPhone: '9000000002',
        customerEmail: null,
        customerAddress: null,
        invoiceCategory: 'Service Booking',
        sourceType: 'service_booking',
        sourceId: null,
        salesSourceType: 'lead_source',
        salesLeadSourceId: null,
        salesReferralId: null,
        salesSourceName: null,
        invoiceDate: day1,
        dueDate: day1 + 86400,
        subtotal: 600,
        taxAmount: 0,
        discountAmount: 0,
        exchangeAmount: 0,
        grandTotal: 600,
        amountPaid: 600,
        balanceDue: 0,
        status: 'Paid',
        paymentTerms: null,
        notes: null,
        isDeleted: false,
        createdDate: day1,
        updatedDate: day1,
        createdBy: null,
        updatedBy: null,
      });
      ds.paymentTransactions.push({
        paymentTransactionId: 'pt-1',
        organizationId: 'org-1',
        receiptNumber: 'REC-00001',
        customerId: 'c-2',
        customerName: 'Sita Service',
        customerPhone: '9000000002',
        paymentMode: 'GPay UPI',
        transactionReference: 'UTR-REC-1',
        paymentDate: day2,
        totalAmount: 600,
        allocatedAmount: 600,
        unallocatedAmount: 0,
        status: 'Completed',
        reversalReason: null,
        reversalDate: null,
        reversedBy: null,
        nextPromisedDate: null,
        collectedBy: null,
        collectedByName: null,
        cashHandedOver: null,
        officeVerifiedCash: null,
        cashShortfall: null,
        shortfallReason: null,
        notes: 'Final due settlement',
        isDeleted: false,
        createdDate: day2,
        updatedDate: day2,
        createdBy: null,
        updatedBy: null,
      });
      ds.allocations.push({
        allocationId: 'alloc-1',
        organizationId: 'org-1',
        paymentTransactionId: 'pt-1',
        invoiceId: 'inv-2',
        allocatedAmount: 600,
        previousBalanceDue: 600,
        newBalanceDue: 0,
        notes: null,
        createdDate: day2,
      });
      ds.invoicePayments.push({
        paymentId: 'ip-2',
        organizationId: 'org-1',
        invoiceId: 'inv-2',
        customerId: 'c-2',
        paymentMode: 'GPay UPI',
        amount: 600,
        paymentDate: day2,
        referenceNo: 'REC-00001',
        paymentTransactionId: 'pt-1',
        receiptNumber: 'REC-00001',
        paymentSource: 'receipt_allocation',
        isReversed: false,
        notes: 'Settled via REC-00001',
        createdDate: day2,
        updatedDate: day2,
        createdBy: null,
        updatedBy: null,
      });

      // Reversed receipt -> retained for audit history, isRealized = false
      ds.paymentTransactions.push({
        paymentTransactionId: 'pt-rev',
        organizationId: 'org-1',
        receiptNumber: 'REC-00002',
        customerId: 'c-2',
        customerName: 'Sita Service',
        customerPhone: null,
        paymentMode: 'Cheque',
        transactionReference: 'CHQ-11',
        paymentDate: day2,
        totalAmount: 500,
        allocatedAmount: 500,
        unallocatedAmount: 0,
        status: 'Reversed',
        reversalReason: 'Cheque bounced',
        reversalDate: day2 + 60,
        reversedBy: null,
        nextPromisedDate: null,
        collectedBy: null,
        collectedByName: null,
        cashHandedOver: null,
        officeVerifiedCash: null,
        cashShortfall: null,
        shortfallReason: null,
        notes: null,
        isDeleted: false,
        createdDate: day2,
        updatedDate: day2,
        createdBy: null,
        updatedBy: null,
      });

      // Converted CreditNote (has paymentTransactionId) -> must NOT duplicate pt-1
      ds.creditNotes.push({
        creditNoteId: 'cn-converted',
        organizationId: 'org-1',
        code: 'CN-00001',
        customerId: 'c-2',
        customerName: 'Sita Service',
        customerPhone: null,
        customerEmail: null,
        customerCity: null,
        customerGstin: null,
        customerAddress: null,
        issueDate: day2,
        reason: 'Converted advance',
        noteType: 'direct',
        description: null,
        customerProductId: null,
        sourceSalesOrderId: null,
        status: 'Invoiced',
        gstOption: 'Included',
        subtotalAmount: 600,
        billDiscountType: 'amount',
        billDiscountValue: 0,
        discountAmount: 0,
        taxableAmount: 600,
        taxAmount: 0,
        grandTotal: 600,
        creditAmount: 600,
        adjustedAmount: 600,
        remainingCredit: 0,
        refundedAmount: 0,
        retainedAdvanceAmount: 0,
        refundStatus: 'None',
        balancePayable: 0,
        paymentModeId: null,
        paymentMode: 'GPay UPI',
        referenceNo: null,
        paymentTransactionId: 'pt-1',
        convertedInvoiceId: 'inv-2',
        convertedSalesOrderId: null,
        convertedInvoiceNumber: 'INV00101',
        convertedDate: day2,
        notes: null,
        isDeleted: false,
        createdDate: day2,
        updatedDate: day2,
        createdBy: null,
        updatedBy: null,
      });

      // Purchase Order outflow + Emergency Fuel Expense + Non-refund Replacement SalesReturn (excluded)
      ds.purchaseOrders.push({
        purchaseOrderId: 'po-1',
        organizationId: 'org-1',
        code: 'PO00010',
        supplierId: 'sup-1',
        supplierName: 'Aqua Wholesalers',
        supplierPhone: null,
        supplierGstin: null,
        poDate: day1,
        grossAmount: 800,
        discountAmount: 0,
        taxableAmount: 800,
        taxAmount: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        otherCharges: 0,
        roundOff: 0,
        grandTotal: 800,
        amountPaid: 300,
        balanceDue: 500,
        status: 'Completed',
        completedDate: day1,
        notes: null,
        isDeleted: false,
        createdDate: day1,
        updatedDate: day1,
        createdBy: null,
        updatedBy: null,
      });
      ds.purchaseOrderPayments.push({
        purchaseOrderPaymentId: 'pop-1',
        organizationId: 'org-1',
        purchaseOrderId: 'po-1',
        paymentModeId: 'pm-upi',
        amount: 300,
        paymentDate: day1,
        referenceNo: 'UTR-PO-1',
        notes: null,
        createdDate: day1,
        updatedDate: day1,
        createdBy: null,
        updatedBy: null,
      });
      ds.expenses.push({
        expenseId: 'exp-1',
        organizationId: 'org-1',
        expenseNumber: 'EXP-001',
        code: 'EXP-001',
        expenseDate: '2026-11-02',
        expenseCategory: 'Travel & Conveyance',
        expenseFor: 'Technician',
        technicianId: null,
        technicianName: 'Arun Tech',
        expenseForPersonId: null,
        expenseForPersonName: null,
        expenseForPersonPhone: null,
        expenseForPersonPurpose: null,
        paidTo: 'HP Pump',
        paymentMode: 'Cash',
        amount: 150.25,
        paidBy: 'Admin',
        description: '=SUM(A1:A2) Emergency Fuel',
        receiptAttached: null,
        receiptUrl: null,
        notes: 'Auto-recorded from Service SRV-1 cash handover shortfall',
        createdBy: null,
        createdDate: day2,
        updatedDate: day2,
      });
      ds.salesReturns.push({
        salesReturnId: 'sr-replace',
        organizationId: 'org-1',
        code: 'SRTN0001',
        salesOrderId: 'so-1',
        salesOrderCode: 'INV00100',
        customerId: null,
        customerName: 'Ramesh Dual',
        customerPhone: null,
        returnDate: day2,
        resolution: 'Replacement',
        paymentModeId: null,
        refundReference: null,
        totalTaxableAmount: 500,
        totalTaxAmount: 0,
        totalReturnAmount: 500,
        status: 'Completed',
        notes: null,
        isDeleted: false,
        createdDate: day2,
        updatedDate: day2,
        createdBy: null,
        updatedBy: null,
      });

      const { transactions, allocInvoiceMetaMap } = projectOrgTransactions(ds, 330);

      // Should have exactly 5 entries: ip-1 (1000), pt-1 (600), pt-rev (500 Reversed), pop-1 (-300), exp-1 (-150.25)
      assert.equal(transactions.length, 5);
      const sopDup = transactions.find((t) => t.sourceModule === 'sales_order_payment');
      assert.equal(sopDup, undefined, 'Dual-write SalesOrderPayment must be deduplicated');
      const cnDup = transactions.find((t) => t.sourceModule === 'credit_note');
      assert.equal(cnDup, undefined, 'Converted CreditNote must not duplicate PaymentTransaction');
      const srDup = transactions.find((t) => t.sourceModule === 'sales_return');
      assert.equal(srDup, undefined, 'Non-refund Replacement SalesReturn must be excluded');

      const ptTx = transactions.find((t) => t.id === 'pt-1');
      assert.ok(ptTx);
      assert.equal(ptTx.isDueCleared, true);
      assert.equal(ptTx.category, 'Due Cleared');
      assert.equal(ptTx.moduleGroup, 'service');

      const expTx = transactions.find((t) => t.id === 'exp-1');
      assert.ok(expTx);
      assert.equal(expTx.moduleGroup, 'service');

      // Day-wise ledger over day2 only -> day1 net (+1000 - 300 = +700) must become openingBalanceBeforeRange
      const day2Ledger = buildOrgDayWiseLedger(
        transactions,
        {
          fromDate: '2026-11-02',
          toDate: '2026-11-02',
          direction: 'all',
          category: 'all',
          tzOffsetMinutes: 330,
        },
        allocInvoiceMetaMap,
      );
      assert.equal(day2Ledger.openingBalanceBeforeRange, 700);
      assert.equal(day2Ledger.totalCredit, 600);
      assert.equal(day2Ledger.totalDebit, 150.25);
      assert.equal(day2Ledger.netChange, 449.75);
      assert.equal(day2Ledger.finalClosingBalance, 1149.75);

      const summary = computeOrgPaymentsSummary(transactions, [], 330, undefined, undefined, day2);
      assert.equal(summary.totalCredit, 1600);
      assert.equal(summary.totalDebit, 450.25);
      assert.equal(summary.netCashflow, 1149.75);
      assert.equal(summary.dueClearedCount, 1);
      assert.equal(summary.dueClearedAmount, 600);
      assert.equal(summary.reversedCount, 1);
      assert.equal(summary.purchasePaidAmount, 300);
      assert.equal(summary.expensePaidAmount, 150.25);

      const csv = formatOrgLedgerCsv(day2Ledger);
      assert.ok(csv.startsWith('\uFEFF'), 'CSV export must start with UTF-8 BOM');
      assert.ok(csv.includes("'=SUM(A1:A2)"), 'CSV export must escape formula injection prefix');
    });

    it('keeps POSTGRES_DB.sql, db.sql, modular SQL DDLs, TypeORM entities, and db.ts aligned on ledger indexes', () => {
      const repoRoot = path.resolve(__dirname, '../../../');
      const pgSql = fs.readFileSync(path.join(repoRoot, 'POSTGRES_DB.sql'), 'utf8');
      const dbSql = fs.readFileSync(path.join(repoRoot, 'db.sql'), 'utf8');
      const invSql = fs.readFileSync(path.join(repoRoot, 'invoices_and_due_payments.sql'), 'utf8');
      const rfdSql = fs.readFileSync(path.join(repoRoot, 'customer_refunds.sql'), 'utf8');
      const dbTs = fs.readFileSync(path.join(repoRoot, 'src/config/db.ts'), 'utf8');

      const requiredIndexes = [
        'idx_payment_transactions_org_date',
        'idx_invoice_payments_org_date',
        'idx_purchase_order_payments_org_date',
        'idx_sales_order_payments_org_date',
        'idx_customer_refunds_org_date',
      ];

      for (const idxName of requiredIndexes) {
        assert.ok(pgSql.includes(idxName), `POSTGRES_DB.sql must define ${idxName}`);
        assert.ok(dbSql.includes(idxName), `db.sql must define ${idxName}`);
      }

      assert.ok(invSql.includes('idx_payment_transactions_org_date'));
      assert.ok(invSql.includes('idx_invoice_payments_org_date'));
      assert.ok(rfdSql.includes('idx_customer_refunds_org_date'));

      for (const idxName of [
        'idx_payment_transactions_org_date',
        'idx_invoice_payments_org_date',
        'idx_purchase_order_payments_org_date',
        'idx_sales_order_payments_org_date',
      ]) {
        assert.ok(dbTs.includes(idxName), `src/config/db.ts must ensure ${idxName} at startup`);
      }

      const entityChecks: Array<[string, string]> = [
        ['src/models/entities/payment-transaction.ts', 'idx_payment_transactions_org_date'],
        ['src/models/entities/invoice-payment.ts', 'idx_invoice_payments_org_date'],
        ['src/models/entities/purchase-order-payment.ts', 'idx_purchase_order_payments_org_date'],
        ['src/models/entities/sales-order-payment.ts', 'idx_sales_order_payments_org_date'],
        ['src/models/entities/customer-refund.ts', 'idx_customer_refunds_org_date'],
      ];
      for (const [relPath, idxName] of entityChecks) {
        const content = fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
        assert.ok(content.includes(idxName), `${relPath} must declare @Index('${idxName}')`);
      }

      const ipEntity = fs.readFileSync(
        path.join(repoRoot, 'src/models/entities/invoice-payment.ts'),
        'utf8',
      );
      assert.ok(ipEntity.includes("name: 'payment_source'"));
      for (const content of [pgSql, dbSql, invSql, dbTs]) {
        assert.ok(content.includes('payment_source'));
      }
    });

    it('should classify explicit paymentSource deterministically even when custom user notes mention settlement', () => {
      const ds = emptyDataset();
      const day = 1793529000;
      ds.invoices.push({
        invoiceId: 'inv-src-1',
        organizationId: 'org-1',
        invoiceNumber: 'INV-SRC-1',
        customerId: null,
        customerName: 'Custom Note Buyer',
        customerPhone: null,
        customerEmail: null,
        customerAddress: null,
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        sourceId: null,
        salesSourceType: 'lead_source',
        salesLeadSourceId: null,
        salesReferralId: null,
        salesSourceName: null,
        invoiceDate: day,
        dueDate: day,
        subtotal: 1000,
        taxAmount: 0,
        discountAmount: 0,
        exchangeAmount: 0,
        grandTotal: 1000,
        amountPaid: 1000,
        balanceDue: 0,
        status: 'Paid',
        paymentTerms: null,
        notes: null,
        isDeleted: false,
        createdDate: day,
        updatedDate: day,
        createdBy: null,
        updatedBy: null,
      });
      ds.invoicePayments.push({
        paymentId: 'ip-explicit-init',
        organizationId: 'org-1',
        invoiceId: 'inv-src-1',
        customerId: null,
        paymentMode: 'Cash',
        amount: 500,
        paymentDate: day,
        referenceNo: null,
        paymentTransactionId: null,
        receiptNumber: null,
        paymentSource: 'initial_invoice',
        isReversed: false,
        notes: 'Customer requested settlement receipt',
        createdDate: day,
        updatedDate: day,
        createdBy: null,
        updatedBy: null,
      });
      ds.invoicePayments.push({
        paymentId: 'ip-explicit-due',
        organizationId: 'org-1',
        invoiceId: 'inv-src-1',
        customerId: null,
        paymentMode: 'UPI',
        amount: 500,
        paymentDate: day + 60,
        referenceNo: null,
        paymentTransactionId: null,
        receiptNumber: null,
        paymentSource: 'due_settlement',
        isReversed: false,
        notes: 'Final counter cash',
        createdDate: day + 60,
        updatedDate: day + 60,
        createdBy: null,
        updatedBy: null,
      });

      const { transactions } = projectOrgTransactions(ds, 330);
      const initTx = transactions.find((t) => t.id === 'ip-explicit-init');
      const dueTx = transactions.find((t) => t.id === 'ip-explicit-due');
      assert.ok(initTx);
      assert.equal(initTx.category, 'Product Sale');
      assert.equal(initTx.isDueCleared, false);
      assert.ok(dueTx);
      assert.equal(dueTx.category, 'Due Cleared');
      assert.equal(dueTx.isDueCleared, true);
    });

    it('projects settled zero-billing (warranty) service invoices without InvoicePayment rows and ignores unpaid non-zero service invoices', () => {
      const ds = emptyDataset();
      const day = 1793529000;

      // Under-warranty ₹0 service invoice (no InvoicePayment row created)
      ds.invoices.push({
        invoiceId: 'inv-warranty-0',
        organizationId: 'org-1',
        invoiceNumber: 'MB-10099',
        customerId: 'cust-w1',
        customerName: 'Warranty Customer',
        customerPhone: '9876543210',
        customerEmail: null,
        customerAddress: null,
        invoiceCategory: 'Service Booking',
        sourceType: 'service_booking',
        sourceId: 'sr-warranty-0',
        salesSourceType: null,
        salesLeadSourceId: null,
        salesReferralId: null,
        salesSourceName: null,
        invoiceDate: day,
        dueDate: day,
        subtotal: 0,
        taxAmount: 0,
        discountAmount: 0,
        exchangeAmount: 0,
        grandTotal: 0,
        amountPaid: 0,
        balanceDue: 0,
        status: 'Paid',
        paymentTerms: null,
        notes: 'Service Request #SR-10099 • Under Warranty',
        isDeleted: false,
        createdDate: day,
        updatedDate: day,
        createdBy: null,
        updatedBy: null,
      });

      // Unpaid non-zero service invoice (must NOT be projected as a realized transaction)
      ds.invoices.push({
        invoiceId: 'inv-unpaid-svc',
        organizationId: 'org-1',
        invoiceNumber: 'MB-10100',
        customerId: 'cust-w2',
        customerName: 'Due Service Customer',
        customerPhone: null,
        customerEmail: null,
        customerAddress: null,
        invoiceCategory: 'Service Booking',
        sourceType: 'service_booking',
        sourceId: 'sr-unpaid',
        salesSourceType: null,
        salesLeadSourceId: null,
        salesReferralId: null,
        salesSourceName: null,
        invoiceDate: day,
        dueDate: day,
        subtotal: 500,
        taxAmount: 0,
        discountAmount: 0,
        exchangeAmount: 0,
        grandTotal: 500,
        amountPaid: 0,
        balanceDue: 500,
        status: 'Pending',
        paymentTerms: null,
        notes: null,
        isDeleted: false,
        createdDate: day,
        updatedDate: day,
        createdBy: null,
        updatedBy: null,
      });

      const { transactions } = projectOrgTransactions(ds, 330);
      assert.equal(transactions.length, 1);

      const tx = transactions[0];
      assert.equal(tx.id, 'inv-warranty-0');
      assert.equal(tx.code, 'MB-10099-PAY');
      assert.equal(tx.category, 'Service Payment');
      assert.equal(tx.moduleGroup, 'service');
      assert.equal(tx.documentNumber, 'MB-10099');
      assert.equal(tx.amount, 0);
      assert.equal(tx.documentTotal, 0);
      assert.equal(tx.remainingDue, 0);
      assert.equal(tx.documentStatus, 'Paid');
      assert.equal(tx.serviceRequestId, 'sr-warranty-0');
      assert.equal(matchesCategoryFilter(tx, 'service'), true);

      const summary = computeOrgPaymentsSummary(transactions, [], 330, undefined, undefined, day, ds.invoices);
      assert.equal(summary.totalCredit, 0);
      assert.equal(summary.serviceCollectedAmount, 0);
      assert.equal(summary.todaySummary.collectedToday, 0);
    });

    it('attaches agentHandover on Service Payment and aggregates staffCashInHandToday in todaySummary', () => {
      const ds = emptyDataset();
      const day = 1793529000;
      ds.invoices.push({
        invoiceId: 'inv-handover-1',
        organizationId: 'org-1',
        invoiceNumber: 'MB-10012',
        customerId: 'cust-h1',
        customerName: 'bharat',
        customerPhone: '9182029000',
        customerEmail: null,
        customerAddress: null,
        invoiceCategory: 'Service Booking',
        sourceType: 'service_booking',
        sourceId: 'sr-handover-1',
        salesSourceType: null,
        salesLeadSourceId: null,
        salesReferralId: null,
        salesSourceName: null,
        invoiceDate: day,
        dueDate: day,
        subtotal: 3333,
        taxAmount: 0,
        discountAmount: 0,
        exchangeAmount: 0,
        grandTotal: 3333,
        amountPaid: 3333,
        balanceDue: 0,
        status: 'Paid',
        paymentTerms: null,
        notes: null,
        isDeleted: false,
        createdDate: day,
        updatedDate: day,
        createdBy: null,
        updatedBy: null,
      });
      ds.invoicePayments.push({
        paymentId: 'ip-handover-1',
        organizationId: 'org-1',
        invoiceId: 'inv-handover-1',
        customerId: 'cust-h1',
        paymentMode: 'Cash',
        amount: 3333,
        paymentDate: day,
        referenceNo: null,
        paymentTransactionId: null,
        receiptNumber: null,
        paymentSource: 'service_closure',
        isReversed: false,
        notes: 'Initial on-site payment for Service SR-10024',
        createdDate: day,
        updatedDate: day,
        createdBy: null,
        updatedBy: null,
      });
      ds.serviceRequests = [
        {
          serviceRequestId: 'sr-handover-1',
          organizationId: 'org-1',
          requestNumber: 'SR-10024',
          customerId: 'cust-h1',
          technicianId: 'tech-sai',
          technicianName: 'sai',
          paymentMode: 'Cash',
          customerPaidAmount: 3333,
          cashHandedOver: 0,
          officeVerifiedCash: 0,
          cashShortfall: 3333,
          shortfallReason: 'Pending Next-Day Office Deposit',
          shortfallSettlementNotes: 'ttt',
        } as never,
      ];

      const { transactions } = projectOrgTransactions(ds, 330);
      assert.equal(transactions.length, 1);
      const tx = transactions[0];
      assert.ok(tx.agentHandover);
      assert.equal(tx.agentHandover.technicianName, 'sai');
      assert.equal(tx.agentHandover.collectedAmount, 3333);
      assert.equal(tx.agentHandover.submittedAmount, 0);
      assert.equal(tx.agentHandover.remainingAmount, 3333);
      assert.equal(tx.agentHandover.shortfallReason, 'Pending Next-Day Office Deposit');
      assert.equal(tx.agentHandover.settlementNotes, 'ttt');

      const summary = computeOrgPaymentsSummary(transactions, [], 330, undefined, undefined, day, ds.invoices);
      assert.equal(summary.todaySummary.staffCashInHandToday, 3333);
      assert.equal(summary.todaySummary.staffCashHoldingList?.length, 1);
      assert.equal(summary.todaySummary.staffCashHoldingList?.[0].staffName, 'sai');
      assert.equal(summary.todaySummary.staffCashHoldingList?.[0].remainingAmount, 3333);
    });
  });
});
