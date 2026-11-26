import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Container } from 'typedi';
import { dbConfig, initializeDatabase } from '../../config/db';
import { Organization } from '../../models/entities/organization';
import { Customer } from '../../models/entities/customer';
import { PaymentMode } from '../../models/entities/payment-mode';
import { Invoice } from '../../models/entities/invoice';
import { DuePayment } from '../../models/entities/due-payment';
import { Product } from '../../models/entities/product';
import { CustomerProduct } from '../../models/entities/customer-product';
import { PaymentsService } from '../payments/payments.service';
import { CreditNotesService } from './credit-notes.service';
import { unixSeconds } from '../../utils/unix-time';

describe('Credit Notes Module - Live PostgreSQL Integration Tests', () => {
  const orgId = randomUUID();
  const custId = randomUUID();
  const pmId = randomUUID();
  const unitId = randomUUID();
  const prodId = randomUUID();
  const dueInvoiceId = randomUUID();
  const runTag = orgId.slice(0, 8);
  let isDbConnected = false;

  async function cleanup() {
    if (!dbConfig.isInitialized) return;
    try {
      await dbConfig.query('DELETE FROM customer_refund_allocations WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM customer_refunds WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM credit_note_items WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM credit_notes WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM payment_allocations WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM invoice_payments WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM payment_transactions WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM due_payments WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM invoices WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM customer_products WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM inventory_transactions WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM sales_order_payments WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM sales_order_items WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM sales_orders WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM products WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM units WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM payment_modes WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM customers WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM organization_code_sequences WHERE organization_id = $1', [orgId]);
      await dbConfig.query('DELETE FROM organizations WHERE organization_id = $1', [orgId]);
    } catch {
      // ignore cleanup failures
    }
  }

  before(async () => {
    try {
      await initializeDatabase();
      isDbConnected = dbConfig.isInitialized;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[CreditNotes Integration Test] Database unavailable, skipping:', msg);
      return;
    }

    const now = unixSeconds();
    await dbConfig.getRepository(Organization).save(
      dbConfig.getRepository(Organization).create({
        organizationId: orgId,
        name: `CN IT Org ${runTag}`,
        slug: `cn-it-${runTag}-${Date.now()}`,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );

    await dbConfig.getRepository(PaymentMode).save(
      dbConfig.getRepository(PaymentMode).create({
        paymentModeId: pmId,
        organizationId: orgId,
        code: `PMD-${runTag}`,
        name: 'UPI',
        paymentType: 'UPI',
        isDefault: true,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );

    await dbConfig.getRepository(Customer).save(
      dbConfig.getRepository(Customer).create({
        customerId: custId,
        organizationId: orgId,
        code: `CUS-${runTag}`,
        name: 'Credit Note Customer',
        phone: '+91 98450 55555',
        email: `cn-${runTag}@example.com`,
        status: 'Active',
        customerSegment: 'B2C',
        createdDate: now,
        updatedDate: now,
      }),
    );

    await dbConfig.query(
      `INSERT INTO units (unit_id, organization_id, code, name, is_active, created_date, updated_date)
       VALUES ($1, $2, $3, 'NOS', true, $4, $4)`,
      [unitId, orgId, `UNT-${runTag}`, now],
    );

    await dbConfig.getRepository(Product).save(
      dbConfig.getRepository(Product).create({
        productId: prodId,
        organizationId: orgId,
        code: `PRD-${runTag}`,
        name: `Catalog Purifier ${runTag}`,
        sku: `SKU-${runTag}`,
        mrp: 5000,
        sellPrice: 5000,
        cost: 3500,
        unitId,
        stock: 10,
        reorderLevel: 2,
        negativeStockAllowed: false,
        isActive: true,
        createdDate: now,
        updatedDate: now,
      }),
    );

    // Seed one existing unpaid invoice (10,000 due)
    await dbConfig.getRepository(Invoice).save(
      dbConfig.getRepository(Invoice).create({
        organizationId: orgId,
        invoiceId: dueInvoiceId,
        invoiceNumber: `INV-${runTag}-DUE`,
        customerId: custId,
        customerName: 'Credit Note Customer',
        customerPhone: '+91 98450 55555',
        invoiceCategory: 'Product Sale',
        sourceType: 'sales_order',
        invoiceDate: now - 3600,
        subtotal: 10000,
        taxAmount: 0,
        discountAmount: 0,
        exchangeAmount: 0,
        grandTotal: 10000,
        amountPaid: 0,
        balanceDue: 10000,
        status: 'Pending',
        isDeleted: false,
        createdDate: now - 3600,
        updatedDate: now - 3600,
      }),
    );
    await dbConfig.getRepository(DuePayment).save(
      dbConfig.getRepository(DuePayment).create({
        organizationId: orgId,
        invoiceId: dueInvoiceId,
        customerId: custId,
        customerName: 'Credit Note Customer',
        customerPhone: '+91 98450 55555',
        invoiceCategory: 'Product Sale',
        originalAmount: 10000,
        paidAmount: 0,
        outstandingAmount: 10000,
        status: 'Pending',
        isDeleted: false,
        createdDate: now - 3600,
        updatedDate: now - 3600,
      }),
    );
  });

  after(async () => {
    await cleanup();
    if (isDbConnected && dbConfig.isInitialized) {
      await dbConfig.destroy();
    }
  });

  it('should create issued credit note, reflect in customer summary & ledger, convert without double-counting, and apply credit to existing due', async () => {
    if (!isDbConnected) return;

    const svc = Container.get(CreditNotesService);

    // 1. Create CN-00001 with ₹5,000 advance on ₹23,600 order
    const cn1 = await svc.create(
      {
        customerId: custId,
        customerName: 'Credit Note Customer',
        customerPhone: '+91 98450 55555',
        reason: 'Advance received',
        status: 'Issued',
        gstOption: 'Included',
        billDiscountType: 'amount',
        billDiscountValue: 0,
        creditAmount: 5000,
        paymentModeId: pmId,
        paymentMode: 'UPI',
        referenceNo: 'UTR-CN-1',
        items: [
          {
            itemType: 'product',
            itemName: 'RO Purifier System',
            quantity: 1,
            unitMrp: 23600,
            discountType: 'amount',
            discountValue: 0,
            gstRate: 18,
          },
        ],
      },
      orgId,
      null,
    );

    assert.equal(cn1.code, 'CN-00001');
    assert.equal(cn1.grandTotal, 23600);
    assert.equal(cn1.creditAmount, 5000);
    assert.equal(cn1.remainingCredit, 5000);
    assert.equal(cn1.balancePayable, 18600);
    assert.equal(cn1.status, 'Issued');

    // Check Customer summary + Ledger BEFORE conversion (10,000 invoice - 5,000 CN = 5,000 net due)
    const custSummary1 = await svc.getByCustomer(custId, orgId);
    assert.equal(custSummary1.summary.totalCreditNotes, 1);
    assert.equal(custSummary1.summary.availableCreditAmount, 5000);

    const ledger1 = await PaymentsService.getCustomerLedger(custId, orgId);
    assert.equal(ledger1.summary.totalInvoiced, 10000);
    assert.equal(ledger1.summary.totalPaid, 5000);
    assert.equal(ledger1.summary.currentOutstanding, 5000);
    assert.equal(ledger1.summary.creditNotes?.availableCreditAmount, 5000);

    // 2. Convert CN-00001 to Tax Invoice -> adds 23,600 debit, 5,000 receipt credit, 0 double-count!
    const conv = await svc.convertToInvoice(cn1.creditNoteId, {}, orgId, null);
    assert.equal(conv.creditNote.status, 'Invoiced');
    assert.equal(conv.creditNote.remainingCredit, 0);
    assert.equal(conv.creditNote.adjustedAmount, 5000);
    assert.equal(conv.amountPaid, 5000);
    assert.equal(conv.balanceDue, 18600);

    const ledger2 = await PaymentsService.getCustomerLedger(custId, orgId);
    assert.equal(ledger2.summary.totalInvoiced, 33600);
    assert.equal(ledger2.summary.totalPaid, 5000);
    assert.equal(ledger2.summary.currentOutstanding, 28600);
    assert.equal(ledger2.summary.creditNotes?.availableCreditAmount, 0);
    assert.equal(ledger2.summary.creditNotes?.adjustedCreditAmount, 5000);

    // 3. Create CN-00002 (₹3,000) and apply directly to existing dueInvoiceId (10,000 -> 7,000 due)
    const cn2 = await svc.create(
      {
        customerId: custId,
        customerName: 'Credit Note Customer',
        reason: 'Sales return',
        status: 'Issued',
        gstOption: 'Included',
        creditAmount: 3000,
        paymentModeId: pmId,
        items: [
          {
            itemType: 'product',
            itemName: 'Spare Cartridge Pack',
            quantity: 1,
            unitMrp: 3000,
            discountType: 'amount',
            discountValue: 0,
            gstRate: 0,
          },
        ],
      },
      orgId,
      null,
    );

    const applied = await svc.applyToInvoice(cn2.creditNoteId, { invoiceId: dueInvoiceId }, orgId, null);
    assert.equal(applied.appliedAmount, 3000);
    assert.equal(applied.newInvoiceBalanceDue, 7000);
    assert.equal(applied.creditNote.status, 'Adjusted');
    assert.equal(applied.creditNote.remainingCredit, 0);

    // Verify zero double counting after direct adjustment: 33,600 debits - 8,000 credits = 25,600 net due
    const ledger3 = await PaymentsService.getCustomerLedger(custId, orgId);
    assert.equal(ledger3.summary.totalInvoiced, 33600);
    assert.equal(ledger3.summary.totalPaid, 8000);
    assert.equal(ledger3.summary.currentOutstanding, 25600);

    // 4. Catalog-linked Credit Note (CN-00003) -> Convert to Tax Invoice (verifies SalesOrder, Stock deduction, CustomerProduct, and null userId safety)
    const cn3 = await svc.create(
      {
        customerId: custId,
        customerName: 'Credit Note Customer',
        reason: 'Booking advance',
        status: 'Issued',
        gstOption: 'Included',
        creditAmount: 2000,
        paymentModeId: pmId,
        items: [
          {
            itemType: 'product',
            productId: prodId,
            itemName: `Catalog Purifier ${runTag}`,
            sku: `SKU-${runTag}`,
            quantity: 2,
            unitMrp: 5000,
            discountType: 'amount',
            discountValue: 0,
            gstRate: 0,
          },
        ],
      },
      orgId,
      null,
    );
    assert.equal(cn3.code, 'CN-00003');
    assert.equal(cn3.grandTotal, 10000);

    const conv3 = await svc.convertToInvoice(cn3.creditNoteId, {}, orgId, null);
    assert.ok(conv3.salesOrderId, 'Expected SalesOrder ID when converting catalog product line');
    assert.equal(conv3.creditNote.status, 'Invoiced');
    assert.equal(conv3.amountPaid, 2000);
    assert.equal(conv3.balanceDue, 8000);

    const updatedProd = await dbConfig.getRepository(Product).findOneByOrFail({ organizationId: orgId, productId: prodId });
    assert.equal(updatedProd.stock, 8);

    const createdAssets = await dbConfig.getRepository(CustomerProduct).count({
      where: { organizationId: orgId, salesOrderId: conv3.salesOrderId! },
    });
    assert.equal(createdAssets, 2);

    // 5. Partial Credit Note (CN-00004: 50% credit ₹2,500 on ₹5,000 order) + Partial Extra Collection (₹1,500) + Due Date
    const cn4 = await svc.create(
      {
        customerId: custId,
        customerName: 'Credit Note Customer',
        reason: 'Booking advance',
        status: 'Issued',
        gstOption: 'Included',
        creditAmount: 2500,
        paymentModeId: pmId,
        paymentMode: 'UPI',
        items: [
          {
            itemType: 'product',
            itemName: 'UV Lamp Module',
            quantity: 1,
            unitMrp: 5000,
            discountType: 'amount',
            discountValue: 0,
            gstRate: 0,
          },
        ],
      },
      orgId,
      null,
    );

    const conv4 = await svc.convertToInvoice(
      cn4.creditNoteId,
      {
        additionalPaymentAmount: 1500,
        additionalPaymentModeId: pmId,
        additionalPaymentMode: 'UPI',
        additionalReferenceNo: 'UTR-CONV4-1500',
        dueDate: '2026-12-15',
        dueNote: 'Remaining ₹1,000 due in 15 days',
      },
      orgId,
      null,
    );
    assert.equal(conv4.creditNote.status, 'Invoiced');
    assert.equal(conv4.creditNote.adjustedAmount, 2500);
    assert.equal(conv4.additionalPaymentAmount, 1500);
    assert.ok(conv4.additionalPaymentReceiptNumber);
    assert.equal(conv4.amountPaid, 4000);
    assert.equal(conv4.balanceDue, 1000);
    assert.equal(conv4.status, 'Partially Paid');

    const due4 = await dbConfig.getRepository(DuePayment).findOneByOrFail({
      organizationId: orgId,
      invoiceId: conv4.invoiceId,
    });
    assert.equal(due4.outstandingAmount, 1000);
    assert.equal(due4.paidAmount, 4000);
    assert.equal(due4.status, 'Partially Paid');

    // 6. Full remaining settlement during conversion (CN-00005: ₹2,500 advance + ₹2,500 collected -> Paid, 0 DuePayment)
    const cn5 = await svc.create(
      {
        customerId: custId,
        customerName: 'Credit Note Customer',
        reason: 'Booking advance',
        status: 'Issued',
        gstOption: 'Included',
        creditAmount: 2500,
        paymentModeId: pmId,
        paymentMode: 'UPI',
        items: [
          {
            itemType: 'product',
            itemName: 'Alkaline Booster',
            quantity: 1,
            unitMrp: 5000,
            discountType: 'amount',
            discountValue: 0,
            gstRate: 0,
          },
        ],
      },
      orgId,
      null,
    );

    const conv5 = await svc.convertToInvoice(
      cn5.creditNoteId,
      {
        additionalPaymentAmount: 2500,
        additionalPaymentModeId: pmId,
        additionalPaymentMode: 'UPI',
        additionalReferenceNo: 'UTR-CONV5-FULL',
      },
      orgId,
      null,
    );
    assert.equal(conv5.amountPaid, 5000);
    assert.equal(conv5.balanceDue, 0);
    assert.equal(conv5.status, 'Paid');
    assert.ok(conv5.additionalPaymentReceiptNumber);

    const due5Count = await dbConfig.getRepository(DuePayment).count({
      where: { organizationId: orgId, invoiceId: conv5.invoiceId },
    });
    assert.equal(due5Count, 0);

    // Final ledger math:
    // Debits: 10000 (dueInvoice) + 23600 (cn1) + 10000 (cn3) + 5000 (cn4) + 5000 (cn5) = 53,600
    // Credits: 5000 (cn1) + 3000 (cn2) + 2000 (cn3) + 2500+1500 (cn4) + 2500+2500 (cn5) = 19,000
    // Outstanding: 53,600 - 19,000 = 34,600
    const ledgerFinal = await PaymentsService.getCustomerLedger(custId, orgId);
    assert.equal(ledgerFinal.summary.totalInvoiced, 53600);
    assert.equal(ledgerFinal.summary.totalPaid, 19000);
    assert.equal(ledgerFinal.summary.currentOutstanding, 34600);

    const stats = await svc.stats(orgId);
    assert.equal(stats.totalNotes, 5);
    assert.equal(stats.invoicedCount, 4);
    assert.equal(stats.adjustedCount, 1);
    assert.equal(stats.totalAdvanceHeld, 0);
    assert.equal(stats.totalAdjustedToInvoice, 15000);
  });

  it('enforces refund caps, mandatory partial advance transfer, product isolation, and atomic reversal', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL database is unavailable');
      return;
    }

    const svc = Container.get(CreditNotesService);

    // 1. Product CN (₹1,000 order, ₹500 paid) — refunding > ₹500 rejects; refunding ₹500 closes as 'Refund Issued'
    const cnProduct = await svc.create(
      {
        noteType: 'product',
        customerId: custId,
        customerName: 'Credit Note Customer',
        reason: 'Booking advance',
        status: 'Issued',
        gstOption: 'Included',
        creditAmount: 500,
        paymentModeId: pmId,
        paymentMode: 'UPI',
        items: [
          {
            itemType: 'product',
            productId: prodId,
            itemName: 'RO Purifier Test',
            quantity: 1,
            unitMrp: 1000,
            gstRate: 0,
          },
        ],
      },
      orgId,
      null,
    );

    await assert.rejects(
      () =>
        svc.refundCreditNote(
          cnProduct.creditNoteId,
          { requestedAmount: 1000, refundAmount: 1000, paymentMode: 'UPI' },
          orgId,
          null,
        ),
      /only ₹500\.00 was actually received/i,
    );

    const rfdFullPaid = await svc.refundCreditNote(
      cnProduct.creditNoteId,
      { requestedAmount: 1000, refundAmount: 500, paymentModeId: pmId, paymentMode: 'UPI' },
      orgId,
      null,
    );
    assert.equal(rfdFullPaid.creditNote.status, 'Refund Issued');
    assert.equal(rfdFullPaid.creditNote.remainingCredit, 0);
    assert.equal(rfdFullPaid.creditNote.refundedAmount, 500);
    assert.equal(rfdFullPaid.creditNote.retainedAdvanceAmount, 0);
    assert.equal(rfdFullPaid.creditNote.remainingUnsettledAmount, 500);

    // 2. Partial refund (₹120 paid, ₹20 returned) -> ₹100 automatically moved to Advance Payments, CN closes as 'Refund Issued'
    const cnPartial = await svc.create(
      {
        noteType: 'product',
        customerId: custId,
        customerName: 'Credit Note Customer',
        reason: 'Booking advance',
        status: 'Issued',
        gstOption: 'Included',
        creditAmount: 120,
        paymentModeId: pmId,
        paymentMode: 'UPI',
        items: [
          {
            itemType: 'product',
            productId: prodId,
            itemName: 'RO Filter Cartridge',
            quantity: 1,
            unitMrp: 120,
            gstRate: 0,
          },
        ],
      },
      orgId,
      null,
    );

    const rfdPartial = await svc.refundCreditNote(
      cnPartial.creditNoteId,
      { requestedAmount: 20, refundAmount: 20, retainRemainingAsAdvance: true, paymentMode: 'Cash' },
      orgId,
      null,
    );
    assert.equal(rfdPartial.creditNote.status, 'Refund Issued');
    assert.equal(rfdPartial.creditNote.refundedAmount, 20);
    assert.equal(rfdPartial.creditNote.retainedAdvanceAmount, 100);
    assert.equal(rfdPartial.creditNote.remainingCredit, 0);

    const advAfterPartial = await PaymentsService.getCustomerAdvanceSummary(custId, orgId);
    assert.equal(advAfterPartial.eligibleAdvanceBalance, 100);

    // 3. Product CN (₹500 active) + Direct CN (₹1,000) -> Advance Pay to Customer (₹1,500) rejects; ₹1,000 settles only Direct CN
    const cnLockedProduct = await svc.create(
      {
        noteType: 'product',
        customerId: custId,
        customerName: 'Credit Note Customer',
        reason: 'Booking advance',
        status: 'Issued',
        gstOption: 'Included',
        creditAmount: 500,
        paymentMode: 'UPI',
        items: [
          {
            itemType: 'product',
            productId: prodId,
            itemName: 'RO Booster Pump',
            quantity: 1,
            unitMrp: 500,
            gstRate: 0,
          },
        ],
      },
      orgId,
      null,
    );

    const cnDirect = await svc.create(
      {
        noteType: 'direct',
        customerId: custId,
        customerName: 'Credit Note Customer',
        reason: 'Advance received',
        description: 'General deposit without product',
        status: 'Issued',
        creditAmount: 1000,
        paymentMode: 'UPI',
        items: [],
      },
      orgId,
      null,
    );

    const advMixed = await PaymentsService.getCustomerAdvanceSummary(custId, orgId);
    assert.equal(advMixed.eligibleAdvanceBalance, 1100); // 1000 direct + 100 retained
    assert.equal(advMixed.lockedProductCreditBalance, 500);

    await assert.rejects(
      () =>
        PaymentsService.refundCustomerAdvance(
          custId,
          orgId,
          { refundAmount: 1500, paymentMode: 'UPI' },
          null,
        ),
      /exceeds eligible general advance balance/i,
    );

    const advPayout = await PaymentsService.refundCustomerAdvance(
      custId,
      orgId,
      { refundAmount: 1000, paymentModeId: pmId, paymentMode: 'UPI', referenceNo: 'RFD-DIRECT-1000' },
      null,
    );
    assert.equal(advPayout.updatedSummary.eligibleAdvanceBalance, 100);
    assert.equal(advPayout.updatedSummary.lockedProductCreditBalance, 500);

    const lockedReloaded = await svc.getById(cnLockedProduct.creditNoteId, orgId);
    assert.equal(lockedReloaded.status, 'Issued');
    assert.equal(lockedReloaded.remainingCredit, 500);

    // 4. Reverse the ₹1,000 advance payout and verify balances + ledger restore cleanly
    const reversed = await PaymentsService.reverseRefund(
      orgId,
      advPayout.refund.code,
      'Wrong bank account entered',
      null,
    );
    assert.equal(reversed.status, 'Reversed');

    const directRestored = await svc.getById(cnDirect.creditNoteId, orgId);
    assert.equal(directRestored.status, 'Issued');
    assert.equal(directRestored.remainingCredit, 1000);
  });
  it('requires a linked customer before a credit note can be issued', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL database is unavailable');
      return;
    }

    const svc = Container.get(CreditNotesService);
    const unlinkedInput = {
      noteType: 'direct' as const,
      customerName: 'Walk-in Without Profile',
      reason: 'Advance received',
      creditAmount: 250,
      paymentModeId: pmId,
      paymentMode: 'UPI',
    };

    // Creating straight into Issued without a customer is rejected
    await assert.rejects(
      () => svc.create({ ...unlinkedInput, status: 'Issued' }, orgId, null),
      /must be linked to a customer profile/i,
    );

    // A Draft without a customer is allowed, but cannot be issued until linked
    const draft = await svc.create({ ...unlinkedInput, status: 'Draft' }, orgId, null);
    assert.equal(draft.status, 'Draft');
    await assert.rejects(
      () => svc.issue(draft.creditNoteId, orgId, null),
      /must be linked to a customer profile/i,
    );

    // Linking the customer and issuing in one update succeeds
    const issued = await svc.update(
      draft.creditNoteId,
      { customerId: custId, status: 'Issued' },
      orgId,
      null,
    );
    assert.equal(issued.status, 'Issued');
    assert.equal(issued.customerId, custId);

    // Removing the customer from an Issued note is rejected
    await assert.rejects(
      () => svc.update(draft.creditNoteId, { customerId: null }, orgId, null),
      /must be linked to a customer profile/i,
    );
  });

  it('returns the same refund for concurrent requests that share an idempotency key', async (t) => {
    if (!isDbConnected) {
      t.skip('PostgreSQL database is unavailable');
      return;
    }

    const svc = Container.get(CreditNotesService);

    // Credit note refund: two simultaneous submits with one key -> one refund
    const cn = await svc.create(
      {
        noteType: 'direct',
        customerId: custId,
        customerName: 'Credit Note Customer',
        reason: 'Advance received',
        status: 'Issued',
        creditAmount: 300,
        paymentModeId: pmId,
        paymentMode: 'UPI',
      },
      orgId,
      null,
    );
    const cnKey = randomUUID();
    const cnPayload = {
      requestedAmount: 300,
      refundAmount: 300,
      paymentModeId: pmId,
      paymentMode: 'UPI',
      idempotencyKey: cnKey,
    };
    const [cnA, cnB] = await Promise.all([
      svc.refundCreditNote(cn.creditNoteId, cnPayload, orgId, null),
      svc.refundCreditNote(cn.creditNoteId, cnPayload, orgId, null),
    ]);
    assert.equal(cnA.receiptNumber, cnB.receiptNumber);
    const cnRefunds = await dbConfig.query(
      'SELECT COUNT(*)::int AS n FROM customer_refunds WHERE organization_id = $1 AND idempotency_key = $2',
      [orgId, cnKey],
    );
    assert.equal(cnRefunds[0].n, 1);
    const cnAfter = await svc.getById(cn.creditNoteId, orgId);
    assert.equal(cnAfter.refundedAmount, 300);

    // Advance payout: two simultaneous submits with one key -> one payout
    const before = await PaymentsService.getCustomerAdvanceSummary(custId, orgId);
    assert.ok(before.eligibleAdvanceBalance >= 50, 'test needs at least ₹50 of eligible advance');
    const advKey = randomUUID();
    const advPayload = { refundAmount: 50, paymentModeId: pmId, paymentMode: 'UPI', idempotencyKey: advKey };
    const [advA, advB] = await Promise.all([
      PaymentsService.refundCustomerAdvance(custId, orgId, advPayload, null),
      PaymentsService.refundCustomerAdvance(custId, orgId, advPayload, null),
    ]);
    assert.equal(advA.refund.code, advB.refund.code);
    const after = await PaymentsService.getCustomerAdvanceSummary(custId, orgId);
    assert.equal(after.eligibleAdvanceBalance, before.eligibleAdvanceBalance - 50);
  });
});
