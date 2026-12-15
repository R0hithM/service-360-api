import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { completePortalServiceSchema } from './staff-portal.schema';
import { StaffPortalService } from './staff-portal.service';
import { StaffCashSubmissionsService } from '../staff/staff-cash-submissions.service';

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
