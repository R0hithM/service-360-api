import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { workQueueSchemas } from './service-work-queue.schema';
import {
  deriveEffectivePaymentStatus,
  enrichWorkQueueRow,
  formatOverdueLabel,
  isPendingApprovalItem,
  isPendingListItem,
  parseSlotEndIstSec,
} from './service-work-queue.service';

describe('Service Calls Work-Queue Module', () => {
  it('parses scheduled slot end times in IST and formats overdue labels', () => {
    const slotEnd = parseSlotEndIstSec('2026-12-10', 'Morning (09:00 - 12:00)');
    const expected = Math.floor(new Date('2026-12-10T12:00:00+05:30').getTime() / 1000);
    assert.equal(slotEnd, expected);

    assert.equal(formatOverdueLabel(1), '1 hour overdue');
    assert.equal(formatOverdueLabel(5), '5 hours overdue');
    assert.equal(formatOverdueLabel(30), '1 day overdue');
    assert.equal(formatOverdueLabel(72), '3 days overdue');
  });

  it('derives paymentStatus and settlement delay accurately', () => {
    assert.equal(deriveEffectivePaymentStatus('assigned', null, 500, 0, 0, 0), 'not_applicable');
    assert.equal(deriveEffectivePaymentStatus('work_completed', null, 500, 0, 0, 0), 'customer_unpaid');
    assert.equal(deriveEffectivePaymentStatus('work_completed', null, 0, 1200, 0, 0), 'with_technician');
    assert.equal(deriveEffectivePaymentStatus('work_completed', null, 0, 1200, 1200, 1200), 'settled');

    const nowSec = Math.floor(new Date('2026-12-11T15:00:00+05:30').getTime() / 1000);
    const completed3DaysAgo = nowSec - 3 * 86400;

    const enriched = enrichWorkQueueRow(
      {
        id: '00000000-0000-4000-8000-000000000001',
        srNumber: 'SRV1001',
        customerId: '00000000-0000-4000-8000-000000000002',
        customerName: 'Acme Corp',
        customerPhone: '9876543210',
        serviceCategory: 'Repair',
        warrantyType: 'Paid Service',
        equipment: 'RO Purifier',
        priority: 'High',
        scheduledDate: '2026-12-08',
        scheduledSlot: 'Morning (09:00 - 12:00)',
        technicianId: '00000000-0000-4000-8000-000000000003',
        technicianName: 'Ravi',
        status: 'Completed',
        paymentStatus: 'with_technician',
        approvalStatus: 'pending',
        city: 'Bengaluru',
        pin: '560001',
        serviceLocation: 'MG Road',
        totalCharges: 1500,
        amountDue: 0,
        amountCollected: 1500,
        directOfficeAmount: 0,
        cashHandedOver: 0,
        officeVerifiedCash: 0,
        cashShortfall: 0,
        paymentMode: 'Cash',
        collectedAt: completed3DaysAgo,
        settledAt: null,
        receivedBy: null,
        approvedAt: null,
        approvedBy: null,
        completedDate: '2026-12-08',
        completionNotes: 'Replaced membrane',
        closureTimestamp: completed3DaysAgo,
        cancellationReason: null,
        cancelledBy: null,
        createdDate: completed3DaysAgo - 3600,
      },
      nowSec,
      '2026-12-11',
      2,
    );

    assert.equal(enriched.workStatus, 'work_completed');
    assert.equal(enriched.paymentStatus, 'with_technician');
    assert.equal(enriched.overdue, false);
    assert.equal(enriched.settlementDelayDays, 3);
    assert.equal(enriched.isSettlementDelayed, true);
  });

  it('validates work-queue query tabs and bulk payloads', () => {
    const q = workQueueSchemas.query.parse({
      tab: 'pending_payment',
      priority: 'High,Critical',
      settlementDelayOverLimit: 'true',
    });
    assert.equal(q.tab, 'pending_payment');
    assert.deepEqual(q.priority, ['High', 'Critical']);
    assert.equal(q.settlementDelayOverLimit, true);

    assert.throws(() =>
      workQueueSchemas.markReceived.parse({ serviceRequestIds: [] }),
    );
  });

  it('routes ₹0 AMC/Warranty completions into Pending Approval until approved', () => {
    assert.equal(
      deriveEffectivePaymentStatus('work_completed', null, 0, 0, 0, 0, 'pending', 0),
      'awaiting_approval',
    );
    assert.equal(
      isPendingApprovalItem({
        workStatus: 'work_completed',
        approvalStatus: 'pending',
        paymentStatus: 'awaiting_approval',
      }),
      true,
    );
    assert.equal(
      isPendingApprovalItem({
        workStatus: 'work_completed',
        approvalStatus: 'approved',
        paymentStatus: 'not_applicable',
      }),
      false,
    );

    const parsedApprove = workQueueSchemas.approve.parse({
      serviceRequestId: '00000000-0000-4000-8000-000000000001',
      collectionChannel: 'direct_office',
      directOfficeAmount: 1000,
      directOfficeMode: 'UPI',
      directOfficeRef: 'UTR123',
      nextServiceDate: '2026-06-01',
    });
    assert.equal(parsedApprove.directOfficeAmount, 1000);
    assert.equal(parsedApprove.nextServiceDate, '2026-06-01');

    assert.throws(() =>
      workQueueSchemas.approve.parse({
        serviceRequestId: '00000000-0000-4000-8000-000000000001',
        collectionChannel: 'direct_office',
      }),
    );

    const parsedReject = workQueueSchemas.reject.parse({
      serviceRequestId: '00000000-0000-4000-8000-000000000001',
      reason: 'Customer reported filter still leaking',
    });
    assert.equal(parsedReject.reason, 'Customer reported filter still leaking');
  });

  it('classifies approval and settlement states across awaiting_approval, with_technician, customer_unpaid, direct_office, and settled', () => {
    assert.equal(deriveEffectivePaymentStatus('work_completed', 'awaiting_approval', 0, 0, 0, 0), 'awaiting_approval');
    assert.equal(deriveEffectivePaymentStatus('work_completed', 'direct_office', 0, 0, 0, 0), 'direct_office');
    assert.equal(deriveEffectivePaymentStatus('work_completed', 'customer_unpaid', 500, 500, 0, 0), 'customer_unpaid');
    assert.equal(deriveEffectivePaymentStatus('work_completed', 'with_technician', 0, 500, 200, 200), 'with_technician');
    assert.equal(deriveEffectivePaymentStatus('work_completed', 'settled', 0, 500, 500, 500), 'settled');

    assert.equal(isPendingApprovalItem({ workStatus: 'work_completed', approvalStatus: 'pending', paymentStatus: 'awaiting_approval' }), true);
    assert.equal(isPendingApprovalItem({ workStatus: 'work_completed', approvalStatus: 'pending', paymentStatus: 'with_technician' }), true);
    assert.equal(isPendingApprovalItem({ workStatus: 'work_completed', approvalStatus: 'pending', paymentStatus: 'customer_unpaid' }), true);
    assert.equal(isPendingApprovalItem({ workStatus: 'work_completed', approvalStatus: 'pending', paymentStatus: 'direct_office' }), true);
    assert.equal(isPendingApprovalItem({ workStatus: 'work_completed', approvalStatus: 'approved', paymentStatus: 'settled' }), false);
    assert.equal(isPendingApprovalItem({ workStatus: 'assigned', approvalStatus: 'pending', paymentStatus: 'not_applicable' }), false);
  });

  it('keeps same-day <1 day overdue calls in Assigned and moves >=1 day overdue calls to Pending List', () => {
    assert.equal(
      isPendingListItem(
        { workStatus: 'assigned', overdue: true, overdueHours: 1, scheduledDate: '2026-12-13' },
        '2026-12-13',
      ),
      false,
    );
    assert.equal(
      isPendingListItem(
        { workStatus: 'assigned', overdue: true, overdueHours: 24, scheduledDate: '2026-12-12' },
        '2026-12-13',
      ),
      true,
    );
    assert.equal(
      isPendingListItem(
        { workStatus: 'unassigned', overdue: false, overdueHours: 0, scheduledDate: '2026-12-14' },
        '2026-12-13',
      ),
      true,
    );
  });
});
