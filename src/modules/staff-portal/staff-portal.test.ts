import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { completePortalServiceSchema, startPortalServiceSchema } from './staff-portal.schema';
import { StaffPortalService } from './staff-portal.service';
import { StaffCashSubmissionsService } from '../staff/staff-cash-submissions.service';
import { StaffAttendanceService } from '../staff/staff-attendance.service';
import { dbConfig } from '../../config/db';

describe('StaffPortal Cash Verification & Settlement Authorization', () => {
  it('rejects office-only cash verification and shortfall fields in completePortalServiceSchema', () => {
    const basePayload = {
      workVerified: true,
      customerPaidAmount: 1000,
      customerPaymentMode: 'Cash',
      verifiedBy: 'Agent One',
    };

    assert.equal(completePortalServiceSchema.safeParse(basePayload).success, true);

    for (const forbiddenField of [
      { officeVerifiedCash: 1000 },
      { cashHandedOver: 1000 },
      { handoverCashAmount: 1000 },
      { handoverUpiAmount: 500 },
      { shortfallReason: 'Self cleared' },
      { settlementRemarks: 'Settled by agent' },
      { officeNotes: 'Verified by office' },
    ]) {
      const parsed = completePortalServiceSchema.safeParse({
        ...basePayload,
        ...forbiddenField,
      });
      assert.equal(
        parsed.success,
        false,
        `Expected completePortalServiceSchema to reject ${Object.keys(forbiddenField)[0]}`,
      );
    }
  });

  it('forces officeVerifiedCash=0, cashHandedOver=0, and clears shortfall fields in completeAssignedService', async () => {
    const portalService = new StaffPortalService() as any;
    let capturedInput: any = null;

    portalService.getAssignedServiceById = async () => ({
      serviceRequestId: 'sr-1',
      technicianId: 'staff-1',
      technicianName: 'Ravi Kumar',
      serviceType: 'Paid Service',
    });
    portalService.serviceRequestService = {
      completeAndClose: async (
        _orgId: string,
        _srId: string,
        input: any,
      ) => {
        capturedInput = input;
        return { serviceRequestId: 'sr-1', approvalStatus: 'pending' };
      },
    };

    await portalService.completeAssignedService(
      'org-1',
      'staff-1',
      'user-1',
      'sr-1',
      {
        workVerified: true,
        isFullCoverage: true,
        customerPaidAmount: 1500,
        customerPaymentMode: 'Cash',
        officeVerifiedCash: 1500,
        cashHandedOver: 1500,
        shortfallReason: 'Fake reason',
        settlementRemarks: 'Fake settlement',
        officeNotes: 'Fake office note',
        verifiedBy: 'Spoofed Admin',
      },
    );

    assert.equal(capturedInput.isFullCoverage, false);
    assert.equal(capturedInput.officeVerifiedCash, 0);
    assert.equal(capturedInput.cashHandedOver, 0);
    assert.equal(capturedInput.handoverCashAmount, 0);
    assert.equal(capturedInput.handoverUpiAmount, 0);
    assert.equal(capturedInput.shortfallReason, null);
    assert.equal(capturedInput.settlementRemarks, null);
    assert.equal(capturedInput.officeNotes, null);
    assert.equal(capturedInput.verifiedBy, 'Ravi Kumar');
  });

  it('routes submitPaymentHandover to submitHandoverRequest (Pending) instead of settleForStaff', async () => {
    const portalService = new StaffPortalService();
    const origSettle = StaffCashSubmissionsService.settleForStaff;
    const origSubmit = StaffCashSubmissionsService.submitHandoverRequest;
    let settleCalled = false;
    let submitCalled = false;

    StaffCashSubmissionsService.settleForStaff = async () => {
      settleCalled = true;
      throw new Error('Field agent must never call settleForStaff');
    };
    StaffCashSubmissionsService.submitHandoverRequest = async (_orgId, _staffId, _userId, input) => {
      submitCalled = true;
      return {
        handoverId: 'h-1',
        staffMemberId: 'staff-1',
        submittedCash: input.submittedCash,
        submittedUpi: input.submittedUpi,
        upiReference: input.upiReference ?? null,
        notes: input.notes ?? null,
        status: 'Pending',
        submittedAt: 1700000000,
        verifiedAt: null,
        rejectionReason: null,
      };
    };

    try {
      const res = await portalService.submitPaymentHandover('org-1', 'staff-1', 'user-1', {
        submittedCash: 500,
        submittedUpi: 0,
        notes: 'Handed over at desk',
      });
      assert.equal(settleCalled, false);
      assert.equal(submitCalled, true);
      assert.equal(res.status, 'Pending');
    } finally {
      StaffCashSubmissionsService.settleForStaff = origSettle;
      StaffCashSubmissionsService.submitHandoverRequest = origSubmit;
    }
  });
});

describe('StaffAttendance & StaffPortal Payroll Fixes', () => {
  it('handles request_break as break_requested instead of falling through to logout', async () => {
    const origTx = dbConfig.transaction;
    const origGetRepo = dbConfig.getRepository;
    let savedBreak = false;
    let savedLogout = false;

    (dbConfig as any).getRepository = () => ({
      findOne: async () => ({ staffMemberId: 'staff-1', organizationId: 'org-1', isDeleted: false }),
    });
    (dbConfig as any).transaction = async (cb: (manager: any) => Promise<any>) => {
      const fakeManager = {
        getRepository: (entity: any) => {
          const name = entity?.name || '';
          if (name === 'StaffMember') {
            return { findOne: async () => ({ staffMemberId: 'staff-1', organizationId: 'org-1', isDeleted: false }) };
          }
          if (name === 'StaffAttendanceLog') {
            return {
              findOne: async () => ({
                attendanceLogId: 'log-1',
                organizationId: 'org-1',
                staffMemberId: 'staff-1',
                workDate: '2026-12-16',
                loginAt: 1700000000,
                logoutAt: null,
              }),
              save: async (x: any) => {
                if (x.logoutAt) savedLogout = true;
                return x;
              },
            };
          }
          if (name === 'StaffAttendanceBreak') {
            return {
              create: (x: any) => x,
              save: async (x: any) => {
                savedBreak = true;
                return x;
              },
            };
          }
          return { findOne: async () => null, find: async () => [] };
        },
      };
      return cb(fakeManager);
    };

    try {
      const res = await StaffAttendanceService.recordShiftAction(
        'org-1',
        'staff-1',
        {
          action: 'request_break',
          workDate: '2026-12-16',
          breakType: 'Short Break',
        },
        'user-1',
      );
      assert.equal(res.status, 'break_requested');
      assert.equal(savedBreak, true);
      assert.equal(savedLogout, false);
    } finally {
      (dbConfig as any).transaction = origTx;
      (dbConfig as any).getRepository = origGetRepo;
    }
  });

  it('filters payroll Expense payouts by requested monthYear', async () => {
    const portalService = new StaffPortalService();
    const origGetRepo = dbConfig.getRepository;
    const origMonthlyAtt = StaffAttendanceService.getMonthlyAttendance;
    let capturedExpenseWhere: any = null;

    (dbConfig as any).getRepository = (entity: any) => {
      const name = entity?.name || '';
      if (name === 'Expense') {
        return {
          find: async (opts: any) => {
            capturedExpenseWhere = opts?.where;
            return [
              {
                expenseId: 'exp-1',
                expenseNumber: 'EXP-2026-012',
                expenseDate: '2026-11-10',
                expenseCategory: 'Travel',
                amount: 200,
                paymentMode: 'Cash',
                description: 'Fuel',
                notes: null,
              },
            ];
          },
        };
      }
      return {
        findOne: async () => null,
        find: async () => [],
      };
    };
    StaffAttendanceService.getMonthlyAttendance = async () => ({
      summary: { scheduledWorkingDays: 26, presentDays: 10, leaveDays: 0, absentDays: 0 },
      days: [],
    } as any);

    try {
      const res = await portalService.getPayroll('org-1', 'staff-1', '2026-11');
      assert.equal(res.monthYear, '2026-11');
      assert.equal(capturedExpenseWhere?.expenseDate?._value, '2026-11-%');
      assert.equal(res.payoutSummary.totalPaid, 200);
    } finally {
      (dbConfig as any).getRepository = origGetRepo;
      StaffAttendanceService.getMonthlyAttendance = origMonthlyAtt;
    }
  });
});

describe('StaffPortal Serial Verification & Installation Image Sync Schemas', () => {
  it('accepts optional scannedSerialCode and barcodeVerificationMethod in startPortalServiceSchema', () => {
    const parsedScan = startPortalServiceSchema.safeParse({
      productVerified: true,
      scannedSerialCode: 'SN-261222-ABCD12',
      barcodeVerificationMethod: 'barcode_scan',
    });
    assert.equal(parsedScan.success, true);

    const parsedManual = startPortalServiceSchema.safeParse({
      productVerified: true,
      scannedSerialCode: 'SN-261222-ABCD12',
      barcodeVerificationMethod: 'manual_entry',
    });
    assert.equal(parsedManual.success, true);

    const parsedInvalidMethod = startPortalServiceSchema.safeParse({
      productVerified: true,
      scannedSerialCode: 'SN-261222-ABCD12',
      barcodeVerificationMethod: 'invalid_method',
    });
    assert.equal(parsedInvalidMethod.success, false);
  });

  it('accepts updateProductImage in completePortalServiceSchema', () => {
    const parsed = completePortalServiceSchema.safeParse({
      workVerified: true,
      verifiedBy: 'Field Agent',
      updateProductImage: true,
    });
    assert.equal(parsed.success, true);
    if (parsed.success) {
      assert.equal(parsed.data.updateProductImage, true);
    }
  });

  it('clears stale barcode fields when startAssignedService is called without a scan', async () => {
    const origTx = dbConfig.transaction;
    const portalService = new StaffPortalService();
    const savedEntities: any[] = [];
    const srEntity: any = {
      serviceRequestId: 'sr-1',
      organizationId: 'org-1',
      technicianId: 'staff-1',
      technicianName: 'Agent One',
      status: 'Assigned',
      isDeleted: false,
      verifiedSerialCode: 'OLD-SERIAL',
      barcodeVerificationMethod: 'barcode_scan',
      barcodeVerified: true,
      barcodeVerifiedAt: 1700000000,
    };

    (dbConfig as any).transaction = async (cb: (manager: any) => Promise<any>) => {
      const fakeManager = {
        getRepository: (entity: any) => {
          const name = entity?.name || '';
          if (name === 'CustomerServiceRequest') {
            return {
              findOne: async () => srEntity,
              save: async (x: any) => {
                savedEntities.push({ ...x });
                return x;
              },
            };
          }
          if (name === 'ServiceRequestAuditLog') {
            return {
              create: (x: any) => x,
              save: async (x: any) => x,
            };
          }
          return { findOne: async () => null };
        },
      };
      return cb(fakeManager);
    };
    const origGetById = (portalService as any).serviceRequestService.getById;
    (portalService as any).serviceRequestService.getById = async () => srEntity;

    try {
      await portalService.startAssignedService('org-1', 'staff-1', 'user-1', 'sr-1', {
        productVerified: true,
      });
      assert.equal(savedEntities.length, 1);
      assert.equal(savedEntities[0].status, 'In Progress');
      assert.equal(savedEntities[0].verifiedSerialCode, null);
      assert.equal(savedEntities[0].barcodeVerificationMethod, null);
      assert.equal(savedEntities[0].barcodeVerified, false);
      assert.equal(savedEntities[0].barcodeVerifiedAt, null);
    } finally {
      (dbConfig as any).transaction = origTx;
      (portalService as any).serviceRequestService.getById = origGetById;
    }
  });

  it('rejects invalid status transitions atomically without saving verification fields', async () => {
    const origTx = dbConfig.transaction;
    const portalService = new StaffPortalService();
    let savedCount = 0;

    (dbConfig as any).transaction = async (cb: (manager: any) => Promise<any>) => {
      const fakeManager = {
        getRepository: (entity: any) => {
          const name = entity?.name || '';
          if (name === 'CustomerServiceRequest') {
            return {
              findOne: async () => ({
                serviceRequestId: 'sr-2',
                organizationId: 'org-1',
                technicianId: 'staff-1',
                status: 'Completed',
                isDeleted: false,
              }),
              save: async (x: any) => {
                savedCount += 1;
                return x;
              },
            };
          }
          return { findOne: async () => null };
        },
      };
      return cb(fakeManager);
    };

    try {
      await assert.rejects(
        () =>
          portalService.startAssignedService('org-1', 'staff-1', 'user-1', 'sr-2', {
            productVerified: true,
            scannedSerialCode: 'SN-1234',
            barcodeVerificationMethod: 'barcode_scan',
          }),
        /Invalid status transition/,
      );
      assert.equal(savedCount, 0);
    } finally {
      (dbConfig as any).transaction = origTx;
    }
  });
});
