import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { workQueueSchemas } from './service-work-queue.schema';
import {
  ServiceWorkQueueService,
  deriveEffectivePaymentStatus,
  enrichWorkQueueRow,
  formatOverdueLabel,
  isPendingApprovalItem,
  isPendingListItem,
  parseSlotEndIstSec,
} from './service-work-queue.service';
import type { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import type { EntityManager } from 'typeorm';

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

  it('completes next amc_service_visits row and syncs contract completedVisits idempotently', async () => {
    const visits: Array<Record<string, unknown>> = [
      {
        amcServiceVisitId: 'v-1',
        organizationId: 'org-1',
        amcContractId: 'c-1',
        customerProductId: 'cp-1',
        sequenceNumber: 1,
        scheduledDate: '2026-03-01',
        status: 'Upcoming',
        serviceRequestId: null,
        isDeleted: false,
      },
      {
        amcServiceVisitId: 'v-2',
        organizationId: 'org-1',
        amcContractId: 'c-1',
        customerProductId: 'cp-1',
        sequenceNumber: 2,
        scheduledDate: '2026-06-01',
        status: 'Upcoming',
        serviceRequestId: null,
        isDeleted: false,
      },
    ];
    const contract: Record<string, unknown> = {
      amcContractId: 'c-1',
      organizationId: 'org-1',
      customerProductId: 'cp-1',
      status: 'Active',
      completedVisits: 0,
      nextServiceDate: '2026-03-01',
      isDeleted: false,
    };

    const visitRepo = {
      async findOne({ where }: { where: Record<string, unknown> }) {
        if (where.serviceRequestId && typeof where.serviceRequestId === 'string') {
          return visits.find((v) => v.serviceRequestId === where.serviceRequestId) ?? null;
        }
        return visits.find((v) => v.serviceRequestId === null && v.status !== 'Completed') ?? null;
      },
      async save(v: Record<string, unknown>) {
        return v;
      },
      async count() {
        return visits.filter((v) => v.status === 'Completed').length;
      },
    };

    const contractRepo = {
      async findOne() {
        return contract;
      },
      createQueryBuilder() {
        const qb = {
          where: () => qb,
          andWhere: () => qb,
          orderBy: () => qb,
          addOrderBy: () => qb,
          getOne: async () => contract,
        };
        return qb;
      },
      async save(c: Record<string, unknown>) {
        return c;
      },
    };

    const manager = {
      getRepository(entity: { name?: string }) {
        return entity?.name === 'AmcServiceVisit' ? visitRepo : contractRepo;
      },
    } as unknown as EntityManager;

    const sr = {
      serviceRequestId: 'sr-1',
      requestNumber: 'SR-10001',
      customerProductId: 'cp-1',
      completedDate: '2026-03-05',
      scheduledDate: '2026-03-05',
      completedBy: 'Ravi',
      completionNotes: 'AMC checkup done',
      invoiceId: null,
      manualBillNumber: null,
    } as unknown as CustomerServiceRequest;

    await ServiceWorkQueueService.completeNextAmcVisitAndSyncContract(manager, {
      organizationId: 'org-1',
      row: sr,
      nextServiceDate: '2026-06-05',
      completedByFallback: 'Office',
      actorUserId: 'u-1',
      now: 1700000000,
    });

    assert.equal(visits[0].status, 'Completed');
    assert.equal(visits[0].serviceRequestId, 'sr-1');
    assert.equal(visits[1].status, 'Upcoming');
    assert.equal(contract.completedVisits, 1);
    assert.equal(contract.nextServiceDate, '2026-06-05');

    // Re-running approval for the same service request must NOT complete visit #2
    await ServiceWorkQueueService.completeNextAmcVisitAndSyncContract(manager, {
      organizationId: 'org-1',
      row: sr,
      nextServiceDate: '2026-06-05',
      completedByFallback: 'Office',
      actorUserId: 'u-1',
      now: 1700000001,
    });

    assert.equal(visits[1].status, 'Upcoming');
    assert.equal(contract.completedVisits, 1);
  });

  it('creates a Completed amc_service_visits row when contract has no pre-generated visits', async () => {
    const visits: Array<Record<string, unknown>> = [];
    const contract: Record<string, unknown> = {
      amcContractId: 'c-2',
      contractNumber: 'AMC-2026-3140',
      organizationId: 'org-1',
      customerProductId: 'cp-2',
      status: 'Active',
      completedVisits: 0,
      nextServiceDate: '2026-12-29',
      isDeleted: false,
    };

    const visitRepo = {
      async findOne({ where }: { where: Record<string, unknown> }) {
        if (where.serviceRequestId && typeof where.serviceRequestId === 'string') {
          return visits.find((v) => v.serviceRequestId === where.serviceRequestId) ?? null;
        }
        return null;
      },
      async find() {
        return visits;
      },
      create(data: Record<string, unknown>) {
        return { ...data };
      },
      async save(v: Record<string, unknown>) {
        visits.push(v);
        return v;
      },
      async count() {
        return visits.filter((v) => v.status === 'Completed').length;
      },
    };

    const contractRepo = {
      async findOne() {
        return contract;
      },
      createQueryBuilder() {
        const qb = {
          where: () => qb,
          andWhere: () => qb,
          orderBy: () => qb,
          addOrderBy: () => qb,
          getOne: async () => contract,
        };
        return qb;
      },
      async save(c: Record<string, unknown>) {
        return c;
      },
    };

    const manager = {
      getRepository(entity: { name?: string }) {
        return entity?.name === 'AmcServiceVisit' ? visitRepo : contractRepo;
      },
    } as unknown as EntityManager;

    const sr = {
      serviceRequestId: 'sr-2',
      requestNumber: 'SR-10006',
      customerId: 'cust-1',
      customerProductId: 'cp-2',
      serviceCategory: 'General service',
      completedDate: '2026-12-29',
      scheduledDate: '2026-12-29',
      completedBy: 'Ravi',
      completionNotes: 'AMC done',
      invoiceId: null,
      manualBillNumber: null,
      technicianId: null,
      technicianName: 'Ravi',
      startedDate: null,
    } as unknown as CustomerServiceRequest;

    await ServiceWorkQueueService.completeNextAmcVisitAndSyncContract(manager, {
      organizationId: 'org-1',
      row: sr,
      nextServiceDate: '2027-01-28',
      completedByFallback: 'Office',
      actorUserId: 'u-1',
      now: 1700000000,
    });

    assert.equal(visits.length, 1);
    assert.equal(visits[0].status, 'Completed');
    assert.equal(visits[0].visitNumber, 'AMC-2026-3140-V1');
    assert.equal(visits[0].serviceRequestId, 'sr-2');
    assert.equal(contract.completedVisits, 1);
    assert.equal(contract.nextServiceDate, '2027-01-28');

    // Idempotent on repeat call
    await ServiceWorkQueueService.completeNextAmcVisitAndSyncContract(manager, {
      organizationId: 'org-1',
      row: sr,
      nextServiceDate: '2027-01-28',
      completedByFallback: 'Office',
      actorUserId: 'u-1',
      now: 1700000001,
    });

    assert.equal(visits.length, 1);
    assert.equal(contract.completedVisits, 1);
  });

  it('completes next customer_warranty_services row idempotently', async () => {
    const visits: Array<Record<string, unknown>> = [
      {
        customerWarrantyServiceId: 'w-1',
        organizationId: 'org-1',
        customerProductId: 'cp-w1',
        sequenceNumber: 1,
        scheduledDate: '2026-04-01',
        status: 'Upcoming',
        serviceRequestId: null,
        isDeleted: false,
      },
      {
        customerWarrantyServiceId: 'w-2',
        organizationId: 'org-1',
        customerProductId: 'cp-w1',
        sequenceNumber: 2,
        scheduledDate: '2026-08-01',
        status: 'Upcoming',
        serviceRequestId: null,
        isDeleted: false,
      },
    ];

    const cwsRepo = {
      async findOne({ where }: { where: Record<string, unknown> }) {
        if (where.serviceRequestId && typeof where.serviceRequestId === 'string') {
          return visits.find((v) => v.serviceRequestId === where.serviceRequestId) ?? null;
        }
        return visits.find((v) => v.serviceRequestId === null && v.status !== 'Completed') ?? null;
      },
      async save(v: Record<string, unknown>) {
        return v;
      },
    };

    const manager = {
      getRepository() {
        return cwsRepo;
      },
    } as unknown as EntityManager;

    const sr = {
      serviceRequestId: 'sr-w1',
      requestNumber: 'SR-10013',
      customerId: 'cust-w1',
      customerProductId: 'cp-w1',
      serviceCategory: 'General service',
      completedDate: '2026-12-29',
      scheduledDate: '2026-12-29',
      completedBy: 'Ravi',
      completionNotes: 'Warranty checkup done',
      invoiceId: null,
      manualBillNumber: null,
    } as unknown as CustomerServiceRequest;

    await ServiceWorkQueueService.completeNextWarrantyVisit(manager, {
      organizationId: 'org-1',
      row: sr,
      completedByFallback: 'Office',
      actorUserId: 'u-1',
      now: 1700000000,
    });

    assert.equal(visits[0].status, 'Completed');
    assert.equal(visits[0].serviceRequestId, 'sr-w1');
    assert.equal(visits[1].status, 'Upcoming');

    await ServiceWorkQueueService.completeNextWarrantyVisit(manager, {
      organizationId: 'org-1',
      row: sr,
      completedByFallback: 'Office',
      actorUserId: 'u-1',
      now: 1700000001,
    });

    assert.equal(visits[1].status, 'Upcoming');
  });

  it('creates a Completed customer_warranty_services row when none are pre-generated', async () => {
    const visits: Array<Record<string, unknown>> = [];

    const cwsRepo = {
      async findOne({ where }: { where: Record<string, unknown> }) {
        if (where.serviceRequestId && typeof where.serviceRequestId === 'string') {
          return visits.find((v) => v.serviceRequestId === where.serviceRequestId) ?? null;
        }
        return null;
      },
      async find() {
        return visits;
      },
      create(data: Record<string, unknown>) {
        return { ...data };
      },
      async save(v: Record<string, unknown>) {
        visits.push(v);
        return v;
      },
    };

    const manager = {
      getRepository() {
        return cwsRepo;
      },
    } as unknown as EntityManager;

    const sr = {
      serviceRequestId: 'sr-w2',
      requestNumber: 'SR-10014',
      customerId: 'cust-w2',
      customerProductId: 'cp-w2',
      serviceCategory: 'General service',
      completedDate: '2026-12-29',
      scheduledDate: '2026-12-29',
      completedBy: 'Ravi',
      completionNotes: 'Warranty done',
      invoiceId: null,
      manualBillNumber: null,
      technicianId: null,
      technicianName: 'Ravi',
      startedDate: null,
    } as unknown as CustomerServiceRequest;

    await ServiceWorkQueueService.completeNextWarrantyVisit(manager, {
      organizationId: 'org-1',
      row: sr,
      completedByFallback: 'Office',
      actorUserId: 'u-1',
      now: 1700000000,
    });

    assert.equal(visits.length, 1);
    assert.equal(visits[0].status, 'Completed');
    assert.equal(visits[0].serviceNumber, 'WS-01');
    assert.equal(visits[0].serviceRequestId, 'sr-w2');

    // Idempotent repeat call
    await ServiceWorkQueueService.completeNextWarrantyVisit(manager, {
      organizationId: 'org-1',
      row: sr,
      completedByFallback: 'Office',
      actorUserId: 'u-1',
      now: 1700000001,
    });

    assert.equal(visits.length, 1);
  });
});
