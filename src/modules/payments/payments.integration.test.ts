import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import express from 'express';
import { dbConfig, initializeDatabase } from '../../config/db';
import paymentsRouter from './payments.router';
import invoicesRouter from '../invoices/invoices.router';
import duePaymentsRouter from '../due-payments/due-payments.router';
import { PaymentsService } from './payments.service';
import { Organization } from '../../models/entities/organization';
import { Customer } from '../../models/entities/customer';
import { Invoice } from '../../models/entities/invoice';
import { DuePayment } from '../../models/entities/due-payment';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { PaymentTransaction } from '../../models/entities/payment-transaction';
import { PaymentMode } from '../../models/entities/payment-mode';
import { SalesOrder } from '../../models/entities/sales-order';
import { SalesOrderPayment } from '../../models/entities/sales-order-payment';
import { PurchaseOrder } from '../../models/entities/purchase-order';
import { PurchaseOrderPayment } from '../../models/entities/purchase-order-payment';
import { Expense } from '../../models/entities/expense';
import { CreditNote } from '../../models/entities/credit-note';
import { CustomerRefund } from '../../models/entities/customer-refund';
import { SalesReturn } from '../../models/entities/sales-return';
import { unixSeconds } from '../../utils/unix-time';

describe('Payments Module - Live PostgreSQL Integration Tests', () => {
  const org1Id = '11110000-1111-4111-8111-111100001111';
  const org2Id = '22220000-2222-4222-8222-222200002222';
  const org3Id = '33331111-1111-4111-8111-111100001111';
  const orgLedgerId = '77770000-7777-4777-8777-777700007777';
  const orgLedgerOtherId = '88880000-8888-4888-8888-888800008888';
  const cust1Id = '33330000-3333-4333-8333-333300003333';
  const custAId = '33330000-3333-4333-8333-333300003334';
  const custBId = '33330000-3333-4333-8333-333300003335';
  const inv1Id = '44440000-4444-4444-8444-444400004441';
  const inv2Id = '44440000-4444-4444-8444-444400004442';
  const inv3Id = '44440000-4444-4444-8444-444400004443';
  const invAId = '44440000-4444-4444-8444-444400004444';
  const invBId = '44440000-4444-4444-8444-444400004445';

  let isDbConnected = false;

  async function cleanup() {
    for (const orgId of [org1Id, org2Id, org3Id, orgLedgerId, orgLedgerOtherId]) {
      try {
        await dbConfig.query(`DELETE FROM expenses WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM customer_refunds WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM credit_notes WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM sales_returns WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM purchase_order_payments WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM purchase_orders WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM sales_order_payments WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM sales_orders WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM payment_modes WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM payment_allocations WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM invoice_payments WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM payment_transactions WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM due_payments WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM invoices WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM customers WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM organization_code_sequences WHERE organization_id = $1`, [orgId]);
        await dbConfig.query(`DELETE FROM organizations WHERE organization_id = $1`, [orgId]);
      } catch {
        // ignore cleanup errors
      }
    }
  }

  before(async () => {
    try {
      await initializeDatabase();
      isDbConnected = dbConfig.isInitialized;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (process.env.REQUIRE_DB === 'true') {
        throw new Error(`[Payments Integration Test] Database required (REQUIRE_DB=true) but unavailable: ${msg}`);
      }
      console.warn('[Payments Integration Test] Database unavailable, skipping:', msg);
      return;
    }

    if (!isDbConnected) return;

    await cleanup();
    const now = unixSeconds();

    const orgRepo = dbConfig.getRepository(Organization);
    await orgRepo.save([
      orgRepo.create({
        organizationId: org1Id,
        name: 'Payments IT Org 1',
        slug: `pay-it-1-${Date.now()}`,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
      orgRepo.create({
        organizationId: org2Id,
        name: 'Payments IT Org 2',
        slug: `pay-it-2-${Date.now()}`,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    const custRepo = dbConfig.getRepository(Customer);
    await custRepo.save(
      custRepo.create({
        customerId: cust1Id,
        organizationId: org1Id,
        code: 'CUS-PAY-IT1',
        name: 'Payments IT Customer',
        phone: '9876543210',
        status: 'Active',
        isGuest: false,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      })
    );

    const invRepo = dbConfig.getRepository(Invoice);
    const dueRepo = dbConfig.getRepository(DuePayment);

    const seedInvoices = [
      { id: inv1Id, num: 'INV-PAY-001', total: 1000.5, date: now - 300 },
      { id: inv2Id, num: 'INV-PAY-002', total: 2000.25, date: now - 200 },
      { id: inv3Id, num: 'INV-PAY-003', total: 1500.0, date: now - 100 },
    ];

    for (const s of seedInvoices) {
      await invRepo.save(
        invRepo.create({
          invoiceId: s.id,
          organizationId: org1Id,
          invoiceNumber: s.num,
          customerId: cust1Id,
          customerName: 'Payments IT Customer',
          invoiceCategory: 'Product Sale',
          sourceType: 'sales_order',
          invoiceDate: s.date,
          dueDate: now + 86400 * 7,
          subtotal: s.total,
          grandTotal: s.total,
          amountPaid: 0,
          balanceDue: s.total,
          status: 'Pending',
          isDeleted: false,
          createdDate: s.date,
          updatedDate: s.date,
        })
      );

      await dueRepo.save(
        dueRepo.create({
          organizationId: org1Id,
          invoiceId: s.id,
          customerId: cust1Id,
          customerName: 'Payments IT Customer',
          invoiceCategory: 'Product Sale',
          originalAmount: s.total,
          paidAmount: 0,
          outstandingAmount: s.total,
          dueDate: now + 86400 * 7,
          status: 'Pending',
          isDeleted: false,
          createdDate: s.date,
          updatedDate: s.date,
        })
      );
    }
  });

  after(async () => {
    if (isDbConnected) {
      await cleanup();
      await dbConfig.destroy();
    }
  });

  it('should reject duplicate invoice allocations and roll back cleanly', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    await assert.rejects(
      () =>
        PaymentsService.collectPayment(
          org1Id,
          {
            customerId: cust1Id,
            paymentMode: 'Cash',
            totalAmount: 500,
            allowUnallocatedAdvance: false,
            allocations: [
              { invoiceId: inv1Id, amount: 250 },
              { invoiceId: inv1Id, amount: 250 },
            ],
          },
          null
        ),
      /Duplicate invoice allocation/
    );
  });

  it('should reject unallocated overpayment by default (allowUnallocatedAdvance = false)', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    await assert.rejects(
      () =>
        PaymentsService.collectPayment(
          org1Id,
          {
            customerId: cust1Id,
            paymentMode: 'UPI',
            totalAmount: 1000,
            allowUnallocatedAdvance: false,
            allocations: [{ invoiceId: inv1Id, amount: 500 }],
          },
          null
        ),
      /must match collected amount/
    );
  });

  it('should roll back entire multi-invoice transaction on mid-loop failure (balance overflow)', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    await assert.rejects(
      () =>
        PaymentsService.collectPayment(
          org1Id,
          {
            customerId: cust1Id,
            paymentMode: 'Cash',
            totalAmount: 3500,
            allowUnallocatedAdvance: false,
            allocations: [
              { invoiceId: inv1Id, amount: 500 },
              { invoiceId: inv2Id, amount: 3000 }, // exceeds 2000.25 balance
            ],
          },
          null
        ),
      /exceeds outstanding balance/
    );

    const inv1 = await dbConfig.getRepository(Invoice).findOne({ where: { invoiceId: inv1Id } });
    assert.equal(inv1?.amountPaid, 0, 'First invoice must remain untouched after mid-loop failure');
    assert.equal(inv1?.balanceDue, 1000.5);
    assert.equal(inv1?.status, 'Pending');

    const txCount = await dbConfig.getRepository(PaymentTransaction).count({ where: { organizationId: org1Id } });
    assert.equal(txCount, 0, 'No orphaned payment transaction should be committed');
  });

  it('should enforce strict cross-organization isolation', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    await assert.rejects(
      () =>
        PaymentsService.collectPayment(
          org2Id, // different organization!
          {
            customerId: cust1Id,
            paymentMode: 'Cash',
            totalAmount: 500,
            allowUnallocatedAdvance: false,
            allocations: [{ invoiceId: inv1Id, amount: 500 }],
          },
          null
        ),
      /not found in organization/
    );
  });

  it('should generate monotonic collision-free receipt numbers under concurrent transactions', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    const [res1, res2] = await Promise.all([
      PaymentsService.collectPayment(
        org1Id,
        {
          customerId: cust1Id,
          paymentMode: 'Cash',
          totalAmount: 1000.5,
          allowUnallocatedAdvance: false,
          allocations: [{ invoiceId: inv1Id, amount: 1000.5 }],
        },
        null
      ),
      PaymentsService.collectPayment(
        org1Id,
        {
          customerId: cust1Id,
          paymentMode: 'UPI',
          totalAmount: 1000.25,
          allowUnallocatedAdvance: false,
          allocations: [{ invoiceId: inv2Id, amount: 1000.25 }],
        },
        null
      ),
    ]);

    const receipts = [res1.receiptNumber, res2.receiptNumber].sort();
    assert.deepEqual(receipts, ['REC-10001', 'REC-10002']);

    const inv1 = await dbConfig.getRepository(Invoice).findOne({ where: { invoiceId: inv1Id } });
    assert.equal(inv1?.status, 'Paid');
    assert.equal(inv1?.balanceDue, 0);

    const inv2 = await dbConfig.getRepository(Invoice).findOne({ where: { invoiceId: inv2Id } });
    assert.equal(inv2?.status, 'Partially Paid');
    assert.equal(inv2?.balanceDue, 1000);
  });

  it('should support explicit advance payments and reflect exact paise balances in ledger', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    const res = await PaymentsService.collectPayment(
      org1Id,
      {
        customerId: cust1Id,
        paymentMode: 'Bank Transfer',
        totalAmount: 1200,
        allowUnallocatedAdvance: true,
        allocations: [{ invoiceId: inv3Id, amount: 500 }],
      },
      null
    );

    assert.equal(res.receiptNumber, 'REC-10003');
    assert.equal(res.paymentTransaction.allocatedAmount, 500);
    assert.equal(res.paymentTransaction.unallocatedAmount, 700);

    const ledger = await PaymentsService.getCustomerLedger(cust1Id, org1Id);
    assert.equal(ledger.summary.totalInvoiced, 4500.75);
    assert.equal(ledger.summary.totalPaid, 3200.75); // 1000.50 + 1000.25 + 1200.00
    assert.equal(ledger.summary.totalAllocated, 2500.75);
    assert.equal(ledger.summary.totalUnallocatedAdvance, 700);
    assert.equal(ledger.summary.currentOutstanding, 1300);
  });

  it('should atomically reverse a payment receipt, revert invoice & due balances, and exclude reversed entries', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    const revRes = await PaymentsService.reversePayment(org1Id, 'REC-10003', 'Cheque bounced', null);
    assert.equal(revRes.paymentTransaction.status, 'Reversed');
    assert.equal(revRes.paymentTransaction.reversalReason, 'Cheque bounced');

    const inv3 = await dbConfig.getRepository(Invoice).findOne({ where: { invoiceId: inv3Id } });
    assert.equal(inv3?.amountPaid, 0);
    assert.equal(inv3?.balanceDue, 1500);
    assert.equal(inv3?.status, 'Pending');

    const dp3 = await dbConfig.getRepository(DuePayment).findOne({ where: { invoiceId: inv3Id } });
    assert.equal(dp3?.paidAmount, 0);
    assert.equal(dp3?.outstandingAmount, 1500);
    assert.equal(dp3?.status, 'Pending');

    const invPayRows = await dbConfig.getRepository(InvoicePayment).find({
      where: { paymentTransactionId: revRes.paymentTransaction.paymentTransactionId },
    });
    assert.equal(invPayRows.length, 1);
    assert.equal(invPayRows[0].isReversed, true);

    // Prevent double reversal
    await assert.rejects(
      () => PaymentsService.reversePayment(org1Id, 'REC-10003', 'Duplicate reversal attempt', null),
      /Cannot reverse payment/
    );

    // Ledger must exclude reversed REC-10003 credit
    const ledger = await PaymentsService.getCustomerLedger(cust1Id, org1Id);
    assert.equal(ledger.summary.totalPaid, 2000.75); // 1000.50 + 1000.25 only
    assert.equal(ledger.summary.currentOutstanding, 2500); // 4500.75 - 2000.75
  });

  it('should atomically initialize receipt sequence when two different customers pay concurrently in a fresh org', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    const now = unixSeconds();
    const orgRepo = dbConfig.getRepository(Organization);
    await orgRepo.save(
      orgRepo.create({
        organizationId: org3Id,
        name: 'Payments Cold-Start IT Org 3',
        slug: `pay-it-3-${Date.now()}`,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      })
    );

    const custRepo = dbConfig.getRepository(Customer);
    await custRepo.save([
      custRepo.create({
        customerId: custAId,
        organizationId: org3Id,
        code: 'CUS-COLD-A',
        name: 'Cold Start Customer A',
        phone: '9000000001',
        status: 'Active',
        isGuest: false,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
      custRepo.create({
        customerId: custBId,
        organizationId: org3Id,
        code: 'CUS-COLD-B',
        name: 'Cold Start Customer B',
        phone: '9000000002',
        status: 'Active',
        isGuest: false,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    const invRepo = dbConfig.getRepository(Invoice);
    await invRepo.save([
      invRepo.create({
        invoiceId: invAId,
        organizationId: org3Id,
        invoiceNumber: 'INV-COLD-A',
        customerId: custAId,
        customerName: 'Cold Start Customer A',
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        invoiceDate: now,
        subtotal: 500,
        grandTotal: 500,
        amountPaid: 0,
        balanceDue: 500,
        status: 'Pending',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
      invRepo.create({
        invoiceId: invBId,
        organizationId: org3Id,
        invoiceNumber: 'INV-COLD-B',
        customerId: custBId,
        customerName: 'Cold Start Customer B',
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        invoiceDate: now,
        subtotal: 750,
        grandTotal: 750,
        amountPaid: 0,
        balanceDue: 750,
        status: 'Pending',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    // First-ever concurrent collections for two different customers in org3Id (no sequence row exists yet)
    const [resA, resB] = await Promise.all([
      PaymentsService.collectPayment(
        org3Id,
        {
          customerId: custAId,
          paymentMode: 'Cash',
          totalAmount: 500,
          allowUnallocatedAdvance: false,
          allocations: [{ invoiceId: invAId, amount: 500 }],
        },
        null
      ),
      PaymentsService.collectPayment(
        org3Id,
        {
          customerId: custBId,
          paymentMode: 'UPI',
          totalAmount: 750,
          allowUnallocatedAdvance: false,
          allocations: [{ invoiceId: invBId, amount: 750 }],
        },
        null
      ),
    ]);

    const receipts = [resA.receiptNumber, resB.receiptNumber].sort();
    assert.deepEqual(receipts, ['REC-10001', 'REC-10002']);
  });

  it('should track walk-in spare-part due invoices (customerId = null) without creating customers rows and support multi-invoice collection & ledger', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    const now = unixSeconds();
    const invRepo = dbConfig.getRepository(Invoice);
    const dueRepo = dbConfig.getRepository(DuePayment);
    const walkInInv1Id = randomUUID();
    const walkInInv2Id = randomUUID();

    await invRepo.save([
      invRepo.create({
        invoiceId: walkInInv1Id,
        organizationId: org3Id,
        invoiceNumber: 'INV-WALKIN-1',
        customerId: null,
        customerName: 'Walk-in Ramesh',
        customerPhone: '9888877771',
        customerAddress: 'Indiranagar Walk-in',
        invoiceCategory: 'Spare Part Sale',
        sourceType: 'sales_order',
        invoiceDate: now - 200,
        dueDate: now + 86400,
        subtotal: 600,
        grandTotal: 600,
        amountPaid: 0,
        balanceDue: 600,
        status: 'Pending',
        isDeleted: false,
        createdDate: now - 200,
        updatedDate: now - 200,
      }),
      invRepo.create({
        invoiceId: walkInInv2Id,
        organizationId: org3Id,
        invoiceNumber: 'INV-WALKIN-2',
        customerId: null,
        customerName: 'Walk-in Ramesh',
        customerPhone: '+91 9888877771',
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        invoiceDate: now - 100,
        dueDate: now + 172800,
        subtotal: 400,
        grandTotal: 400,
        amountPaid: 0,
        balanceDue: 400,
        status: 'Pending',
        isDeleted: false,
        createdDate: now - 100,
        updatedDate: now - 100,
      }),
    ]);

    await dueRepo.save([
      dueRepo.create({
        organizationId: org3Id,
        invoiceId: walkInInv1Id,
        customerId: null,
        customerName: 'Walk-in Ramesh',
        customerPhone: '9888877771',
        invoiceCategory: 'Spare Part Sale',
        originalAmount: 600,
        paidAmount: 0,
        outstandingAmount: 600,
        dueDate: now + 86400,
        status: 'Pending',
        notes: 'Will clear spare balance on Friday',
        isDeleted: false,
        createdDate: now - 200,
        updatedDate: now - 200,
      }),
      dueRepo.create({
        organizationId: org3Id,
        invoiceId: walkInInv2Id,
        customerId: null,
        customerName: 'Walk-in Ramesh',
        customerPhone: '+91 9888877771',
        invoiceCategory: 'Product Sale',
        originalAmount: 400,
        paidAmount: 0,
        outstandingAmount: 400,
        dueDate: now + 172800,
        status: 'Pending',
        isDeleted: false,
        createdDate: now - 100,
        updatedDate: now - 100,
      }),
    ]);

    const customersBefore = await dbConfig.getRepository(Customer).count({ where: { organizationId: org3Id } });
    assert.equal(customersBefore, 2); // Only custA & custB, zero walk-in customers inserted

    const dueList = await PaymentsService.getDueCustomersSummary(org3Id);
    const walkInEntry = dueList.find((d) => d.customerType === 'walkin');
    assert.ok(walkInEntry, 'Walk-in buyer must appear in Due Customers Summary');
    assert.equal(walkInEntry.customerId, null);
    assert.equal(walkInEntry.activeDueInvoicesCount, 2);
    assert.equal(walkInEntry.totalDueAmount, 1000);
    // Newest invoice must appear first in invoice breakdown
    assert.equal(walkInEntry.invoices[0]?.invoiceNumber, 'INV-WALKIN-2');
    assert.equal(walkInEntry.invoices[1]?.invoiceNumber, 'INV-WALKIN-1');
    assert.equal(walkInEntry.invoices[1]?.dueNote, 'Will clear spare balance on Friday');
    assert.equal(walkInEntry.invoices[0]?.dueNote, null);
    // Top-level summary accounts must be sorted newest createdDate first
    for (let i = 1; i < dueList.length; i += 1) {
      assert.ok(
        dueList[i - 1].latestCreatedDate >= dueList[i].latestCreatedDate,
        'Due accounts must be ordered newest createdDate first'
      );
    }

    // Clear 800 across both walk-in invoices (600 full + 200 partial)
    const payRes = await PaymentsService.collectPayment(
      org3Id,
      {
        customerId: walkInEntry.customerKey,
        paymentMode: 'UPI',
        totalAmount: 800,
        allowUnallocatedAdvance: false,
        allocations: [
          { invoiceId: walkInInv1Id, amount: 600 },
          { invoiceId: walkInInv2Id, amount: 200 },
        ],
        nextPromisedDate: now + 604800,
      },
      null
    );
    assert.equal(payRes.receiptNumber, 'REC-10003');
    assert.equal(payRes.paymentTransaction.customerId, null);

    const receipt = await PaymentsService.getReceipt(org3Id, 'REC-10003');
    assert.equal(receipt?.customer?.code, 'WALK-IN');
    assert.equal(receipt?.allocations.length, 2);

    const walkInLedger = await PaymentsService.getCustomerLedger(walkInEntry.customerKey, org3Id);
    assert.equal(walkInLedger.summary.totalInvoiced, 1000);
    assert.equal(walkInLedger.summary.totalPaid, 800);
    assert.equal(walkInLedger.summary.currentOutstanding, 200);

    const dueListAfter = await PaymentsService.getDueCustomersSummary(org3Id);
    const walkInAfter = dueListAfter.find((d) => d.customerKey === walkInEntry.customerKey);
    assert.equal(walkInAfter?.activeDueInvoicesCount, 1);
    assert.equal(walkInAfter?.clearedDueInvoicesCount, 1);
    assert.equal(walkInAfter?.totalDueAmount, 200);
  });

  it('should set invoice_payments.customer_id and payment_transactions.customer_id to NULL on customer deletion (ON DELETE SET NULL)', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    const now = unixSeconds();
    const testCustId = randomUUID();
    const testInvId = randomUUID();

    const custRepo = dbConfig.getRepository(Customer);
    await custRepo.save(
      custRepo.create({
        customerId: testCustId,
        organizationId: org1Id,
        code: `CUS-DEL-${Date.now()}`,
        name: 'Deletion Test Customer',
        phone: '9811122233',
        status: 'Active',
        isGuest: false,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      })
    );

    const invRepo = dbConfig.getRepository(Invoice);
    await invRepo.save(
      invRepo.create({
        invoiceId: testInvId,
        organizationId: org1Id,
        invoiceNumber: `INV-DEL-${Date.now()}`,
        customerId: testCustId,
        customerName: 'Deletion Test Customer',
        customerPhone: '9811122233',
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        invoiceDate: now,
        dueDate: now + 86400,
        subtotal: 500,
        grandTotal: 500,
        amountPaid: 0,
        balanceDue: 500,
        status: 'Pending',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      })
    );

    const collectRes = await PaymentsService.collectPayment(
      org1Id,
      {
        customerId: testCustId,
        paymentMode: 'Cash',
        totalAmount: 500,
        allowUnallocatedAdvance: false,
        allocations: [{ invoiceId: testInvId, amount: 500 }],
      },
      null
    );

    assert.ok(collectRes.receiptNumber);
    const txId = collectRes.paymentTransaction.paymentTransactionId;

    // Verify initial linkage
    const txBefore = await dbConfig.getRepository(PaymentTransaction).findOne({ where: { paymentTransactionId: txId } });
    assert.equal(txBefore?.customerId, testCustId);

    const ipBefore = await dbConfig.getRepository(InvoicePayment).findOne({ where: { paymentTransactionId: txId } });
    assert.equal(ipBefore?.customerId, testCustId);

    // Delete customer directly from PostgreSQL
    await dbConfig.query(`DELETE FROM customers WHERE customer_id = $1`, [testCustId]);

    // Verify customer is deleted
    const custAfter = await dbConfig.getRepository(Customer).findOne({ where: { customerId: testCustId } });
    assert.equal(custAfter, null);

    // Verify ON DELETE SET NULL on payment_transactions
    const txAfter = await dbConfig.getRepository(PaymentTransaction).findOne({ where: { paymentTransactionId: txId } });
    assert.ok(txAfter, 'PaymentTransaction must NOT be deleted');
    assert.equal(txAfter.customerId, null, 'PaymentTransaction.customerId must be set to NULL');

    // Verify ON DELETE SET NULL on invoice_payments
    const ipAfter = await dbConfig.getRepository(InvoicePayment).findOne({ where: { paymentTransactionId: txId } });
    assert.ok(ipAfter, 'InvoicePayment must NOT be deleted');
    assert.equal(ipAfter.customerId, null, 'InvoicePayment.customerId must be set to NULL');
  });

  it('should reject payment collection with missing or ambiguous walk-in buyer metadata upfront', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    // 1. Missing customerId
    await assert.rejects(
      PaymentsService.collectPayment(
        org1Id,
        {
          customerId: '' as unknown as string,
          paymentMode: 'Cash',
          totalAmount: 100,
          allowUnallocatedAdvance: false,
          allocations: [{ invoiceId: inv1Id, amount: 100 }],
        },
        null
      ),
      /Customer ID or explicit walk-in buyer key is required for payment collection/
    );

    // 2. Ambiguous name-based fallback walk-in key
    await assert.rejects(
      PaymentsService.collectPayment(
        org1Id,
        {
          customerId: 'walkin:n:walk-in customer',
          paymentMode: 'Cash',
          totalAmount: 100,
          allowUnallocatedAdvance: false,
          allocations: [{ invoiceId: inv1Id, amount: 100 }],
        },
        null
      ),
      /Missing or ambiguous walk-in buyer metadata/
    );
  });

  it('should reject mixed allocations containing both walk-in and registered customer invoices', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    const now = unixSeconds();
    const invRepo = dbConfig.getRepository(Invoice);
    const regInvId = randomUUID();
    const walkInInvId = randomUUID();

    await invRepo.save([
      invRepo.create({
        invoiceId: regInvId,
        organizationId: org1Id,
        invoiceNumber: `INV-REG-${Date.now()}`,
        customerId: cust1Id,
        customerName: 'Payments IT Customer',
        customerPhone: '9876543210',
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        invoiceDate: now,
        dueDate: now + 86400,
        subtotal: 300,
        grandTotal: 300,
        amountPaid: 0,
        balanceDue: 300,
        status: 'Pending',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
      invRepo.create({
        invoiceId: walkInInvId,
        organizationId: org1Id,
        invoiceNumber: `INV-WALK-${Date.now()}`,
        customerId: null,
        customerName: 'Distinct Walkin Buyer',
        customerPhone: '9888812345',
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        invoiceDate: now,
        dueDate: now + 86400,
        subtotal: 200,
        grandTotal: 200,
        amountPaid: 0,
        balanceDue: 200,
        status: 'Pending',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    await assert.rejects(
      PaymentsService.collectPayment(
        org1Id,
        {
          customerId: cust1Id,
          paymentMode: 'Cash',
          totalAmount: 500,
          allowUnallocatedAdvance: false,
          allocations: [
            { invoiceId: regInvId, amount: 300 },
            { invoiceId: walkInInvId, amount: 200 },
          ],
        },
        null
      ),
      /Cannot mix walk-in \(unregistered\) invoices and registered customer invoices in a single payment transaction/
    );
  });

  it('should isolate walk-in buyers sharing the same phone number but different names', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    const now = unixSeconds();
    const invRepo = dbConfig.getRepository(Invoice);
    const dueRepo = dbConfig.getRepository(DuePayment);
    const sharedPhone = '9876012345';
    const invAlphaId = randomUUID();
    const invBetaId = randomUUID();

    await invRepo.save([
      invRepo.create({
        invoiceId: invAlphaId,
        organizationId: org2Id,
        invoiceNumber: `INV-ALPHA-${Date.now()}`,
        customerId: null,
        customerName: 'Anil Kumar',
        customerPhone: sharedPhone,
        invoiceCategory: 'Spare Part Sale',
        sourceType: 'sales_order',
        invoiceDate: now,
        dueDate: now + 86400,
        subtotal: 450,
        grandTotal: 450,
        amountPaid: 0,
        balanceDue: 450,
        status: 'Pending',
        isDeleted: false,
        createdDate: now - 50,
        updatedDate: now - 50,
      }),
      invRepo.create({
        invoiceId: invBetaId,
        organizationId: org2Id,
        invoiceNumber: `INV-BETA-${Date.now()}`,
        customerId: null,
        customerName: 'Sunil Verma',
        customerPhone: sharedPhone,
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        invoiceDate: now,
        dueDate: now + 86400,
        subtotal: 550,
        grandTotal: 550,
        amountPaid: 0,
        balanceDue: 550,
        status: 'Pending',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    await dueRepo.save([
      dueRepo.create({
        organizationId: org2Id,
        invoiceId: invAlphaId,
        customerId: null,
        customerName: 'Anil Kumar',
        customerPhone: sharedPhone,
        invoiceCategory: 'Spare Part Sale',
        originalAmount: 450,
        paidAmount: 0,
        outstandingAmount: 450,
        dueDate: now + 86400,
        status: 'Pending',
        isDeleted: false,
        createdDate: now - 50,
        updatedDate: now - 50,
      }),
      dueRepo.create({
        organizationId: org2Id,
        invoiceId: invBetaId,
        customerId: null,
        customerName: 'Sunil Verma',
        customerPhone: sharedPhone,
        invoiceCategory: 'Product Sale',
        originalAmount: 550,
        paidAmount: 0,
        outstandingAmount: 550,
        dueDate: now + 86400,
        status: 'Pending',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    const summary = await PaymentsService.getDueCustomersSummary(org2Id);
    const alphaBucket = summary.find((d) => d.customerName === 'Anil Kumar');
    const betaBucket = summary.find((d) => d.customerName === 'Sunil Verma');

    assert.ok(alphaBucket, 'Anil Kumar must exist as a separate walk-in account');
    assert.ok(betaBucket, 'Sunil Verma must exist as a separate walk-in account');
    assert.notEqual(alphaBucket.customerKey, betaBucket.customerKey, 'Walk-in keys must NOT collide despite sharing phone');
    assert.equal(alphaBucket.totalDueAmount, 450);
    assert.equal(betaBucket.totalDueAmount, 550);
  });

  it('should accurately calculate ledger debits, credits, and running balance without double-counting initial payments', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    const now = unixSeconds();
    const custRepo = dbConfig.getRepository(Customer);
    const invRepo = dbConfig.getRepository(Invoice);
    const invPaymentRepo = dbConfig.getRepository(InvoicePayment);
    const dueRepo = dbConfig.getRepository(DuePayment);

    const testCustId = randomUUID();
    const testInvId = randomUUID();

    await custRepo.save(
      custRepo.create({
        customerId: testCustId,
        organizationId: org1Id,
        code: `CUS-LEDGER-${Date.now()}`,
        name: 'Ledger Audit Customer',
        phone: '9800011122',
        status: 'Active',
        isGuest: false,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      })
    );

    // Grand total: 1000, initial payment: 400, balanceDue: 600
    await invRepo.save(
      invRepo.create({
        invoiceId: testInvId,
        organizationId: org1Id,
        invoiceNumber: `INV-LEDGER-${Date.now()}`,
        customerId: testCustId,
        customerName: 'Ledger Audit Customer',
        customerPhone: '9800011122',
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        invoiceDate: now,
        dueDate: now + 86400,
        subtotal: 1000,
        grandTotal: 1000,
        amountPaid: 400,
        balanceDue: 600,
        status: 'Partially Paid',
        isDeleted: false,
        createdDate: now - 3600,
        updatedDate: now - 3600,
      })
    );

    // Initial invoice payment (created before receipt collections)
    await invPaymentRepo.save(
      invPaymentRepo.create({
        organizationId: org1Id,
        invoiceId: testInvId,
        customerId: testCustId,
        paymentMode: 'Cash',
        amount: 400,
        paymentDate: now - 3600,
        paymentTransactionId: null,
        receiptNumber: null,
        isReversed: false,
        notes: 'Initial invoice settlement',
        createdDate: now - 3600,
        updatedDate: now - 3600,
      })
    );

    await dueRepo.save(
      dueRepo.create({
        organizationId: org1Id,
        invoiceId: testInvId,
        customerId: testCustId,
        customerName: 'Ledger Audit Customer',
        customerPhone: '9800011122',
        invoiceCategory: 'Product Sale',
        originalAmount: 1000,
        paidAmount: 400,
        outstandingAmount: 600,
        dueDate: now + 86400,
        status: 'Partially Paid',
        isDeleted: false,
        createdDate: now - 3600,
        updatedDate: now - 3600,
      })
    );

    // Settle remaining 600 via payment transaction
    const payRes = await PaymentsService.collectPayment(
      org1Id,
      {
        customerId: testCustId,
        paymentMode: 'UPI',
        totalAmount: 600,
        allowUnallocatedAdvance: false,
        allocations: [{ invoiceId: testInvId, amount: 600 }],
      },
      null
    );

    assert.ok(payRes.receiptNumber);

    const ledger = await PaymentsService.getCustomerLedger(testCustId, org1Id);
    assert.equal(ledger.summary.totalInvoiced, 1000, 'Total invoiced must be exactly ₹1000');
    assert.equal(ledger.summary.totalPaid, 1000, 'Total paid must be exactly ₹1000 (400 initial + 600 collected)');
    assert.equal(ledger.summary.currentOutstanding, 0, 'Current outstanding must be exactly ₹0');

    // Exactly 3 entries: 1 INVOICE debit (1000), 1 INITIAL-PAY credit (400), 1 REC credit (600)
    assert.equal(ledger.entries.length, 3);
    const invoiceEntry = ledger.entries.find((e) => e.type === 'INVOICE');
    const initPayEntry = ledger.entries.find((e) => e.referenceNumber.endsWith('-INIT'));
    const recEntry = ledger.entries.find((e) => e.referenceNumber === payRes.receiptNumber);

    assert.ok(invoiceEntry && invoiceEntry.debit === 1000);
    assert.ok(initPayEntry && initPayEntry.credit === 400);
    assert.ok(recEntry && recEntry.credit === 600);
  });

  it('should exclude 100% upfront paid invoices from due summary while retaining settled due invoices', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    const now = unixSeconds();
    const custRepo = dbConfig.getRepository(Customer);
    const invRepo = dbConfig.getRepository(Invoice);
    const invPaymentRepo = dbConfig.getRepository(InvoicePayment);
    const dueRepo = dbConfig.getRepository(DuePayment);

    const paidUpfrontCustId = randomUUID();
    const settledCustId = randomUUID();
    const paidUpfrontInvId = randomUUID();
    const settledInvId = randomUUID();

    // 1. Upfront paid-in-full Customer & Invoice (balanceDue = 0, no due_payments row)
    await custRepo.save(
      custRepo.create({
        customerId: paidUpfrontCustId,
        organizationId: org1Id,
        code: `CUS-UPFRONT-${Date.now()}`,
        name: 'Upfront Cash Customer',
        phone: '9855566677',
        status: 'Active',
        isGuest: false,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      })
    );

    await invRepo.save(
      invRepo.create({
        invoiceId: paidUpfrontInvId,
        organizationId: org1Id,
        invoiceNumber: `INV-UPFRONT-${Date.now()}`,
        customerId: paidUpfrontCustId,
        customerName: 'Upfront Cash Customer',
        customerPhone: '9855566677',
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        invoiceDate: now,
        dueDate: null,
        subtotal: 500,
        grandTotal: 500,
        amountPaid: 500,
        balanceDue: 0,
        status: 'Paid',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      })
    );

    await invPaymentRepo.save(
      invPaymentRepo.create({
        organizationId: org1Id,
        invoiceId: paidUpfrontInvId,
        customerId: paidUpfrontCustId,
        paymentMode: 'Cash',
        amount: 500,
        paymentDate: now,
        paymentTransactionId: null,
        receiptNumber: null,
        isReversed: false,
        notes: 'Over the counter cash payment',
        createdDate: now,
        updatedDate: now,
      })
    );

    // 2. Settled due account Customer & Invoice (had due_payments row, settled to 0 via collectPayment)
    await custRepo.save(
      custRepo.create({
        customerId: settledCustId,
        organizationId: org1Id,
        code: `CUS-SETTLED-${Date.now()}`,
        name: 'Settled Due Customer',
        phone: '9877788899',
        status: 'Active',
        isGuest: false,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      })
    );

    await invRepo.save(
      invRepo.create({
        invoiceId: settledInvId,
        organizationId: org1Id,
        invoiceNumber: `INV-SETTLED-${Date.now()}`,
        customerId: settledCustId,
        customerName: 'Settled Due Customer',
        customerPhone: '9877788899',
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        invoiceDate: now,
        dueDate: now + 86400,
        subtotal: 700,
        grandTotal: 700,
        amountPaid: 0,
        balanceDue: 700,
        status: 'Pending',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      })
    );

    await dueRepo.save(
      dueRepo.create({
        organizationId: org1Id,
        invoiceId: settledInvId,
        customerId: settledCustId,
        customerName: 'Settled Due Customer',
        customerPhone: '9877788899',
        invoiceCategory: 'Product Sale',
        originalAmount: 700,
        paidAmount: 0,
        outstandingAmount: 700,
        dueDate: now + 86400,
        status: 'Pending',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      })
    );

    // Settle invoice 2
    await PaymentsService.collectPayment(
      org1Id,
      {
        customerId: settledCustId,
        paymentMode: 'Cash',
        totalAmount: 700,
        allowUnallocatedAdvance: false,
        allocations: [{ invoiceId: settledInvId, amount: 700 }],
      },
      null
    );

    const summary = await PaymentsService.getDueCustomersSummary(org1Id);

    // Assert Upfront Customer is NOT present in due accounts summary
    const upfrontEntry = summary.find((d) => d.customerId === paidUpfrontCustId);
    assert.equal(upfrontEntry, undefined, '100% upfront counter sale invoice must be excluded from Due Payments');

    // Assert Settled Customer IS present in due accounts summary under clearedDueInvoices
    const settledEntry = summary.find((d) => d.customerId === settledCustId);
    assert.ok(settledEntry, 'Settled due invoice must remain visible in Due Payments');
    assert.equal(settledEntry.activeDueInvoicesCount, 0);
    assert.equal(settledEntry.clearedDueInvoicesCount, 1);
    assert.equal(settledEntry.totalDueAmount, 0);
  });

  it('should aggregate all organization modules cleanly over HTTP /overview, /transactions, /ledger, /ledger/export, and /dues with tenant isolation', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    const now = unixSeconds();
    const pastDue = now - 86400 * 3;
    const orgRepo = dbConfig.getRepository(Organization);
    await orgRepo.save([
      orgRepo.create({
        organizationId: orgLedgerId,
        name: 'Unified Ledger Org',
        slug: `pay-ledger-${Date.now()}`,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
      orgRepo.create({
        organizationId: orgLedgerOtherId,
        name: 'Foreign Tenant Org',
        slug: `pay-foreign-${Date.now()}`,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    ]);

    const custId = randomUUID();
    await dbConfig.getRepository(Customer).save(
      dbConfig.getRepository(Customer).create({
        customerId: custId,
        organizationId: orgLedgerId,
        code: `CUS-UL-${Date.now()}`,
        name: 'Anil Unified Customer',
        phone: '9888811111',
        status: 'Active',
        isGuest: false,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
    );

    const pmCash = await dbConfig.getRepository(PaymentMode).save(
      dbConfig.getRepository(PaymentMode).create({
        organizationId: orgLedgerId,
        code: 'CASH-UL',
        name: 'Cash',
        paymentType: 'Cash',
        currency: 'INR',
        isActive: true,
        displayOrder: 1,
        isDefault: true,
        createdDate: now,
        updatedDate: now,
      }),
    );
    const pmUpi = await dbConfig.getRepository(PaymentMode).save(
      dbConfig.getRepository(PaymentMode).create({
        organizationId: orgLedgerId,
        code: 'UPI-UL',
        name: 'GPay UPI',
        paymentType: 'UPI',
        currency: 'INR',
        isActive: true,
        displayOrder: 2,
        isDefault: false,
        createdDate: now,
        updatedDate: now,
      }),
    );

    // 1. Sales dual-write (SalesOrder + SalesOrderPayment AND unified Invoice + InvoicePayment = +1200 once)
    const so = await dbConfig.getRepository(SalesOrder).save(
      dbConfig.getRepository(SalesOrder).create({
        organizationId: orgLedgerId,
        code: 'INV-UL-SO-1',
        customerId: custId,
        customerName: 'Anil Unified Customer',
        customerPhone: '9888811111',
        orderDate: now - 500,
        grossAmount: 1200,
        taxableAmount: 1200,
        grandTotal: 1200,
        amountPaid: 1200,
        balanceDue: 0,
        status: 'Completed',
        completedDate: now - 500,
        isDeleted: false,
        createdDate: now - 500,
        updatedDate: now - 500,
      }),
    );
    await dbConfig.getRepository(SalesOrderPayment).save(
      dbConfig.getRepository(SalesOrderPayment).create({
        organizationId: orgLedgerId,
        salesOrderId: so.salesOrderId,
        paymentModeId: pmCash.paymentModeId,
        amount: 1200,
        paymentDate: now - 500,
        createdDate: now - 500,
        updatedDate: now - 500,
      }),
    );
    const invSo = await dbConfig.getRepository(Invoice).save(
      dbConfig.getRepository(Invoice).create({
        organizationId: orgLedgerId,
        invoiceNumber: 'INV-UL-SO-1',
        customerId: custId,
        customerName: 'Anil Unified Customer',
        customerPhone: '9888811111',
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        sourceId: so.salesOrderId,
        invoiceDate: now - 500,
        dueDate: now - 500,
        subtotal: 1200,
        grandTotal: 1200,
        amountPaid: 1200,
        balanceDue: 0,
        status: 'Paid',
        isDeleted: false,
        createdDate: now - 500,
        updatedDate: now - 500,
      }),
    );
    await dbConfig.getRepository(InvoicePayment).save(
      dbConfig.getRepository(InvoicePayment).create({
        organizationId: orgLedgerId,
        invoiceId: invSo.invoiceId,
        customerId: custId,
        paymentMode: 'Cash',
        amount: 1200,
        paymentDate: now - 500,
        isReversed: false,
        notes: 'Counter sale cash',
        createdDate: now - 500,
        updatedDate: now - 500,
      }),
    );

    // 2. Customer Product Adding with overdue balance (total 2500, upfront +500 UPI, balance 2000)
    const invProd = await dbConfig.getRepository(Invoice).save(
      dbConfig.getRepository(Invoice).create({
        organizationId: orgLedgerId,
        invoiceNumber: 'INV-UL-PROD-2',
        customerId: custId,
        customerName: 'Anil Unified Customer',
        customerPhone: '9888811111',
        invoiceCategory: 'Product Sale',
        sourceType: 'customer_product',
        invoiceDate: now - 400,
        dueDate: pastDue,
        subtotal: 2500,
        grandTotal: 2500,
        amountPaid: 500,
        balanceDue: 2000,
        status: 'Partial',
        isDeleted: false,
        createdDate: now - 400,
        updatedDate: now - 400,
      }),
    );
    await dbConfig.getRepository(InvoicePayment).save(
      dbConfig.getRepository(InvoicePayment).create({
        organizationId: orgLedgerId,
        invoiceId: invProd.invoiceId,
        customerId: custId,
        paymentMode: 'GPay UPI',
        amount: 500,
        paymentDate: now - 400,
        isReversed: false,
        notes: 'Product install booking advance',
        createdDate: now - 400,
        updatedDate: now - 400,
      }),
    );
    await dbConfig.getRepository(DuePayment).save(
      dbConfig.getRepository(DuePayment).create({
        organizationId: orgLedgerId,
        invoiceId: invProd.invoiceId,
        customerId: custId,
        customerName: 'Anil Unified Customer',
        customerPhone: '9888811111',
        invoiceCategory: 'Product Sale',
        originalAmount: 2500,
        paidAmount: 500,
        outstandingAmount: 2000,
        dueDate: pastDue,
        status: 'Partially Paid',
        isDeleted: false,
        createdDate: now - 400,
        updatedDate: now - 400,
      }),
    );

    // 3. Service Closure (+400 upfront, 500 due) + Emergency Fuel Expense (-120)
    const invSvc = await dbConfig.getRepository(Invoice).save(
      dbConfig.getRepository(Invoice).create({
        organizationId: orgLedgerId,
        invoiceNumber: 'INV-UL-SVC-3',
        customerId: custId,
        customerName: 'Anil Unified Customer',
        customerPhone: '9888811111',
        invoiceCategory: 'Service Booking',
        sourceType: 'service_booking',
        invoiceDate: now - 300,
        dueDate: now + 86400,
        subtotal: 900,
        grandTotal: 900,
        amountPaid: 400,
        balanceDue: 500,
        status: 'Partial',
        isDeleted: false,
        createdDate: now - 300,
        updatedDate: now - 300,
      }),
    );
    await dbConfig.getRepository(InvoicePayment).save(
      dbConfig.getRepository(InvoicePayment).create({
        organizationId: orgLedgerId,
        invoiceId: invSvc.invoiceId,
        customerId: custId,
        paymentMode: 'Cash',
        amount: 400,
        paymentDate: now - 300,
        isReversed: false,
        notes: 'Service visit upfront collection',
        createdDate: now - 300,
        updatedDate: now - 300,
      }),
    );
    await dbConfig.getRepository(DuePayment).save(
      dbConfig.getRepository(DuePayment).create({
        organizationId: orgLedgerId,
        invoiceId: invSvc.invoiceId,
        customerId: custId,
        customerName: 'Anil Unified Customer',
        customerPhone: '9888811111',
        invoiceCategory: 'Service Booking',
        originalAmount: 900,
        paidAmount: 400,
        outstandingAmount: 500,
        dueDate: now + 86400,
        status: 'Partially Paid',
        isDeleted: false,
        createdDate: now - 300,
        updatedDate: now - 300,
      }),
    );
    await dbConfig.getRepository(Expense).save(
      dbConfig.getRepository(Expense).create({
        organizationId: orgLedgerId,
        expenseNumber: 'EXP-UL-1',
        code: 'EXP-UL-1',
        expenseDate: new Date((now + 330 * 60) * 1000).toISOString().slice(0, 10),
        expenseCategory: 'Travel & Conveyance',
        expenseFor: 'Technician',
        technicianName: 'Ravi Tech',
        paidTo: 'IndianOil',
        paymentMode: 'Cash',
        amount: 120,
        paidBy: 'Admin',
        description: 'Technician fuel shortfall',
        notes: 'Auto-recorded from Service SRV-UL cash handover shortfall',
        createdDate: now - 250,
        updatedDate: now - 250,
      }),
    );

    // 4. AMC Subscription (+1800)
    const invAmc = await dbConfig.getRepository(Invoice).save(
      dbConfig.getRepository(Invoice).create({
        organizationId: orgLedgerId,
        invoiceNumber: 'INV-UL-AMC-4',
        customerId: custId,
        customerName: 'Anil Unified Customer',
        customerPhone: '9888811111',
        invoiceCategory: 'AMC Subscription',
        sourceType: 'amc_contract',
        invoiceDate: now - 200,
        dueDate: now - 200,
        subtotal: 1800,
        grandTotal: 1800,
        amountPaid: 1800,
        balanceDue: 0,
        status: 'Paid',
        isDeleted: false,
        createdDate: now - 200,
        updatedDate: now - 200,
      }),
    );
    await dbConfig.getRepository(InvoicePayment).save(
      dbConfig.getRepository(InvoicePayment).create({
        organizationId: orgLedgerId,
        invoiceId: invAmc.invoiceId,
        customerId: custId,
        paymentMode: 'Bank Transfer',
        amount: 1800,
        paymentDate: now - 200,
        isReversed: false,
        notes: 'AMC Annual Gold activation',
        createdDate: now - 200,
        updatedDate: now - 200,
      }),
    );

    // 5. Purchase Order Payment (-600 paid, 900 supplier balance due)
    const po = await dbConfig.getRepository(PurchaseOrder).save(
      dbConfig.getRepository(PurchaseOrder).create({
        organizationId: orgLedgerId,
        code: 'PO-UL-1',
        supplierId: null,
        supplierName: 'PureFilter Supplies',
        poDate: now - 150,
        grossAmount: 1500,
        taxableAmount: 1500,
        grandTotal: 1500,
        amountPaid: 600,
        balanceDue: 900,
        status: 'Completed',
        completedDate: now - 150,
        isDeleted: false,
        createdDate: now - 150,
        updatedDate: now - 150,
      }),
    );
    await dbConfig.getRepository(PurchaseOrderPayment).save(
      dbConfig.getRepository(PurchaseOrderPayment).create({
        organizationId: orgLedgerId,
        purchaseOrderId: po.purchaseOrderId,
        paymentModeId: pmUpi.paymentModeId,
        amount: 600,
        paymentDate: now - 150,
        referenceNo: 'UTR-PO-UL',
        createdDate: now - 150,
        updatedDate: now - 150,
      }),
    );

    // 6. Unconverted CreditNote Advance (+300), Customer Refund (-100), SalesReturn Refund (-200)
    await dbConfig.getRepository(CreditNote).save(
      dbConfig.getRepository(CreditNote).create({
        organizationId: orgLedgerId,
        code: 'CN-UL-1',
        customerId: custId,
        customerName: 'Anil Unified Customer',
        issueDate: now - 120,
        reason: 'Booking deposit',
        noteType: 'direct',
        status: 'Issued',
        subtotalAmount: 300,
        taxableAmount: 300,
        grandTotal: 300,
        creditAmount: 300,
        remainingCredit: 300,
        paymentMode: 'UPI',
        isDeleted: false,
        createdDate: now - 120,
        updatedDate: now - 120,
      }),
    );
    await dbConfig.getRepository(CustomerRefund).save(
      dbConfig.getRepository(CustomerRefund).create({
        organizationId: orgLedgerId,
        code: 'RFD-UL-1',
        customerId: custId,
        refundSource: 'advance_payment',
        requestedAmount: 100,
        refundAmount: 100,
        paymentMode: 'Cash',
        refundDate: now - 100,
        status: 'Completed',
        isDeleted: false,
        createdDate: now - 100,
        updatedDate: now - 100,
      }),
    );
    await dbConfig.getRepository(SalesReturn).save(
      dbConfig.getRepository(SalesReturn).create({
        organizationId: orgLedgerId,
        code: 'SRTN-UL-1',
        salesOrderId: so.salesOrderId,
        salesOrderCode: so.code,
        customerId: custId,
        customerName: 'Anil Unified Customer',
        returnDate: now - 80,
        resolution: 'Refund',
        paymentModeId: pmCash.paymentModeId,
        totalTaxableAmount: 200,
        totalTaxAmount: 0,
        totalReturnAmount: 200,
        status: 'Completed',
        isDeleted: false,
        createdDate: now - 80,
        updatedDate: now - 80,
      }),
    );

    // 7. Collect Due Payment: clear INV-UL-SVC-3 (+500 -> Due Cleared!) + partial pay INV-UL-PROD-2 (+800 -> 1200 remaining)
    await PaymentsService.collectPayment(
      orgLedgerId,
      {
        customerId: custId,
        paymentMode: 'UPI',
        totalAmount: 1300,
        allowUnallocatedAdvance: false,
        allocations: [
          { invoiceId: invSvc.invoiceId, amount: 500 },
          { invoiceId: invProd.invoiceId, amount: 800 },
        ],
      },
      null,
    );

    // 8. Seed unrelated foreign tenant expense to guarantee strict organization isolation
    await dbConfig.getRepository(Expense).save(
      dbConfig.getRepository(Expense).create({
        organizationId: orgLedgerOtherId,
        expenseNumber: 'EXP-FOREIGN-1',
        code: 'EXP-FOREIGN-1',
        expenseDate: '2026-11-15',
        expenseCategory: 'Rent',
        expenseFor: 'Office',
        paymentMode: 'Bank Transfer',
        amount: 9999,
        paidBy: 'Other',
        createdDate: now,
        updatedDate: now,
      }),
    );

    // Mount Express router over HTTP and verify live endpoints
    const testApp = express();
    testApp.use((_req, res, next) => {
      res.locals.user = { organizationId: orgLedgerId, userId: null };
      next();
    });
    testApp.use('/api/payments', paymentsRouter);

    const server = http.createServer(testApp);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const baseUrl = `http://127.0.0.1:${addr.port}/api/payments`;

      const overviewRes = await fetch(`${baseUrl}/overview?tzOffsetMinutes=330`);
      assert.equal(overviewRes.status, 200);
      const overviewJson = (await overviewRes.json()) as {
        success: boolean;
        data: {
          totalCredit: number;
          totalDebit: number;
          netCashflow: number;
          dueClearedCount: number;
          dueClearedAmount: number;
          pendingCustomerDueAmount: number;
          overdueCustomerDueAmount: number;
          pendingSupplierPayableAmount: number;
          purchasePaidAmount: number;
          expensePaidAmount: number;
        };
      };
      assert.equal(overviewJson.success, true);
      // Credits: 1200 + 500 + 400 + 1800 + 300 + 1300 = 5500; Debits: 120 + 600 + 100 + 200 = 1020
      assert.equal(overviewJson.data.totalCredit, 5500);
      assert.equal(overviewJson.data.totalDebit, 1020);
      assert.equal(overviewJson.data.netCashflow, 4480);
      assert.equal(overviewJson.data.dueClearedCount, 1);
      assert.equal(overviewJson.data.dueClearedAmount, 1300); // Consolidated receipt cleared invSvc
      assert.equal(overviewJson.data.pendingCustomerDueAmount, 1200);
      assert.equal(overviewJson.data.overdueCustomerDueAmount, 1200);
      assert.equal(overviewJson.data.pendingSupplierPayableAmount, 900);
      assert.equal(overviewJson.data.purchasePaidAmount, 600);
      assert.equal(overviewJson.data.expensePaidAmount, 120);

      const txRes = await fetch(`${baseUrl}/transactions?limit=50&tzOffsetMinutes=330`);
      assert.equal(txRes.status, 200);
      const txJson = (await txRes.json()) as {
        success: boolean;
        total: number;
        data: Array<{ id: string; sourceModule: string; category: string; isDueCleared: boolean }>;
      };
      assert.equal(txJson.success, true);
      assert.equal(txJson.data.some((tx) => tx.sourceModule === 'sales_order_payment'), false);
      assert.equal(txJson.data.some((tx) => tx.isDueCleared && tx.category === 'Due Cleared'), true);
      assert.equal(txJson.total, 10);

      const ledgerRes = await fetch(`${baseUrl}/ledger?tzOffsetMinutes=330`);
      assert.equal(ledgerRes.status, 200);
      const ledgerJson = (await ledgerRes.json()) as {
        success: boolean;
        data: { finalClosingBalance: number; totalCredit: number; totalDebit: number };
      };
      assert.equal(ledgerJson.success, true);
      assert.equal(ledgerJson.data.totalCredit, 5500);
      assert.equal(ledgerJson.data.totalDebit, 1020);
      assert.equal(ledgerJson.data.finalClosingBalance, 4480);

      const csvRes = await fetch(`${baseUrl}/ledger/export?tzOffsetMinutes=330`);
      assert.equal(csvRes.status, 200);
      assert.ok((csvRes.headers.get('content-type') || '').includes('text/csv'));
      const csvText = await csvRes.text();
      assert.ok(csvText.includes('INV-UL-SO-1'));
      assert.ok(csvText.includes('EXP-UL-1'));

      const duesRes = await fetch(`${baseUrl}/dues`);
      assert.equal(duesRes.status, 200);
      const duesJson = (await duesRes.json()) as {
        success: boolean;
        data: Array<{ documentNumber: string; outstandingAmount: number; dueType: string; status: string }>;
      };
      assert.equal(duesJson.success, true);
      const prodDue = duesJson.data.find((d) => d.documentNumber === 'INV-UL-PROD-2');
      assert.ok(prodDue && prodDue.outstandingAmount === 1200 && prodDue.status === 'Overdue');
      assert.equal(
        duesJson.data.some((d) => d.documentNumber === 'INV-UL-SVC-3'),
        false,
        'Default active dues filter must exclude settled invoices',
      );
      const poDue = duesJson.data.find((d) => d.documentNumber === 'PO-UL-1');
      assert.ok(poDue && poDue.outstandingAmount === 900 && poDue.dueType === 'supplier_payable');

      const allDuesRes = await fetch(`${baseUrl}/dues?status=all`);
      assert.equal(allDuesRes.status, 200);
      const allDuesJson = (await allDuesRes.json()) as {
        success: boolean;
        data: Array<{ documentNumber: string; outstandingAmount: number; dueType: string; status: string }>;
      };
      assert.equal(allDuesJson.success, true);
      const svcDue = allDuesJson.data.find((d) => d.documentNumber === 'INV-UL-SVC-3');
      assert.ok(svcDue && svcDue.outstandingAmount === 0 && svcDue.status === 'Settled');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('should settle due payments using authoritative Invoice totals (preventing stale DuePayment overwrite) and isolate invoice/due routes by orgId', async (t) => {
    if (!isDbConnected) return t.skip('DB unavailable');

    const now = unixSeconds();
    const invRepo = dbConfig.getRepository(Invoice);
    const dueRepo = dbConfig.getRepository(DuePayment);
    const ipRepo = dbConfig.getRepository(InvoicePayment);

    // Seed an Invoice with amountPaid = 400, balanceDue = 600, paired with STALE DuePayment (paidAmount = 0, outstanding = 1000)
    const staleInv = await invRepo.save(
      invRepo.create({
        organizationId: org1Id,
        invoiceNumber: `INV-STALE-${Date.now()}`,
        customerId: cust1Id,
        customerName: 'Stale Sync Customer',
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        invoiceDate: now,
        dueDate: now + 86400,
        subtotal: 1000,
        grandTotal: 1000,
        amountPaid: 400,
        balanceDue: 600,
        status: 'Partially Paid',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
    );

    const staleDue = await dueRepo.save(
      dueRepo.create({
        organizationId: org1Id,
        invoiceId: staleInv.invoiceId,
        customerId: cust1Id,
        customerName: 'Stale Sync Customer',
        invoiceCategory: 'Product Sale',
        originalAmount: 1000,
        paidAmount: 0,
        outstandingAmount: 1000,
        dueDate: now + 86400,
        status: 'Pending',
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
    );

    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, res, next) => {
      const headerOrg = req.headers['x-test-org'] as string | undefined;
      res.locals.user = { organizationId: headerOrg || org1Id, userId: null };
      next();
    });
    testApp.use('/api/invoices', invoicesRouter);
    testApp.use('/api/due-payments', duePaymentsRouter);

    const server = http.createServer(testApp);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const base = `http://127.0.0.1:${addr.port}/api`;

      // 1. Overpaying against authoritative invoice balance (700 > 600) must be rejected even though stale DuePayment says 1000
      const overpayRes = await fetch(`${base}/due-payments/${staleDue.duePaymentId}/settle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: 700, paymentMode: 'UPI' }),
      });
      assert.equal(overpayRes.status, 400);

      // 2. Settling remaining 600 must compute from Invoice totals (400 + 600 = 1000, balance = 0) and sync DuePayment
      const settleRes = await fetch(`${base}/due-payments/${staleDue.duePaymentId}/settle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: 600, paymentMode: 'UPI', transactionReference: 'UTR-STALE-1' }),
      });
      assert.equal(settleRes.status, 200);

      const updatedInv = await invRepo.findOne({ where: { invoiceId: staleInv.invoiceId } });
      const updatedDue = await dueRepo.findOne({ where: { duePaymentId: staleDue.duePaymentId } });
      const createdIp = await ipRepo.findOne({ where: { invoiceId: staleInv.invoiceId } });

      assert.ok(updatedInv);
      assert.equal(updatedInv.amountPaid, 1000);
      assert.equal(updatedInv.balanceDue, 0);
      assert.equal(updatedInv.status, 'Paid');

      assert.ok(updatedDue);
      assert.equal(updatedDue.paidAmount, 1000);
      assert.equal(updatedDue.outstandingAmount, 0);
      assert.equal(updatedDue.status, 'Settled');

      assert.ok(createdIp);
      assert.equal(createdIp.paymentSource, 'due_settlement');

      // 3. Cross-tenant isolation & invalid UUID guards on /api/invoices & /api/due-payments
      const foreignInvGet = await fetch(`${base}/invoices/${staleInv.invoiceId}`, {
        headers: { 'x-test-org': org2Id },
      });
      assert.equal(foreignInvGet.status, 404);

      const foreignDueGet = await fetch(`${base}/due-payments/${staleDue.duePaymentId}`, {
        headers: { 'x-test-org': org2Id },
      });
      assert.equal(foreignDueGet.status, 404);

      const invalidUuidInv = await fetch(`${base}/invoices/not-a-uuid`);
      assert.equal(invalidUuidInv.status, 400);

      const invalidUuidDue = await fetch(`${base}/due-payments/not-a-uuid`);
      assert.equal(invalidUuidDue.status, 400);

      const foreignInvList = await fetch(`${base}/invoices`, {
        headers: { 'x-test-org': org2Id },
      });
      assert.equal(foreignInvList.status, 200);
      const foreignInvJson = (await foreignInvList.json()) as {
        data: Array<{ invoiceId: string }>;
      };
      assert.equal(
        foreignInvJson.data.some((i) => i.invoiceId === staleInv.invoiceId),
        false,
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('pushes expense date filtering to PostgreSQL for getDayWiseLedger and listTransactions (in-range, backdated, non-ISO fallback, future excluded)', async () => {
    if (!isDbConnected) return;
    const expRepo = dbConfig.getRepository(Expense);
    const createdIds: string[] = [];

    const app = express();
    app.use(express.json());
    app.use((_req, res, next) => {
      res.locals.user = { userId: '00000000-0000-4000-8000-000000000001', organizationId: org1Id, role: 'admin' };
      next();
    });
    app.use('/payments', paymentsRouter);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}/payments`;

    try {
      const nov15Epoch = Math.floor(Date.UTC(2026, 10, 15, 10, 0, 0) / 1000);
      const nov20Epoch = Math.floor(Date.UTC(2026, 10, 20, 10, 0, 0) / 1000);
      const dec05Epoch = Math.floor(Date.UTC(2026, 11, 5, 10, 0, 0) / 1000);
      const dec10Epoch = Math.floor(Date.UTC(2026, 11, 10, 10, 0, 0) / 1000);

      const saved = await expRepo.save([
        expRepo.create({
          organizationId: org1Id,
          expenseNumber: 'EXP-DBFILT-1',
          code: 'EXP-DBFILT-1',
          expenseDate: '2026-11-15',
          expenseCategory: 'Fuel',
          expenseFor: 'Office',
          paymentMode: 'Cash',
          amount: 100,
          paidBy: 'Admin',
          createdDate: nov15Epoch,
          updatedDate: nov15Epoch,
        }),
        expRepo.create({
          organizationId: org1Id,
          expenseNumber: 'EXP-DBFILT-2',
          code: 'EXP-DBFILT-2',
          expenseDate: '2026-11-10',
          expenseCategory: 'Travel',
          expenseFor: 'Office',
          paymentMode: 'Cash',
          amount: 200,
          paidBy: 'Admin',
          createdDate: dec05Epoch,
          updatedDate: dec05Epoch,
        }),
        expRepo.create({
          organizationId: org1Id,
          expenseNumber: 'EXP-DBFILT-3',
          code: 'EXP-DBFILT-3',
          expenseDate: 'N/A',
          expenseCategory: 'Supplies',
          expenseFor: 'Office',
          paymentMode: 'Cash',
          amount: 300,
          paidBy: 'Admin',
          createdDate: nov20Epoch,
          updatedDate: nov20Epoch,
        }),
        expRepo.create({
          organizationId: org1Id,
          expenseNumber: 'EXP-DBFILT-4',
          code: 'EXP-DBFILT-4',
          expenseDate: '2026-12-10',
          expenseCategory: 'Fuel',
          expenseFor: 'Office',
          paymentMode: 'Cash',
          amount: 999,
          paidBy: 'Admin',
          createdDate: dec10Epoch,
          updatedDate: dec10Epoch,
        }),
      ]);
      createdIds.push(...saved.map((e) => e.expenseId));

      const persistedExp3 = await expRepo.findOneByOrFail({ expenseId: saved[2].expenseId });
      const exp3DateKey = new Date((Number(persistedExp3.createdDate) + 330 * 60) * 1000)
        .toISOString()
        .slice(0, 10);
      const exp3InNov = exp3DateKey >= '2026-11-01' && exp3DateKey <= '2026-11-30';

      const txRes = await fetch(
        `${base}/transactions?fromDate=2026-11-01&toDate=2026-11-30&source=expense`,
      );
      assert.equal(txRes.status, 200);
      const txJson = (await txRes.json()) as { data: Array<{ code: string }> };
      const txCodes = new Set(txJson.data.map((t) => t.code));
      assert.equal(txCodes.has('EXP-DBFILT-1'), true);
      assert.equal(txCodes.has('EXP-DBFILT-2'), true);
      assert.equal(txCodes.has('EXP-DBFILT-3'), exp3InNov);
      assert.equal(txCodes.has('EXP-DBFILT-4'), false);

      const ledgerRes = await fetch(`${base}/ledger?fromDate=2026-11-01&toDate=2026-11-30`);
      assert.equal(ledgerRes.status, 200);
      const ledgerJson = (await ledgerRes.json()) as {
        data: { days: Array<{ transactions: Array<{ code: string }> }> };
      };
      const ledgerCodes = new Set(
        ledgerJson.data.days.flatMap((d) => d.transactions.map((t) => t.code)),
      );
      assert.equal(ledgerCodes.has('EXP-DBFILT-1'), true);
      assert.equal(ledgerCodes.has('EXP-DBFILT-2'), true);
      assert.equal(ledgerCodes.has('EXP-DBFILT-3'), exp3InNov);
      assert.equal(ledgerCodes.has('EXP-DBFILT-4'), false);

      // Non-ISO expenseDate falls back to the persisted createdDate (works with or without trg_expenses_ts)
      const fallbackRes = await fetch(
        `${base}/transactions?fromDate=${exp3DateKey}&toDate=${exp3DateKey}&source=expense`,
      );
      assert.equal(fallbackRes.status, 200);
      const fallbackJson = (await fallbackRes.json()) as { data: Array<{ code: string }> };
      const fallbackCodes = new Set(fallbackJson.data.map((t) => t.code));
      assert.equal(fallbackCodes.has('EXP-DBFILT-3'), true);
      assert.equal(fallbackCodes.has('EXP-DBFILT-4'), false);
    } finally {
      if (createdIds.length > 0) {
        await expRepo.delete(createdIds);
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
