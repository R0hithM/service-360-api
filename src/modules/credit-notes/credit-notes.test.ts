import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { creditNotesSchemas } from './credit-notes.schema';
import { computeCreditNoteTotals } from './credit-notes.service';

describe('Credit Notes Module - Unit Tests', () => {
  const validProdId = '11111111-1111-4111-8111-111111111111';
  const validCustomerId = '22222222-2222-4222-8222-222222222222';
  const validPayModeId = '33333333-3333-4333-8333-333333333333';

  it('should compute GST Included totals matching frontend billing-line-items rules', () => {
    const res = computeCreditNoteTotals(
      [
        {
          itemType: 'product',
          productId: validProdId,
          itemName: 'RO Purifier X7',
          quantity: 1,
          unitMrp: 11800,
          discountType: 'amount',
          discountValue: 0,
          gstRate: 18,
        },
      ],
      'Included',
      'amount',
      0,
    );

    assert.equal(res.subtotalAmount, 11800);
    assert.equal(res.discountAmount, 0);
    assert.equal(res.taxableAmount, 10000);
    assert.equal(res.taxAmount, 1800);
    assert.equal(res.grandTotal, 11800);
  });

  it('should compute GST Excluded totals with percentage bill discount', () => {
    const res = computeCreditNoteTotals(
      [
        {
          itemType: 'product',
          productId: validProdId,
          itemName: 'RO Purifier X7',
          quantity: 2,
          unitMrp: 10000,
          discountType: 'amount',
          discountValue: 0,
          gstRate: 18,
        },
      ],
      'Excluded',
      'percent',
      10,
    );

    assert.equal(res.subtotalAmount, 20000);
    assert.equal(res.discountAmount, 2000);
    assert.equal(res.taxableAmount, 18000);
    assert.equal(res.taxAmount, 3240);
    assert.equal(res.grandTotal, 21240);
  });

  it('should validate create payload and reject missing customer name or empty items', () => {
    const ok = creditNotesSchemas.create.safeParse({
      customerId: validCustomerId,
      customerName: 'Acme Corp',
      customerPhone: '+91 98450 12345',
      reason: 'Advance received',
      status: 'Issued',
      gstOption: 'Included',
      billDiscountType: 'amount',
      billDiscountValue: 0,
      creditAmount: 5000,
      paymentModeId: validPayModeId,
      paymentMode: 'UPI',
      items: [
        {
          itemType: 'product',
          productId: validProdId,
          itemName: 'RO Purifier X7',
          quantity: 1,
          unitMrp: 15000,
          gstRate: 18,
        },
      ],
    });
    assert.equal(ok.success, true);

    const bad = creditNotesSchemas.create.safeParse({
      customerName: '',
      reason: 'Advance received',
      creditAmount: 100,
      items: [],
    });
    assert.equal(bad.success, false);
  });

  it('should validate convertToInvoice payment collection and reject negative amount', () => {
    const ok = creditNotesSchemas.convertToInvoice.safeParse({
      additionalPaymentAmount: 5000,
      additionalPaymentModeId: validPayModeId,
      additionalPaymentMode: 'UPI',
      additionalPaymentDate: '2026-11-26',
      additionalReferenceNo: 'UTR-12345',
      dueDate: '2026-12-03',
      dueNote: 'Remaining balance promise',
      notes: 'Converted with partial collection',
    });
    assert.equal(ok.success, true);

    const negative = creditNotesSchemas.convertToInvoice.safeParse({
      additionalPaymentAmount: -100,
    });
    assert.equal(negative.success, false);
  });

  it('should support Option B Direct Amount Credit Notes without items and reject Option A without items', () => {
    const directOk = creditNotesSchemas.create.safeParse({
      noteType: 'direct',
      customerId: validCustomerId,
      customerName: 'Acme Corp',
      reason: 'Advance received',
      description: 'General advance for future orders',
      status: 'Issued',
      creditAmount: 500,
      paymentMode: 'UPI',
      items: [],
    });
    assert.equal(directOk.success, true);

    const directZero = creditNotesSchemas.create.safeParse({
      noteType: 'direct',
      customerId: validCustomerId,
      customerName: 'Acme Corp',
      reason: 'Advance received',
      status: 'Issued',
      creditAmount: 0,
      items: [],
    });
    assert.equal(directZero.success, false);

    const productEmpty = creditNotesSchemas.create.safeParse({
      noteType: 'product',
      customerId: validCustomerId,
      customerName: 'Acme Corp',
      reason: 'Booking advance',
      status: 'Issued',
      creditAmount: 500,
      items: [],
    });
    assert.equal(productEmpty.success, false);
  });

  it('should validate credit note refund payloads and reject zero/negative requests', () => {
    const validRefund = creditNotesSchemas.refund.safeParse({
      requestedAmount: 120,
      refundAmount: 20,
      retainRemainingAsAdvance: true,
      paymentMode: 'UPI',
      referenceNo: 'UPI-REF-20',
    });
    assert.equal(validRefund.success, true);

    const zeroRefund = creditNotesSchemas.refund.safeParse({
      requestedAmount: 120,
      refundAmount: 0,
      retainRemainingAsAdvance: false,
      paymentMode: 'Cash',
    });
    assert.equal(zeroRefund.success, false);
  });

  it('keeps canonical SQL files and runtime db.ts bootstrap in sync without duplicate inline DDL', () => {
    const repoRoot = path.resolve(__dirname, '../../../');
    const cnSql = fs.readFileSync(path.join(repoRoot, 'credit_notes.sql'), 'utf8');
    const rfdSql = fs.readFileSync(path.join(repoRoot, 'customer_refunds.sql'), 'utf8');
    const pgSql = fs.readFileSync(path.join(repoRoot, 'POSTGRES_DB.sql'), 'utf8');
    const dbSql = fs.readFileSync(path.join(repoRoot, 'db.sql'), 'utf8');
    const dbTs = fs.readFileSync(path.join(repoRoot, 'src/config/db.ts'), 'utf8');

    for (const content of [cnSql, pgSql, dbSql]) {
      assert.match(content, /chk_cn_remaining_invariant/);
      assert.match(content, /'Refund Issued'/);
      assert.match(content, /IF NOT \(has_current_status AND has_remaining_inv\)/);
    }

    for (const content of [rfdSql, pgSql, dbSql]) {
      assert.match(content, /fk_customer_refunds_customer FOREIGN KEY \(customer_id\)\s+REFERENCES customers \(customer_id\) ON DELETE SET NULL/);
      assert.match(content, /uq_customer_refunds_idempotency/);
    }

    assert.doesNotMatch(dbTs, /CREATE TABLE IF NOT EXISTS credit_notes/);
    assert.doesNotMatch(dbTs, /CREATE TABLE IF NOT EXISTS customer_refunds/);
    assert.match(dbTs, /'credit_notes\.sql'/);
    assert.match(dbTs, /'customer_refunds\.sql'/);
  });
});
