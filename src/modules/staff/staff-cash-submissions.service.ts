import { In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { Customer } from '../../models/entities/customer';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { StaffCashHandover } from '../../models/entities/staff-cash-handover';
import { fromPaise, toPaise } from '../../utils/currency';
import { unixSeconds } from '../../utils/unix-time';
import {
  computeHandoverAmounts,
  formatHandoverSplitNote,
  parseHandoverSplitFromNotes,
} from '../../utils/handover.utils';

export interface StaffCashSubmissionItemDto {
  serviceRequestId: string;
  requestNumber: string;
  invoiceId: string | null;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  serviceDate: string;
  paymentMode: string;
  invoiceTotal: number;
  collectedAmount: number;
  submittedAmount: number;
  pendingAmount: number;
  status: 'Settled' | 'Partial' | 'Pending';
  shortfallReason: string | null;
  settlementNotes: string | null;
  closureTimestamp: number;
}

export interface StaffCashHandoverRequestDto {
  handoverId: string;
  staffMemberId: string;
  submittedCash: number;
  submittedUpi: number;
  upiReference: string | null;
  notes: string | null;
  status: 'Pending' | 'Approved' | 'Rejected';
  submittedAt: number;
  verifiedAt: number | null;
  rejectionReason: string | null;
}

export interface StaffCashSubmissionsResponseDto {
  staffId: string;
  items: StaffCashSubmissionItemDto[];
  handoverRequests?: StaffCashHandoverRequestDto[];
  summary: {
    totalCollected: number;
    totalSubmitted: number;
    totalPending: number;
    pendingCount: number;
    totalCount: number;
  };
}

export interface SettleStaffCashInput {
  submittedCash: number;
  submittedUpi: number;
  shortfallReason?: string | null;
  settlementNotes?: string | null;
  allocations?: Array<{ serviceRequestId: string; amount: number }>;
}

export class StaffCashSubmissionsService {
  static async listForStaff(
    organizationId: string,
    staffId: string,
  ): Promise<StaffCashSubmissionsResponseDto> {
    const requests = await dbConfig.getRepository(CustomerServiceRequest).find({
      where: {
        organizationId,
        technicianId: staffId,
        status: 'Completed',
        isDeleted: false,
      },
      order: { createdDate: 'DESC' },
    });

    const relevant = requests.filter((sr) => {
      if (sr.approvalStatus === 'pending') return false;
      const { collectedPaise, submittedPaise, pendingPaise } = computeHandoverAmounts(sr);
      return collectedPaise > 0 || submittedPaise > 0 || pendingPaise > 0;
    });

    const handoverRequests = await this.listHandoverRequests(organizationId, staffId);

    if (relevant.length === 0) {
      return {
        staffId,
        items: [],
        handoverRequests,
        summary: {
          totalCollected: 0,
          totalSubmitted: 0,
          totalPending: 0,
          pendingCount: 0,
          totalCount: 0,
        },
      };
    }

    const invoiceIds = Array.from(
      new Set(relevant.map((sr) => sr.invoiceId).filter((id): id is string => Boolean(id))),
    );
    const srIds = relevant.map((sr) => sr.serviceRequestId);
    const customerIds = Array.from(new Set(relevant.map((sr) => sr.customerId)));

    const [invoicesById, invoicesBySrc, customers] = await Promise.all([
      invoiceIds.length > 0
        ? dbConfig.getRepository(Invoice).find({
            where: { organizationId, invoiceId: In(invoiceIds), isDeleted: false },
          })
        : Promise.resolve([]),
      dbConfig.getRepository(Invoice).find({
        where: {
          organizationId,
          sourceType: 'service_booking',
          sourceId: In(srIds),
          isDeleted: false,
        },
      }),
      customerIds.length > 0
        ? dbConfig.getRepository(Customer).find({
            where: { organizationId, customerId: In(customerIds) },
          })
        : Promise.resolve([]),
    ]);

    const invoiceByIdMap = new Map(invoicesById.map((inv) => [inv.invoiceId, inv]));
    const invoiceBySrcMap = new Map(
      invoicesBySrc
        .filter((inv) => Boolean(inv.sourceId))
        .map((inv) => [inv.sourceId as string, inv]),
    );
    const customerMap = new Map(customers.map((c) => [c.customerId, c]));

    let totalCollectedPaise = 0;
    let totalSubmittedPaise = 0;
    let totalPendingPaise = 0;
    let pendingCount = 0;

    const items: StaffCashSubmissionItemDto[] = relevant.map((sr) => {
      const inv =
        (sr.invoiceId ? invoiceByIdMap.get(sr.invoiceId) : undefined) ||
        invoiceBySrcMap.get(sr.serviceRequestId);
      const cust = customerMap.get(sr.customerId);
      const { collectedPaise, submittedPaise, pendingPaise } = computeHandoverAmounts(sr);

      totalCollectedPaise += collectedPaise;
      totalSubmittedPaise += submittedPaise;
      totalPendingPaise += pendingPaise;
      if (pendingPaise > 0) pendingCount += 1;

      const status: StaffCashSubmissionItemDto['status'] =
        pendingPaise === 0 ? 'Settled' : submittedPaise > 0 ? 'Partial' : 'Pending';

      return {
        serviceRequestId: sr.serviceRequestId,
        requestNumber: sr.requestNumber,
        invoiceId: inv?.invoiceId ?? sr.invoiceId ?? null,
        invoiceNumber: inv?.invoiceNumber || sr.manualBillNumber || sr.requestNumber,
        customerId: sr.customerId,
        customerName: inv?.customerName || cust?.name || 'Customer',
        customerPhone: inv?.customerPhone || cust?.phone || null,
        serviceDate: sr.billDate || sr.completedDate || sr.scheduledDate,
        paymentMode: sr.paymentMode || 'Cash',
        invoiceTotal: Number(sr.totalCharges ?? inv?.grandTotal ?? 0),
        collectedAmount: fromPaise(collectedPaise),
        submittedAmount: fromPaise(submittedPaise),
        pendingAmount: fromPaise(pendingPaise),
        status,
        shortfallReason: sr.shortfallReason || null,
        settlementNotes: sr.shortfallSettlementNotes || null,
        closureTimestamp: Number(sr.closureTimestamp || sr.createdDate || 0),
      };
    });

    return {
      staffId,
      items,
      handoverRequests,
      summary: {
        totalCollected: fromPaise(totalCollectedPaise),
        totalSubmitted: fromPaise(totalSubmittedPaise),
        totalPending: fromPaise(totalPendingPaise),
        pendingCount,
        totalCount: items.length,
      },
    };
  }

  static async settleForStaff(
    organizationId: string,
    staffId: string,
    input: SettleStaffCashInput,
    userId?: string,
  ): Promise<{
    settledCount: number;
    settledAmount: number;
    updatedInvoices: Array<{
      serviceRequestId: string;
      requestNumber: string;
      allocatedAmount: number;
      remainingPending: number;
    }>;
  }> {
    const cashPaise = Math.max(0, toPaise(Number(input.submittedCash || 0)));
    const upiPaise = Math.max(0, toPaise(Number(input.submittedUpi || 0)));
    const totalSubmittingPaise = cashPaise + upiPaise;

    if (totalSubmittingPaise <= 0) {
      throw new ApiError(
        'Staff.settleCashSubmissions',
        'Submitted amount (Cash + UPI) must be greater than zero.',
      );
    }

    const now = Math.floor(Date.now() / 1000);
    const modeLabel =
      cashPaise > 0 && upiPaise > 0 ? 'Cash + UPI' : cashPaise > 0 ? 'Cash' : 'UPI';

    return dbConfig.transaction(async (manager) => {
      const srRepo = manager.getRepository(CustomerServiceRequest);
      const candidates = await srRepo.find({
        where: {
          organizationId,
          technicianId: staffId,
          status: 'Completed',
          isDeleted: false,
        },
        order: { createdDate: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });

      const pendingRows = candidates
        .map((sr) => ({ sr, amounts: computeHandoverAmounts(sr) }))
        .filter((entry) => entry.amounts.pendingPaise > 0)
        .sort(
          (a, b) =>
            Number(a.sr.closureTimestamp || a.sr.createdDate || 0) -
            Number(b.sr.closureTimestamp || b.sr.createdDate || 0),
        );

      if (pendingRows.length === 0) {
        throw new ApiError(
          'Staff.settleCashSubmissions',
          'No pending cash submissions found for this field agent.',
        );
      }

      const totalPendingPaise = pendingRows.reduce((sum, e) => sum + e.amounts.pendingPaise, 0);
      if (totalSubmittingPaise > totalPendingPaise) {
        throw new ApiError(
          'Staff.settleCashSubmissions',
          `Submitted amount (₹${fromPaise(totalSubmittingPaise).toFixed(2)}) exceeds total pending amount (₹${fromPaise(totalPendingPaise).toFixed(2)}).`,
        );
      }

      const explicitMap = new Map<string, number>();
      if (input.allocations && input.allocations.length > 0) {
        const pendingById = new Map(pendingRows.map((entry) => [entry.sr.serviceRequestId, entry]));
        let allocSumPaise = 0;
        for (const alloc of input.allocations) {
          if (explicitMap.has(alloc.serviceRequestId)) {
            throw new ApiError(
              'Staff.settleCashSubmissions',
              `Duplicate allocation for service request ${alloc.serviceRequestId}.`,
            );
          }
          const targetRow = pendingById.get(alloc.serviceRequestId);
          if (!targetRow) {
            throw new ApiError(
              'Staff.settleCashSubmissions',
              `Service request ${alloc.serviceRequestId} is not pending or does not belong to this staff member.`,
            );
          }
          const p = Math.max(0, toPaise(Number(alloc.amount || 0)));
          if (p <= 0) {
            throw new ApiError(
              'Staff.settleCashSubmissions',
              'Each allocation amount must be greater than zero.',
            );
          }
          if (p > targetRow.amounts.pendingPaise) {
            throw new ApiError(
              'Staff.settleCashSubmissions',
              `Allocation amount (₹${fromPaise(p).toFixed(2)}) exceeds pending balance (₹${fromPaise(targetRow.amounts.pendingPaise).toFixed(2)}) for ${targetRow.sr.requestNumber}.`,
            );
          }
          explicitMap.set(alloc.serviceRequestId, p);
          allocSumPaise += p;
        }
        if (allocSumPaise !== totalSubmittingPaise) {
          throw new ApiError(
            'Staff.settleCashSubmissions',
            'Explicit invoice allocations must equal the total submitted payout amount.',
          );
        }
      }

      let remainingToAllocatePaise = totalSubmittingPaise;
      let remainingCashPaise = cashPaise;
      let remainingUpiPaise = upiPaise;
      const invRepo = manager.getRepository(Invoice);
      const ipRepo = manager.getRepository(InvoicePayment);
      const updatedInvoices: Array<{
        serviceRequestId: string;
        requestNumber: string;
        allocatedAmount: number;
        remainingPending: number;
      }> = [];

      for (const { sr, amounts } of pendingRows) {
        let allocPaise = 0;
        if (explicitMap.size > 0) {
          allocPaise = Math.min(amounts.pendingPaise, explicitMap.get(sr.serviceRequestId) ?? 0);
        } else if (remainingToAllocatePaise > 0) {
          allocPaise = Math.min(amounts.pendingPaise, remainingToAllocatePaise);
          remainingToAllocatePaise -= allocPaise;
        }

        if (allocPaise <= 0) continue;

        const allocCashPaise = Math.min(allocPaise, remainingCashPaise);
        remainingCashPaise -= allocCashPaise;
        const allocUpiPaise = Math.min(allocPaise - allocCashPaise, remainingUpiPaise);
        remainingUpiPaise -= allocUpiPaise;

        const newSubmittedPaise = amounts.submittedPaise + allocPaise;
        const newPendingPaise = Math.max(0, amounts.collectedPaise - newSubmittedPaise);
        const prevHandedPaise = Math.max(0, toPaise(Number(sr.cashHandedOver ?? 0)));

        sr.officeVerifiedCash = fromPaise(newSubmittedPaise);
        sr.cashHandedOver = fromPaise(
          Math.min(amounts.collectedPaise, Math.max(newSubmittedPaise, prevHandedPaise + allocPaise)),
        );
        sr.cashShortfall = fromPaise(newPendingPaise);

        const settlementNotePart = `Office Payout Settled: ₹${fromPaise(allocPaise).toFixed(2)} (${modeLabel})${
          input.settlementNotes?.trim() ? ` — ${input.settlementNotes.trim()}` : ''
        }`;

        if (newPendingPaise === 0) {
          sr.shortfallReason = null;
          sr.shortfallSettlementNotes = sr.shortfallSettlementNotes
            ? `${sr.shortfallSettlementNotes} | ${settlementNotePart}`
            : settlementNotePart;
        } else {
          if (input.shortfallReason?.trim()) {
            sr.shortfallReason = input.shortfallReason.trim();
          }
          sr.shortfallSettlementNotes = sr.shortfallSettlementNotes
            ? `${sr.shortfallSettlementNotes} | ${settlementNotePart}`
            : settlementNotePart;
        }

        sr.updatedDate = now;
        sr.updatedBy = userId || null;
        await srRepo.save(sr);

        // If any portion of this payout was settled via PhonePe / UPI, reflect the Cash -> UPI split on the linked InvoicePayment
        if (allocUpiPaise > 0) {
          const inv =
            (sr.invoiceId
              ? await invRepo.findOne({
                  where: { organizationId, invoiceId: sr.invoiceId, isDeleted: false },
                })
              : null) ||
            (await invRepo.findOne({
              where: {
                organizationId,
                sourceType: 'service_booking',
                sourceId: sr.serviceRequestId,
                isDeleted: false,
              },
            }));

          if (inv) {
            const closurePayments = await ipRepo.find({
              where: {
                organizationId,
                invoiceId: inv.invoiceId,
                paymentSource: 'service_closure',
                isReversed: false,
              },
              order: { createdDate: 'ASC' },
            });
            const primaryIp = closurePayments[0];
            if (primaryIp && closurePayments.length === 1) {
              const totalIp = Number(primaryIp.amount || 0);
              const totalIpPaise = toPaise(totalIp);
              const existingSplit = parseHandoverSplitFromNotes(primaryIp.notes, totalIp);
              let existingUpiPaise = 0;
              if (existingSplit) {
                const upiPart = existingSplit.find((p) => p.channel === 'UPI');
                existingUpiPaise = upiPart ? toPaise(upiPart.amount) : 0;
              } else if ((primaryIp.paymentMode || '').trim().toLowerCase().includes('upi')) {
                existingUpiPaise = totalIpPaise;
              }
              const newUpiPaise = Math.min(totalIpPaise, existingUpiPaise + allocUpiPaise);
              const newCashPaise = Math.max(0, totalIpPaise - newUpiPaise);
              primaryIp.paymentMode =
                newUpiPaise > 0 ? (newCashPaise > 0 ? 'Cash + UPI' : 'UPI') : 'Cash';
              primaryIp.notes =
                formatHandoverSplitNote(
                  fromPaise(newCashPaise),
                  fromPaise(newUpiPaise),
                  primaryIp.notes,
                ) || primaryIp.notes;
              primaryIp.updatedDate = now;
              primaryIp.updatedBy = userId || null;
              await ipRepo.save(primaryIp);
            }
          }
        }

        updatedInvoices.push({
          serviceRequestId: sr.serviceRequestId,
          requestNumber: sr.requestNumber,
          allocatedAmount: fromPaise(allocPaise),
          remainingPending: fromPaise(newPendingPaise),
        });
      }

      return {
        settledCount: updatedInvoices.length,
        settledAmount: fromPaise(totalSubmittingPaise),
        updatedInvoices,
      };
    });
  }

  static async listHandoverRequests(
    organizationId: string,
    staffId: string,
  ): Promise<StaffCashHandoverRequestDto[]> {
    if (!dbConfig.isInitialized) return [];
    try {
      const rows = await dbConfig.getRepository(StaffCashHandover).find({
        where: { organizationId, staffMemberId: staffId },
        order: { submittedAt: 'DESC' },
      });
      return rows.map((r) => ({
        handoverId: r.handoverId,
        staffMemberId: r.staffMemberId,
        submittedCash: Number(r.submittedCash || 0),
        submittedUpi: Number(r.submittedUpi || 0),
        upiReference: r.upiReference ?? null,
        notes: r.notes ?? null,
        status: r.status,
        submittedAt: Number(r.submittedAt),
        verifiedAt: r.verifiedAt ? Number(r.verifiedAt) : null,
        rejectionReason: r.rejectionReason ?? null,
      }));
    } catch {
      return [];
    }
  }

  static async submitHandoverRequest(
    organizationId: string,
    staffId: string,
    userId: string,
    input: {
      submittedCash: number;
      submittedUpi: number;
      upiReference?: string | null;
      notes?: string | null;
    },
  ): Promise<StaffCashHandoverRequestDto> {
    const cashPaise = Math.max(0, toPaise(Number(input.submittedCash || 0)));
    const upiPaise = Math.max(0, toPaise(Number(input.submittedUpi || 0)));
    const totalSubmittingPaise = cashPaise + upiPaise;
    if (totalSubmittingPaise <= 0) {
      throw new ApiError(
        'Staff.submitHandoverRequest',
        'Please enter a Cash or UPI handover amount greater than zero.',
      );
    }

    const [cashData, existingRequests] = await Promise.all([
      this.listForStaff(organizationId, staffId),
      this.listHandoverRequests(organizationId, staffId),
    ]);

    const totalPendingPaise = toPaise(Number(cashData.summary?.totalPending ?? 0));
    const alreadyPendingPaise = existingRequests
      .filter((r) => r.status === 'Pending')
      .reduce((sum, r) => sum + toPaise(r.submittedCash) + toPaise(r.submittedUpi), 0);
    const availablePaise = Math.max(0, totalPendingPaise - alreadyPendingPaise);

    if (totalSubmittingPaise > availablePaise) {
      throw new ApiError(
        'Staff.submitHandoverRequest',
        `Submitted amount (₹${fromPaise(totalSubmittingPaise).toFixed(2)}) exceeds available pending balance (₹${fromPaise(availablePaise).toFixed(2)}).`,
      );
    }

    const repo = dbConfig.getRepository(StaffCashHandover);
    const now = unixSeconds();
    const entity = repo.create({
      organizationId,
      staffMemberId: staffId,
      submittedCash: fromPaise(cashPaise),
      submittedUpi: fromPaise(upiPaise),
      upiReference: input.upiReference?.trim() || null,
      notes: input.notes?.trim() || null,
      status: 'Pending',
      submittedBy: userId,
      submittedAt: now,
      verifiedBy: null,
      verifiedAt: null,
      rejectionReason: null,
    });
    const saved = await repo.save(entity);
    return {
      handoverId: saved.handoverId,
      staffMemberId: saved.staffMemberId,
      submittedCash: Number(saved.submittedCash),
      submittedUpi: Number(saved.submittedUpi),
      upiReference: saved.upiReference ?? null,
      notes: saved.notes ?? null,
      status: saved.status,
      submittedAt: Number(saved.submittedAt),
      verifiedAt: null,
      rejectionReason: null,
    };
  }

  static async approveHandoverRequest(
    organizationId: string,
    staffId: string,
    handoverId: string,
    adminUserId: string,
  ) {
    const repo = dbConfig.getRepository(StaffCashHandover);
    const handover = await repo.findOne({
      where: { organizationId, staffMemberId: staffId, handoverId },
    });
    if (!handover) {
      throw new ApiError('Staff.approveHandover', 'Cash handover request not found', 404);
    }
    if (handover.status !== 'Pending') {
      throw new ApiError(
        'Staff.approveHandover',
        `Handover request is already ${handover.status}`,
        400,
      );
    }

    const notes = [
      handover.upiReference ? `UPI Ref: ${handover.upiReference}` : null,
      handover.notes ?? null,
    ]
      .filter(Boolean)
      .join(' | ');

    const settlement = await this.settleForStaff(
      organizationId,
      staffId,
      {
        submittedCash: Number(handover.submittedCash),
        submittedUpi: Number(handover.submittedUpi),
        settlementNotes: notes || 'Approved from Field Agent Handover Request',
      },
      adminUserId,
    );

    handover.status = 'Approved';
    handover.verifiedBy = adminUserId;
    handover.verifiedAt = unixSeconds();
    await repo.save(handover);

    return { handover, settlement };
  }

  static async rejectHandoverRequest(
    organizationId: string,
    staffId: string,
    handoverId: string,
    adminUserId: string,
    reason?: string | null,
  ) {
    const repo = dbConfig.getRepository(StaffCashHandover);
    const handover = await repo.findOne({
      where: { organizationId, staffMemberId: staffId, handoverId },
    });
    if (!handover) {
      throw new ApiError('Staff.rejectHandover', 'Cash handover request not found', 404);
    }
    if (handover.status !== 'Pending') {
      throw new ApiError(
        'Staff.rejectHandover',
        `Handover request is already ${handover.status}`,
        400,
      );
    }

    handover.status = 'Rejected';
    handover.verifiedBy = adminUserId;
    handover.verifiedAt = unixSeconds();
    handover.rejectionReason = reason?.trim() || 'Rejected by Office/Finance';
    await repo.save(handover);

    return handover;
  }
}
