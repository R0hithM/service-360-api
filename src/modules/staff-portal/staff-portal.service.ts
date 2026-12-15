import { Container, Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { StaffPortalContext } from '../../middlewares/staff-portal';
import { ApiError } from '../../models/api-error';
import { CustomerProduct } from '../../models/entities/customer-product';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { ServiceRequestAuditLog } from '../../models/entities/service-request-audit-log';
import { StaffAllowance } from '../../models/entities/staff-allowance';
import { StaffMember } from '../../models/entities/staff-member';
import { StaffPayrollSlip } from '../../models/entities/staff-payroll-slip';
import { StaffSalaryStructure } from '../../models/entities/staff-salary-structure';
import { User } from '../../models/entities/user';
import { hashPassword, verifyPassword } from '../../utils/password';
import { unixSeconds } from '../../utils/unix-time';
import { CustomerServiceRequestService } from '../customer-service-requests/customer-service-request.service';
import type { CompleteAndCloseServiceRequestInput } from '../customer-service-requests/customer-service-request.schema';
import type { IncomingFile } from '../media/media.schema';
import { MediaService } from '../media/media.service';
import { StaffAttendanceService } from '../staff/staff-attendance.service';
import type { CreateLeaveRequestInput, ShiftActionInput } from '../staff/staff-attendance.schema';
import { StaffCashSubmissionsService } from '../staff/staff-cash-submissions.service';
import { StaffPerformanceService } from '../staff/staff-performance.service';
import { StaffSparesService } from '../staff-spares/staff-spares.service';
import type {
  CreateAllowanceClaimInput,
  ReturnPortalSpareInput,
  StartPortalServiceInput,
  SubmitPortalPaymentInput,
  SubmitServiceFeedbackInput,
} from './staff-portal.schema';

function parseMonthYear(month?: string): { year: number; month1: number; monthYear: string } {
  if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    const [y, m] = month.split('-').map(Number);
    return { year: y, month1: m, monthYear: month };
  }
  const now = new Date();
  const year = now.getFullYear();
  const month1 = now.getMonth() + 1;
  return {
    year,
    month1,
    monthYear: `${year}-${String(month1).padStart(2, '0')}`,
  };
}

@Service()
export class StaffPortalService {
  private readonly serviceRequestService = Container.get(CustomerServiceRequestService);
  private readonly sparesService = Container.get(StaffSparesService);
  private readonly mediaService = Container.get(MediaService);

  async getDashboard(ctx: StaffPortalContext) {
    const { organizationId, staffMemberId, staffType } = ctx;
    const { year, month1, monthYear } = parseMonthYear();

    const [staff, attendance, performance, payroll] = await Promise.all([
      dbConfig.getRepository(StaffMember).findOne({
        where: { organizationId, staffMemberId, isDeleted: false },
      }),
      StaffAttendanceService.getMonthlyAttendance(organizationId, staffMemberId, year, month1),
      StaffPerformanceService.getStaffPerformance(organizationId, staffMemberId, {
        month: monthYear,
        period: 'month',
      }),
      this.getPayroll(organizationId, staffMemberId, monthYear),
    ]);

    let fieldOps: {
      assignedOpenCount: number;
      inProgressCount: number;
      completedThisMonth: number;
      pendingCashAmount: number;
      trunkStockItems: number;
    } | null = null;

    if (staffType === 'Field Agent') {
      const [servicesRes, cashRes, trunkRes] = await Promise.all([
        this.serviceRequestService.list(organizationId, {
          technicianId: staffMemberId,
          page: 1,
          limit: 50,
        }),
        StaffCashSubmissionsService.listForStaff(organizationId, staffMemberId),
        this.sparesService.getStaffTrunk(staffMemberId, organizationId),
      ]);

      const items = servicesRes.items ?? [];
      fieldOps = {
        assignedOpenCount: items.filter((s) => s.status === 'Scheduled').length,
        inProgressCount: items.filter((s) => s.status === 'In Progress').length,
        completedThisMonth: items.filter((s) => s.status === 'Completed').length,
        pendingCashAmount: Number(cashRes.summary?.totalPending ?? 0),
        trunkStockItems: trunkRes.filter((item) => Number(item.quantity ?? 0) > 0).length,
      };
    }

    return {
      staff: {
        staffMemberId,
        code: staff?.code ?? ctx.staffCode,
        name: staff?.name ?? ctx.staffName,
        staffType,
        phone: staff?.phone ?? '',
        email: staff?.email ?? null,
        shiftStartTime: staff?.shiftStartTime ?? '09:00:00',
        shiftEndTime: staff?.shiftEndTime ?? '18:00:00',
      },
      attendance: {
        monthYear,
        todayState: attendance.todayShift.state,
        todayShift: attendance.todayShift,
        todayLog: attendance.days.find((d) => d.isToday) ?? null,
        summary: attendance.summary,
      },
      performance: {
        overallAttainmentPct: performance.overallAttainmentPct,
        overallPaceStatus: performance.overallPaceStatus,
        slaPct: performance.slaPct,
        totalRevenue: performance.totalRevenue,
        metrics: performance.metrics.filter((m) => m.isActive && Number(m.targetValue) > 0),
      },
      payroll: {
        monthYear,
        netPay: payroll.slip.netPay,
        paymentStatus: payroll.slip.paymentStatus,
        allowancesTotal: payroll.slip.allowancesTotal,
      },
      fieldOps,
    };
  }

  async getAttendance(organizationId: string, staffMemberId: string, month?: string) {
    const { year, month1 } = parseMonthYear(month);
    return StaffAttendanceService.getMonthlyAttendance(organizationId, staffMemberId, year, month1);
  }

  async recordShiftAction(
    organizationId: string,
    staffMemberId: string,
    userId: string,
    input: ShiftActionInput,
  ) {
    return StaffAttendanceService.recordShiftAction(organizationId, staffMemberId, input, userId);
  }

  async applyLeave(
    organizationId: string,
    staffMemberId: string,
    userId: string,
    input: CreateLeaveRequestInput,
  ) {
    return StaffAttendanceService.applyLeave(organizationId, staffMemberId, input, userId);
  }

  async getPayroll(organizationId: string, staffMemberId: string, month?: string) {
    const { year, month1, monthYear } = parseMonthYear(month);

    const [staff, structure, allowances, savedSlip, attendance] = await Promise.all([
      dbConfig.getRepository(StaffMember).findOne({
        where: { organizationId, staffMemberId, isDeleted: false },
      }),
      dbConfig.getRepository(StaffSalaryStructure).findOne({
        where: { organizationId, staffMemberId },
      }),
      dbConfig.getRepository(StaffAllowance).find({
        where: { organizationId, staffMemberId, monthYear },
        order: { createdDate: 'DESC' },
      }),
      dbConfig.getRepository(StaffPayrollSlip).findOne({
        where: { organizationId, staffMemberId, monthYear },
      }),
      StaffAttendanceService.getMonthlyAttendance(organizationId, staffMemberId, year, month1),
    ]);

    const baseSalary = Number(structure?.basicSalary ?? staff?.monthlyBaseSalary ?? 0);
    const hra = Number(structure?.hra ?? 0);
    const conveyance = Number(structure?.conveyanceAllowance ?? 0);
    const medical = Number(structure?.medicalAllowance ?? 0);
    const special = Number(structure?.specialAllowance ?? 0);
    const fixedAllowances = conveyance + medical + special;
    const variableAllowances = allowances
      .filter((a) => a.status === 'Approved' || a.status === 'Paid')
      .reduce((sum, a) => sum + Number(a.amount || 0), 0);
    const pf = Number(structure?.pfDeduction ?? 0);
    const esi = Number(structure?.esiDeduction ?? 0);
    const tds = Number(structure?.tdsDeduction ?? 0);
    const totalDeductions = pf + esi + tds;

    const slip = savedSlip
      ? {
          payrollSlipId: savedSlip.payrollSlipId,
          monthYear: savedSlip.monthYear,
          workingDays: Number(savedSlip.workingDays),
          presentDays: Number(savedSlip.presentDays),
          leaveDays: Number(savedSlip.leaveDays),
          halfDays: Number(savedSlip.halfDays),
          absentDays: Number(savedSlip.absentDays),
          basicPay: Number(savedSlip.basicPay),
          hra: Number(savedSlip.hra),
          allowancesTotal: Number(savedSlip.allowancesTotal),
          incentiveAmount: Number(savedSlip.incentiveAmount),
          deductionsTotal: Number(savedSlip.deductionsTotal),
          netPay: Number(savedSlip.netPay),
          paymentStatus: savedSlip.paymentStatus,
          paidDate: savedSlip.paidDate,
          paymentReference: savedSlip.paymentReference,
        }
      : {
          payrollSlipId: null,
          monthYear,
          workingDays: attendance.summary.scheduledWorkingDays,
          presentDays: attendance.summary.presentDays,
          leaveDays: attendance.summary.leaveDays,
          halfDays: 0,
          absentDays: attendance.summary.absentDays,
          basicPay: baseSalary,
          hra,
          allowancesTotal: fixedAllowances + variableAllowances,
          incentiveAmount: 0,
          deductionsTotal: totalDeductions,
          netPay: Math.max(0, baseSalary + hra + fixedAllowances + variableAllowances - totalDeductions),
          paymentStatus: 'Draft' as const,
          paidDate: null,
          paymentReference: null,
        };

    return {
      monthYear,
      structure: {
        basicSalary: baseSalary,
        hra,
        conveyanceAllowance: conveyance,
        medicalAllowance: medical,
        specialAllowance: special,
        pfDeduction: pf,
        esiDeduction: esi,
        tdsDeduction: tds,
        bankAccountNumber: structure?.bankAccountNumber ?? null,
        ifscCode: structure?.ifscCode ?? null,
      },
      allowances,
      slip,
    };
  }

  async createAllowanceClaim(
    organizationId: string,
    staffMemberId: string,
    input: CreateAllowanceClaimInput,
  ) {
    const now = unixSeconds();
    const { monthYear } = parseMonthYear(input.monthYear);
    const repo = dbConfig.getRepository(StaffAllowance);
    const entity = repo.create({
      organizationId,
      staffMemberId,
      title: input.title,
      category: input.category,
      amount: input.amount,
      monthYear,
      status: 'Pending',
      notes: input.notes ?? null,
      approvedBy: null,
      createdDate: now,
      updatedDate: now,
    });
    return repo.save(entity);
  }

  async getTargets(organizationId: string, staffMemberId: string, month?: string) {
    const { monthYear } = parseMonthYear(month);
    const res = await StaffPerformanceService.getStaffPerformance(organizationId, staffMemberId, {
      month: monthYear,
      period: 'month',
    });
    return {
      ...res,
      metrics: res.metrics.filter((m) => m.isActive && Number(m.targetValue) > 0),
    };
  }

  async changeOwnPassword(
    organizationId: string,
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<{ success: boolean }> {
    const userRepo = dbConfig.getRepository(User);
    const user = await userRepo.findOne({ where: { organizationId, userId, isActive: true } });
    if (!user) {
      throw new ApiError('StaffPortal.changePassword', 'User not found', 404);
    }
    const matches = await verifyPassword(currentPassword, user.passwordHash);
    if (!matches) {
      throw new ApiError('StaffPortal.changePassword', 'Current password is incorrect', 400);
    }
    const passwordHash = await hashPassword(newPassword);
    await userRepo.update(
      { organizationId, userId },
      { passwordHash, mustChangePassword: false, updatedDate: unixSeconds(), updatedBy: userId },
    );
    return { success: true };
  }

  // --- Field Agent Operations ---

  async listAssignedServices(organizationId: string, staffMemberId: string, status?: string) {
    const allRes = await this.serviceRequestService.list(organizationId, {
      technicianId: staffMemberId,
      page: 1,
      limit: 200,
    });
    const allItems = allRes.items ?? [];

    const assignedCount = allItems.filter(
      (s) => s.status === 'Scheduled' || s.status === 'Assigned',
    ).length;
    const inProgressCount = allItems.filter((s) => s.status === 'In Progress').length;
    const pendingApprovalCount = allItems.filter(
      (s) => s.status === 'Completed' && s.approvalStatus === 'pending',
    ).length;
    const approvedCompleted = allItems.filter(
      (s) => s.status === 'Completed' && s.approvalStatus !== 'pending',
    );

    const completedByType = {
      amc: approvedCompleted.filter((s) => s.serviceType === 'AMC').length,
      warranty: approvedCompleted.filter((s) => s.serviceType === 'Warranty').length,
      paidService: approvedCompleted.filter((s) => s.serviceType === 'Paid Service').length,
      outOfWarranty: approvedCompleted.filter((s) => s.serviceType === 'Out-of-Warranty').length,
    };

    let filtered = allItems;
    if (status === 'pending_approval') {
      filtered = allItems.filter(
        (s) => s.status === 'Completed' && s.approvalStatus === 'pending',
      );
    } else if (status === 'completed_approved') {
      filtered = approvedCompleted;
    } else if (status === 'assigned_open') {
      filtered = allItems.filter(
        (s) => s.status === 'Scheduled' || s.status === 'Assigned' || s.status === 'In Progress',
      );
    } else if (status && status !== 'all') {
      filtered = allItems.filter((s) => s.status === status);
    }

    return {
      items: filtered,
      total: filtered.length,
      stats: {
        assignedCount,
        inProgressCount,
        pendingApprovalCount,
        completedCount: approvedCompleted.length,
        completedByType,
      },
    };
  }

  async getAssignedServiceById(
    organizationId: string,
    staffMemberId: string,
    serviceRequestId: string,
  ) {
    const sr = await this.serviceRequestService.getById(organizationId, serviceRequestId);
    if (!sr || sr.technicianId !== staffMemberId) {
      throw new ApiError('Forbidden', 'Forbidden: service request is not assigned to you', 403);
    }

    let productColor: string | null = null;
    let warrantyStatus: string | null = null;
    let warrantyEndDate: string | null = null;
    let catalogProductId: string | null = null;

    if (sr.customerProductId) {
      const cp = await dbConfig.getRepository(CustomerProduct).findOne({
        where: { organizationId, customerProductId: sr.customerProductId, isDeleted: false },
      });
      if (cp) {
        catalogProductId = cp.productId ?? null;
        warrantyEndDate = cp.warrantyEndDate ?? null;
        if (cp.warrantyEndDate) {
          warrantyStatus = cp.warrantyEndDate >= new Date().toISOString().slice(0, 10)
            ? 'Active Warranty'
            : 'Warranty Expired';
        }
        if (cp.productId) {
          const rows = await dbConfig.query(
            `SELECT c.name AS color_name
             FROM products p
             LEFT JOIN colors c ON c.color_id = p.color_id
             WHERE p.product_id = $1 AND p.organization_id = $2
             LIMIT 1`,
            [cp.productId, organizationId],
          );
          if (Array.isArray(rows) && rows[0]?.color_name) {
            productColor = String(rows[0].color_name);
          }
        }
      }
    }

    const [cpImages, catImages, startImages, completeImages, trunkStock] = await Promise.all([
      sr.customerProductId
        ? this.mediaService.list(organizationId, 'customer_product_attachment', sr.customerProductId)
        : Promise.resolve([]),
      catalogProductId
        ? this.mediaService.list(organizationId, 'product', catalogProductId)
        : Promise.resolve([]),
      this.mediaService.list(organizationId, 'service_request_start', serviceRequestId),
      this.mediaService.list(organizationId, 'service_request_complete', serviceRequestId),
      this.sparesService.getStaffTrunk(staffMemberId, organizationId),
    ]);

    return {
      ...sr,
      productColor,
      warrantyStatus,
      warrantyEndDate,
      productImages: [...cpImages, ...catImages],
      startImages,
      completeImages,
      trunkStock: trunkStock.filter((item) => Number(item.quantity ?? 0) > 0),
    };
  }

  async submitServiceFeedback(
    organizationId: string,
    staffMemberId: string,
    userId: string,
    serviceRequestId: string,
    input: SubmitServiceFeedbackInput,
  ) {
    const repo = dbConfig.getRepository(CustomerServiceRequest);
    const entity = await repo.findOne({
      where: { organizationId, serviceRequestId, technicianId: staffMemberId, isDeleted: false },
    });
    if (!entity) {
      throw new ApiError('Forbidden', 'Forbidden: service request is not assigned to you', 403);
    }
    if (entity.status === 'Completed' || entity.status === 'Cancelled') {
      throw new ApiError(
        'StaffPortal.feedback',
        'Cannot submit reschedule/cancel feedback on a completed or cancelled service',
        400,
      );
    }

    const now = unixSeconds();
    entity.agentFeedbackType = input.feedbackType;
    entity.agentFeedbackNote = input.note.trim();
    entity.agentRequestedDate = input.requestedDate ?? null;
    entity.agentFeedbackAt = now;
    entity.agentFeedbackBy = userId;
    entity.updatedBy = userId;
    entity.updatedDate = now;
    await repo.save(entity);

    await dbConfig.getRepository(ServiceRequestAuditLog).save(
      dbConfig.getRepository(ServiceRequestAuditLog).create({
        organizationId,
        serviceRequestId,
        action: input.feedbackType,
        fromStatus: entity.status,
        toStatus: entity.status,
        notes: `${input.feedbackType === 'cancel_request' ? 'Cancel Request' : 'Reschedule Request'}: ${input.note}${input.requestedDate ? ` (Requested Date: ${input.requestedDate})` : ''}`,
        actorUserId: userId,
        actorName: entity.technicianName ?? null,
        createdDate: now,
      }),
    );

    return this.getAssignedServiceById(organizationId, staffMemberId, serviceRequestId);
  }

  async uploadServiceMedia(
    organizationId: string,
    staffMemberId: string,
    userId: string,
    serviceRequestId: string,
    entityType: 'service_request_start' | 'service_request_complete',
    files: Express.Multer.File[],
  ) {
    const repo = dbConfig.getRepository(CustomerServiceRequest);
    const entity = await repo.findOne({
      where: { organizationId, serviceRequestId, technicianId: staffMemberId, isDeleted: false },
    });
    if (!entity) {
      throw new ApiError('Forbidden', 'Forbidden: service request is not assigned to you', 403);
    }

    return this.mediaService.upload({
      organizationId,
      userId,
      entityType,
      entityId: serviceRequestId,
      files: (files ?? []) as IncomingFile[],
    });
  }

  async startAssignedService(
    organizationId: string,
    staffMemberId: string,
    userId: string,
    serviceRequestId: string,
    input?: StartPortalServiceInput,
  ) {
    await this.getAssignedServiceById(organizationId, staffMemberId, serviceRequestId);
    if (input?.verificationNotes) {
      const repo = dbConfig.getRepository(CustomerServiceRequest);
      const entity = await repo.findOne({ where: { organizationId, serviceRequestId } });
      if (entity) {
        const prefix = entity.internalNotes ? `${entity.internalNotes}\n` : '';
        entity.internalNotes = `${prefix}[Agent Start Verification]: ${input.verificationNotes}`;
        await repo.save(entity);
      }
    }
    return this.serviceRequestService.updateStatus(
      organizationId,
      serviceRequestId,
      { status: 'In Progress' },
      userId,
    );
  }

  async completeAssignedService(
    organizationId: string,
    staffMemberId: string,
    userId: string,
    serviceRequestId: string,
    input: CompleteAndCloseServiceRequestInput,
  ) {
    const sr = await this.getAssignedServiceById(organizationId, staffMemberId, serviceRequestId);
    const safeInput: CompleteAndCloseServiceRequestInput = {
      ...input,
      isFullCoverage: sr.serviceType === 'Paid Service' ? false : input.isFullCoverage,
      // Field agents cannot self-certify office cash verification or shortfalls
      cashHandedOver: 0,
      handoverCashAmount: 0,
      handoverUpiAmount: 0,
      officeVerifiedCash: 0,
      shortfallReason: null,
      settlementRemarks: null,
      officeNotes: null,
      verifiedBy: sr.technicianName || 'Field Agent',
    };
    return this.serviceRequestService.completeAndClose(
      organizationId,
      serviceRequestId,
      safeInput,
      userId,
    );
  }

  async getTrunkSpares(organizationId: string, staffMemberId: string) {
    const [stock, transfers] = await Promise.all([
      this.sparesService.getStaffTrunk(staffMemberId, organizationId),
      this.sparesService.getTransfers(staffMemberId, 50, organizationId),
    ]);
    return { stock, transfers };
  }

  async returnTrunkSpare(
    organizationId: string,
    staffMemberId: string,
    userId: string,
    input: ReturnPortalSpareInput,
  ) {
    return this.sparesService.returnSparePart(
      {
        staffMemberId,
        sparePartId: input.sparePartId,
        quantity: input.quantity,
        notes: input.notes,
      },
      organizationId,
      userId,
    );
  }

  async getPayments(organizationId: string, staffMemberId: string) {
    const [cashData, srRes] = await Promise.all([
      StaffCashSubmissionsService.listForStaff(organizationId, staffMemberId),
      this.serviceRequestService.list(organizationId, {
        technicianId: staffMemberId,
        status: 'Completed',
        page: 1,
        limit: 200,
      }),
    ]);

    const completedList = srRes.items ?? [];
    const pendingApprovalInvoices = completedList
      .filter((s) => s.approvalStatus === 'pending')
      .map((s) => ({
        serviceRequestId: s.serviceRequestId,
        requestNumber: s.requestNumber,
        billNumber: s.manualBillNumber || s.requestNumber,
        customerName: s.customerName || 'Customer',
        customerPhone: s.customerPhone ?? null,
        serviceType: s.serviceType,
        totalCharges: Number(s.totalCharges ?? 0),
        customerPaidAmount: Number(s.customerPaidAmount ?? 0),
        customerBalanceDue: Number(s.customerBalanceDue ?? 0),
        directOfficeAmount: Number(s.directOfficeAmount ?? 0),
        paymentMode: s.paymentMode ?? null,
        completedDate: s.completedDate ?? null,
      }));

    const customerPendingDues = completedList
      .filter((s) => Number(s.customerBalanceDue ?? 0) > 0)
      .map((s) => ({
        serviceRequestId: s.serviceRequestId,
        requestNumber: s.requestNumber,
        customerName: s.customerName || 'Customer',
        customerPhone: s.customerPhone ?? null,
        totalCharges: Number(s.totalCharges ?? 0),
        customerPaidAmount: Number(s.customerPaidAmount ?? 0),
        customerBalanceDue: Number(s.customerBalanceDue ?? 0),
        completedDate: s.completedDate ?? null,
        approvalStatus: s.approvalStatus ?? 'approved',
      }));

    const pendingApprovalTotal = pendingApprovalInvoices.reduce(
      (sum, inv) => sum + inv.totalCharges,
      0,
    );
    const customerPendingDuesTotal = customerPendingDues.reduce(
      (sum, d) => sum + d.customerBalanceDue,
      0,
    );

    return {
      ...cashData,
      pendingApprovalInvoices,
      customerPendingDues,
      summary: {
        ...cashData.summary,
        pendingApprovalCount: pendingApprovalInvoices.length,
        pendingApprovalTotal,
        customerPendingDuesCount: customerPendingDues.length,
        customerPendingDuesTotal,
      },
    };
  }

  async submitPaymentHandover(
    organizationId: string,
    staffMemberId: string,
    userId: string,
    input: SubmitPortalPaymentInput,
  ) {
    return StaffCashSubmissionsService.submitHandoverRequest(
      organizationId,
      staffMemberId,
      userId,
      {
        submittedCash: input.submittedCash,
        submittedUpi: input.submittedUpi,
        upiReference: input.upiReference ?? null,
        notes: input.notes ?? null,
      },
    );
  }
}
