import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CollectPaymentSchema,
  RefundCustomerAdvanceSchema,
  ReversePaymentSchema,
} from './payments.schema';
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
});
