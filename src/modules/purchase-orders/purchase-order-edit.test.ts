import 'reflect-metadata';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertWithinEditWindow, EDIT_WINDOW_SECONDS } from '../../utils/edit-window';
import { updateSalesOrderSchema } from '../sales-orders/sales-orders.schema';
import { updatePurchaseOrderSchema } from './purchase-orders.schema';
import { SalesOrderService } from '../sales-orders/sales-order.service';
import { PurchaseOrderService } from './purchase-order.service';

describe('ERP Edit Window Governance (30-day policy)', () => {
  it('allows editing records within the 30-day window', () => {
    const now = 1_750_000_000;
    const recent = now - 5 * 24 * 60 * 60;
    assert.doesNotThrow(() =>
      assertWithinEditWindow('SalesOrders.update', recent, 'Completed sales invoices', now),
    );
  });

  it('rejects editing finalized records older than 30 days', () => {
    const now = 1_750_000_000;
    const old = now - (EDIT_WINDOW_SECONDS + 60);
    assert.throws(
      () => assertWithinEditWindow('PurchaseOrders.update', old, 'Completed purchase orders', now),
      /Completed purchase orders older than 30 days are locked/,
    );
  });

  it('normalizes millisecond timestamps when checking the 30-day window', () => {
    const now = 1_750_000_000;
    const oldMs = (now - (EDIT_WINDOW_SECONDS + 120)) * 1000;
    assert.throws(
      () => assertWithinEditWindow('Expenses.update', oldMs, 'Expenses', now),
      /Expenses older than 30 days are locked/,
    );
  });
});

describe('Invoice & PO Edit Payment Reconciliation', () => {
  const modeId = '11111111-1111-4111-8111-111111111111';
  const orgId = '22222222-2222-4222-8222-222222222222';
  const userId = '33333333-3333-4333-8333-333333333333';
  const orderId = '44444444-4444-4444-8444-444444444444';

  it('accepts empty and partial payments arrays in updateSalesOrderSchema & updatePurchaseOrderSchema', () => {
    assert.doesNotThrow(() => updateSalesOrderSchema.parse({ payments: [] }));
    assert.doesNotThrow(() =>
      updateSalesOrderSchema.parse({
        grandTotal: 1800,
        payments: [{ paymentModeId: modeId, amount: 1000, paymentDate: 1_750_000_000 }],
      }),
    );
    assert.doesNotThrow(() => updatePurchaseOrderSchema.parse({ payments: [] }));
    assert.doesNotThrow(() =>
      updatePurchaseOrderSchema.parse({
        grandTotal: 1800,
        payments: [{ paymentModeId: modeId, amount: 1000, paymentDate: 1_750_000_000 }],
      }),
    );
  });

  it('passes replacement payments and validates against new payments in SalesOrderService.update', async () => {
    let capturedPayments: unknown = null;
    const now = Math.floor(Date.now() / 1000);
    let currentGrandTotal = 1800;
    let currentAmountPaid = 1800;
    const fakeRepo = {
      findById: async () => ({
        salesOrderId: orderId,
        code: 'INV00001',
        customerId: null,
        customerName: 'Test Customer',
        customerPhone: null,
        customerGstin: null,
        orderDate: now,
        grossAmount: currentGrandTotal,
        discountAmount: 0,
        taxableAmount: currentGrandTotal,
        taxAmount: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        otherCharges: 0,
        roundOff: 0,
        grandTotal: currentGrandTotal,
        amountPaid: currentAmountPaid,
        balanceDue: currentGrandTotal - currentAmountPaid,
        status: 'Completed',
        completedDate: now,
        notes: null,
        createdDate: now,
        updatedDate: now,
        isDeleted: false,
      }),
      findPaymentModes: async () =>
        new Map([[modeId, { paymentModeId: modeId, name: 'Cash', paymentType: 'cash', isActive: true }]]),
      findItems: async () => [],
      findPayments: async () => [],
      findReturns: async () => [],
      getReturnedQuantitiesByOrderItem: async () => new Map(),
      update: async (
        _orgId: string,
        _userId: string,
        _now: number,
        _id: string,
        patch: { grandTotal?: number },
        _items: unknown,
        payments: Array<{ amount: number }> | null,
      ) => {
        capturedPayments = payments;
        if (patch.grandTotal !== undefined) currentGrandTotal = patch.grandTotal;
        if (payments !== null) {
          currentAmountPaid = payments.reduce((sum, p) => sum + p.amount, 0);
        }
        return true;
      },
    };

    const service = new SalesOrderService(fakeRepo as never);
    // Simultaneous reduction: 1800 paid -> 1200 total, 1000 paid
    const res = await service.update(
      orderId,
      {
        grandTotal: 1200,
        payments: [{ paymentModeId: modeId, amount: 1000, paymentDate: now }],
      },
      orgId,
      userId,
    );
    assert.equal(res.amountPaid, 1000);
    assert.equal(res.balanceDue, 200);
    assert.deepEqual(capturedPayments, [{ paymentModeId: modeId, amount: 1000, paymentDate: now }]);

    await assert.rejects(
      () =>
        service.update(
          orderId,
          {
            grandTotal: 900,
            payments: [{ paymentModeId: modeId, amount: 1000, paymentDate: now }],
          },
          orgId,
          userId,
        ),
      /Total payments cannot exceed the sales order grand total/,
    );
  });

  it('passes replacement payments and validates against new payments in PurchaseOrderService.update', async () => {
    let capturedPayments: unknown = null;
    const now = Math.floor(Date.now() / 1000);
    let currentAmountPaid = 1800;
    const fakeRepo = {
      findById: async () => ({
        purchaseOrderId: orderId,
        code: 'PO00001',
        supplierId: null,
        supplierName: 'Test Supplier',
        supplierPhone: null,
        supplierGstin: null,
        poDate: now,
        grossAmount: 1800,
        discountAmount: 0,
        taxableAmount: 1800,
        taxAmount: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        otherCharges: 0,
        roundOff: 0,
        grandTotal: 1800,
        amountPaid: currentAmountPaid,
        balanceDue: 1800 - currentAmountPaid,
        status: 'Completed',
        completedDate: now,
        notes: null,
        createdDate: now,
        updatedDate: now,
        isDeleted: false,
      }),
      findPaymentModes: async () =>
        new Map([[modeId, { paymentModeId: modeId, name: 'Cash', paymentType: 'cash', isActive: true }]]),
      findItems: async () => [],
      findPayments: async () => [],
      update: async (
        _orgId: string,
        _userId: string,
        _now: number,
        _id: string,
        _patch: unknown,
        _items: unknown,
        payments: Array<{ amount: number }> | null,
      ) => {
        capturedPayments = payments;
        if (payments !== null) {
          currentAmountPaid = payments.reduce((sum, p) => sum + p.amount, 0);
        }
        return true;
      },
    };

    const service = new PurchaseOrderService(fakeRepo as never);
    const res = await service.update(
      orderId,
      { payments: [] },
      orgId,
      userId,
    );
    assert.equal(res.amountPaid, 0);
    assert.equal(res.balanceDue, 1800);
    assert.deepEqual(capturedPayments, []);
  });
});
