import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { dbConfig } from '../../config/db';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import {
  computeHandoverAmounts,
  formatHandoverSplitNote,
  parseHandoverSplitFromNotes,
  stripHandoverSplitPrefix,
} from '../../utils/handover.utils';
import { StaffCashSubmissionsService } from './staff-cash-submissions.service';

describe('Handover Utils & Staff Cash Submissions - Unit Tests', () => {
  it('parses valid Cash/UPI split notes and safely handles malformed, missing, or over-total notes', () => {
    assert.deepEqual(
      parseHandoverSplitFromNotes('Handover Split: Cash=3000|UPI=333 • Initial on-site payment', 3333),
      [
        { channel: 'Cash', amount: 3000 },
        { channel: 'UPI', amount: 333 },
      ],
    );

    // Clamps when encoded split exceeds totalAmount
    assert.deepEqual(
      parseHandoverSplitFromNotes('Handover Split: Cash=4000|UPI=500 • Note', 3000),
      [
        { channel: 'Cash', amount: 2500 },
        { channel: 'UPI', amount: 500 },
      ],
    );

    assert.equal(parseHandoverSplitFromNotes('Initial on-site payment for Service SR-1'), null);
    assert.equal(parseHandoverSplitFromNotes('Handover Split: Cash=abc|UPI=100'), null);
    assert.equal(parseHandoverSplitFromNotes(null), null);
  });

  it('formats and strips handover split prefixes idempotently', () => {
    const first = formatHandoverSplitNote(3000, 333, 'Initial on-site payment');
    assert.equal(first, 'Handover Split: Cash=3000|UPI=333 • Initial on-site payment');

    const updated = formatHandoverSplitNote(2500, 833, first);
    assert.equal(updated, 'Handover Split: Cash=2500|UPI=833 • Initial on-site payment');
    assert.equal(stripHandoverSplitPrefix(updated), 'Initial on-site payment');

    // Only one channel positive -> strips prefix cleanly
    assert.equal(formatHandoverSplitNote(0, 3333, updated), 'Initial on-site payment');
  });

  it('computes paise-safe handover amounts consistently for Cash and non-Cash requests', () => {
    const cashPending = computeHandoverAmounts({
      customerPaidAmount: 3333,
      officeVerifiedCash: 1000,
      cashHandedOver: 1000,
      cashShortfall: 2333,
      paymentMode: 'Cash',
    });
    assert.deepEqual(cashPending, {
      collectedPaise: 333300,
      submittedPaise: 100000,
      pendingPaise: 233300,
    });

    const upiDirect = computeHandoverAmounts({
      customerPaidAmount: 1500,
      officeVerifiedCash: 0,
      cashHandedOver: 0,
      cashShortfall: 0,
      paymentMode: 'Direct Company UPI / QR',
    });
    assert.deepEqual(upiDirect, {
      collectedPaise: 150000,
      submittedPaise: 0,
      pendingPaise: 0,
    });
  });

  it('rejects cross-technician, duplicate, and over-allocated explicit allocations in settleForStaff', async () => {
    const pendingSr = {
      serviceRequestId: '11111111-1111-4111-8111-111111111111',
      organizationId: 'org-1',
      requestNumber: 'SR-10001',
      technicianId: 'staff-1',
      status: 'Completed',
      paymentMode: 'Cash',
      customerPaidAmount: 1000,
      officeVerifiedCash: 0,
      cashHandedOver: 0,
      cashShortfall: 1000,
      closureTimestamp: 1700000000,
      createdDate: 1700000000,
    } as unknown as CustomerServiceRequest;

    const fakeManager = {
      getRepository(entity: unknown) {
        if (entity === CustomerServiceRequest) {
          return {
            async find() {
              return [pendingSr];
            },
            async save(row: CustomerServiceRequest) {
              return row;
            },
          };
        }
        return {
          async findOne() {
            return null;
          },
          async find() {
            return [];
          },
          async save(row: unknown) {
            return row;
          },
        };
      },
    };

    const txMock = mock.method(
      dbConfig,
      'transaction',
      async (cb: (m: typeof fakeManager) => Promise<unknown>) => cb(fakeManager),
    );

    try {
      // 1. Cross-technician / non-pending ID
      await assert.rejects(
        () =>
          StaffCashSubmissionsService.settleForStaff('org-1', 'staff-1', {
            submittedCash: 500,
            submittedUpi: 0,
            allocations: [
              { serviceRequestId: '22222222-2222-4222-8222-222222222222', amount: 500 },
            ],
          }),
        /not pending or does not belong to this staff member/i,
      );

      // 2. Duplicate allocation ID
      await assert.rejects(
        () =>
          StaffCashSubmissionsService.settleForStaff('org-1', 'staff-1', {
            submittedCash: 500,
            submittedUpi: 0,
            allocations: [
              { serviceRequestId: '11111111-1111-4111-8111-111111111111', amount: 250 },
              { serviceRequestId: '11111111-1111-4111-8111-111111111111', amount: 250 },
            ],
          }),
        /Duplicate allocation/i,
      );

      // 3. Over-allocation
      await assert.rejects(
        () =>
          StaffCashSubmissionsService.settleForStaff('org-1', 'staff-1', {
            submittedCash: 1500,
            submittedUpi: 0,
          }),
        /exceeds total pending amount/i,
      );
    } finally {
      txMock.mock.restore();
    }
  });

  it('settles partial and repeated FIFO payouts and updates InvoicePayment Cash/UPI split notes', async () => {
    const sr1 = {
      serviceRequestId: '11111111-1111-4111-8111-111111111111',
      organizationId: 'org-1',
      requestNumber: 'SR-10001',
      invoiceId: 'inv-1',
      technicianId: 'staff-1',
      status: 'Completed',
      paymentMode: 'Cash',
      customerPaidAmount: 1000,
      officeVerifiedCash: 0,
      cashHandedOver: 0,
      cashShortfall: 1000,
      shortfallReason: 'Pending Next-Day Office Deposit',
      shortfallSettlementNotes: null,
      closureTimestamp: 1700000000,
      createdDate: 1700000000,
    } as unknown as CustomerServiceRequest;

    const inv1 = {
      invoiceId: 'inv-1',
      organizationId: 'org-1',
      invoiceNumber: 'MB-10001',
      isDeleted: false,
    } as unknown as Invoice;

    const ip1 = {
      paymentId: 'ip-1',
      organizationId: 'org-1',
      invoiceId: 'inv-1',
      paymentMode: 'Cash',
      amount: 1000,
      paymentSource: 'service_closure',
      isReversed: false,
      notes: 'Initial on-site payment for Service SR-10001',
    } as unknown as InvoicePayment;

    const fakeManager = {
      getRepository(entity: unknown) {
        if (entity === CustomerServiceRequest) {
          return {
            async find() {
              return [sr1];
            },
            async save(row: CustomerServiceRequest) {
              return row;
            },
          };
        }
        if (entity === Invoice) {
          return {
            async findOne() {
              return inv1;
            },
          };
        }
        if (entity === InvoicePayment) {
          return {
            async find() {
              return [ip1];
            },
            async save(row: InvoicePayment) {
              return row;
            },
          };
        }
        throw new Error('Unexpected repository');
      },
    };

    const txMock = mock.method(
      dbConfig,
      'transaction',
      async (cb: (m: typeof fakeManager) => Promise<unknown>) => cb(fakeManager),
    );

    try {
      // Partial settlement via UPI (₹400 UPI)
      const first = await StaffCashSubmissionsService.settleForStaff('org-1', 'staff-1', {
        submittedCash: 0,
        submittedUpi: 400,
        shortfallReason: 'Remaining tomorrow',
        settlementNotes: 'Part 1',
      });
      assert.equal(first.settledCount, 1);
      assert.equal(first.settledAmount, 400);
      assert.equal(sr1.officeVerifiedCash, 400);
      assert.equal(sr1.cashShortfall, 600);
      assert.equal(sr1.shortfallReason, 'Remaining tomorrow');
      assert.equal(ip1.paymentMode, 'Cash + UPI');
      assert.equal(
        ip1.notes,
        'Handover Split: Cash=600|UPI=400 • Initial on-site payment for Service SR-10001',
      );

      // Final settlement via Cash (₹600 Cash)
      const second = await StaffCashSubmissionsService.settleForStaff('org-1', 'staff-1', {
        submittedCash: 600,
        submittedUpi: 0,
        settlementNotes: 'Final cash',
      });
      assert.equal(second.settledAmount, 600);
      assert.equal(sr1.officeVerifiedCash, 1000);
      assert.equal(sr1.cashShortfall, 0);
      assert.equal(sr1.shortfallReason, null);
    } finally {
      txMock.mock.restore();
    }
  });
});
