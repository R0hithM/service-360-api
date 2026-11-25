import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dbConfig, initializeDatabase } from '../../config/db';
import { PaymentsService } from './payments.service';
import { Organization } from '../../models/entities/organization';
import { Customer } from '../../models/entities/customer';
import { Invoice } from '../../models/entities/invoice';
import { DuePayment } from '../../models/entities/due-payment';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { PaymentTransaction } from '../../models/entities/payment-transaction';
import { unixSeconds } from '../../utils/unix-time';

describe('Payments Module - Live PostgreSQL Integration Tests', () => {
  const org1Id = '11110000-1111-4111-8111-111100001111';
  const org2Id = '22220000-2222-4222-8222-222200002222';
  const org3Id = '33331111-1111-4111-8111-111100001111';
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
    for (const orgId of [org1Id, org2Id, org3Id]) {
      try {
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
});
