import { Container, Service } from 'typedi';
import { In, Like } from 'typeorm';
import { dbConfig } from '../../config/db';
import { StaffPortalContext } from '../../middlewares/staff-portal';
import { ApiError } from '../../models/api-error';
import { CustomerProduct } from '../../models/entities/customer-product';
import { CustomerServiceRequest } from '../../models/entities/customer-service-request';
import { CustomerSparePart } from '../../models/entities/customer-spare-part';
import { Expense } from '../../models/entities/expense';
import { Invoice } from '../../models/entities/invoice';
import { ServiceRequestAuditLog } from '../../models/entities/service-request-audit-log';
import { StaffAllowance } from '../../models/entities/staff-allowance';
import { StaffMember } from '../../models/entities/staff-member';
import { StaffPayrollSlip } from '../../models/entities/staff-payroll-slip';
import { StaffSalaryStructure } from '../../models/entities/staff-salary-structure';
import { User } from '../../models/entities/user';
import { hashPassword, verifyPassword } from '../../utils/password';
import { unixSeconds } from '../../utils/unix-time';
import {
  ALLOWED_STATUS_TRANSITIONS,
  CustomerServiceRequestService,
} from '../customer-service-requests/customer-service-request.service';
import { toIstIsoDateStr } from '../customer-products/customer-product.service';
import type { CompleteAndCloseServiceRequestInput } from '../customer-service-requests/customer-service-request.schema';
import { DocumentPdfService } from '../document-pdf/document-pdf.service';
import { DocumentShareService } from '../document-share/document-share.service';
import { InvoiceSettingsService } from '../invoice-settings/invoice-settings.service';
import type { IncomingFile } from '../media/media.schema';
import { MediaService } from '../media/media.service';
import { StaffAttendanceService } from '../staff/staff-attendance.service';
import type { CreateLeaveRequestInput, ShiftActionInput } from '../staff/staff-attendance.schema';
import { StaffCashSubmissionsService } from '../staff/staff-cash-submissions.service';
import { AdminNotificationService } from '../notifications/notifications.service';
import { StaffPerformanceService } from '../staff/staff-performance.service';
import { SessionTrackingService } from '../superadmin/sessions/sessions.service';
import { StaffSparesService } from '../staff-spares/staff-spares.service';
import type {
  CreateAllowanceClaimInput,
  PortalServiceInvoicePdfInput,
  PortalServiceInvoiceShareInput,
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
  private readonly invoiceSettingsService = Container.get(InvoiceSettingsService);
  private readonly documentPdfService = Container.get(DocumentPdfService);
  private readonly documentShareService = Container.get(DocumentShareService);

  private async hydrateProductCategories<
    T extends { serviceRequestId: string; complaintRemarks?: string | null }
  >(organizationId: string, items: T[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (items.length === 0 || !dbConfig.isInitialized) return map;
    const ids = items.map((i) => i.serviceRequestId).filter(Boolean);
    if (ids.length === 0) return map;
    try {
      const rows = (await dbConfig.query(
        `SELECT
           csr.service_request_id AS id,
           COALESCE(
             NULLIF(TRIM(pc.name), ''),
             NULLIF(TRIM(SUBSTRING(csr.complaint_remarks FROM 'Product Category:\\s*([^\\n\\r|]+)')), '')
           ) AS "productCategoryName"
         FROM customer_service_requests csr
         LEFT JOIN customer_products cp ON cp.customer_product_id = csr.customer_product_id
         LEFT JOIN products p ON p.product_id = cp.product_id
         LEFT JOIN product_categories pc ON pc.product_category_id = COALESCE(csr.product_category_id, cp.category_id, p.category_id)
         WHERE csr.organization_id = $1
           AND csr.service_request_id = ANY($2::uuid[])`,
        [organizationId, ids],
      )) as Array<{ id: string; productCategoryName: string | null }>;
      for (const r of rows) {
        if (r.productCategoryName) {
          map.set(r.id, r.productCategoryName);
        }
      }
    } catch {
      // Fall back to remark parsing below
    }
    for (const item of items) {
      if (!map.has(item.serviceRequestId) && item.complaintRemarks) {
        const m = String(item.complaintRemarks).match(/Product Category:\s*([^\n\r|]+)/i);
        if (m?.[1]?.trim()) map.set(item.serviceRequestId, m[1].trim());
      }
    }
    return map;
  }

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
      recentAssignedServices: Array<{
        serviceRequestId: string;
        requestNumber: string;
        customerName: string;
        customerPhone: string | null;
        productName: string | null;
        productCategoryName?: string | null;
        serviceCategory: string;
        serviceType: string;
        serviceLocation: string;
        scheduledDate: string;
        timeSlot: string;
        priority: string;
        status: string;
        createdDate?: number | null;
      }>;
    } | null = null;

    if (staffType === 'Field Agent') {
      const [servicesRes, cashRes, trunkRes] = await Promise.all([
        this.serviceRequestService.list(organizationId, {
          technicianId: staffMemberId,
          page: 1,
          limit: 500,
        }),
        StaffCashSubmissionsService.listForStaff(organizationId, staffMemberId),
        this.sparesService.getStaffTrunk(staffMemberId, organizationId),
      ]);

      const items = servicesRes.items ?? [];
      const currentMonthPrefix = new Date()
        .toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
        .slice(0, 7);
      const activeServices = items.filter(
        (s) => s.status === 'Assigned' || s.status === 'Scheduled' || s.status === 'In Progress',
      );
      const pendingApprovalCash = items
        .filter(
          (s) =>
            s.status === 'Completed' &&
            s.approvalStatus === 'pending' &&
            (s.paymentMode === 'Cash' || !s.paymentMode),
        )
        .reduce((sum, s) => sum + Number(s.customerPaidAmount ?? 0), 0);

      const recentSlice = activeServices.slice(0, 5);
      const recentCatMap = await this.hydrateProductCategories(organizationId, recentSlice);

      fieldOps = {
        assignedOpenCount: items.filter(
          (s) => s.status === 'Assigned' || s.status === 'Scheduled',
        ).length,
        inProgressCount: items.filter((s) => s.status === 'In Progress').length,
        completedThisMonth: items.filter((s) => {
          if (s.status !== 'Completed') return false;
          const dateVal = String(s.completedDate || s.scheduledDate || '');
          return dateVal.startsWith(currentMonthPrefix);
        }).length,
        pendingCashAmount: Number(cashRes.summary?.totalPending ?? 0) + pendingApprovalCash,
        trunkStockItems: trunkRes.filter((item) => Number(item.quantity ?? 0) > 0).length,
        recentAssignedServices: recentSlice.map((s) => ({
          serviceRequestId: s.serviceRequestId,
          requestNumber: s.requestNumber,
          customerName: s.customerName || 'Customer',
          customerPhone: s.customerPhone ?? null,
          productName: s.productName ?? null,
          productCategoryName: recentCatMap.get(s.serviceRequestId) ?? null,
          serviceCategory: s.serviceCategory,
          serviceType: s.serviceType,
          serviceLocation: s.serviceLocation,
          scheduledDate: s.scheduledDate,
          timeSlot: s.timeSlot,
          priority: s.priority,
          status: s.status,
          createdDate: s.createdDate ?? null,
        })),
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

    const [staff, structure, allowances, savedSlip, attendance, expenseRows] = await Promise.all([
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
      dbConfig.getRepository(Expense).find({
        where: {
          organizationId,
          technicianId: staffMemberId,
          expenseDate: Like(`${monthYear}-%`),
        },
        order: { expenseDate: 'DESC', createdDate: 'DESC' },
      }),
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

    const payoutLogs = expenseRows.map((exp) => ({
      expenseId: exp.expenseId,
      expenseNumber: exp.expenseNumber,
      expenseDate: exp.expenseDate,
      category: exp.expenseCategory || 'Other',
      amount: Number(exp.amount || 0),
      paymentMode: exp.paymentMode || 'Cash',
      description: exp.description ?? null,
      notes: exp.notes ?? null,
      status: 'Paid' as const,
    }));

    const totalPaid = payoutLogs.reduce((sum, row) => sum + row.amount, 0);
    const salaryPaid = payoutLogs
      .filter((row) => row.category.toLowerCase().includes('salary'))
      .reduce((sum, row) => sum + row.amount, 0);
    const otherPayouts = Math.max(0, totalPaid - salaryPaid);
    const categories = Array.from(new Set(payoutLogs.map((row) => row.category))).sort((a, b) =>
      a.localeCompare(b),
    );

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
      payoutLogs,
      payoutSummary: {
        totalPaid,
        salaryPaid,
        otherPayouts,
        transactionCount: payoutLogs.length,
        categories,
      },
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
    currentSessionId?: string,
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
    // Sign out other devices, but not the one the password was changed on.
    await Container.get(SessionTrackingService).revokeUserSessions(userId, currentSessionId);
    return { success: true };
  }

  // --- Field Agent Operations ---

  async listAssignedServices(
    organizationId: string,
    staffMemberId: string,
    status?: string,
    filters?: { month?: string; date?: string },
  ) {
    const allRes = await this.serviceRequestService.list(organizationId, {
      technicianId: staffMemberId,
      page: 1,
      limit: 200,
    });
    const allItems = allRes.items ?? [];
    const catMap = await this.hydrateProductCategories(organizationId, allItems);
    for (const s of allItems) {
      (s as unknown as Record<string, unknown>).productCategoryName =
        catMap.get(s.serviceRequestId) ?? null;
    }

    const assignedCount = allItems.filter(
      (s) => s.status === 'Scheduled' || s.status === 'Assigned',
    ).length;
    const inProgressCount = allItems.filter((s) => s.status === 'In Progress').length;
    const pendingApprovalCount = allItems.filter(
      (s) => s.status === 'Completed' && s.approvalStatus === 'pending',
    ).length;
    const allApprovedCompleted = allItems.filter(
      (s) => s.status === 'Completed' && s.approvalStatus !== 'pending',
    );

    const filterDate = filters?.date?.trim() || '';
    const filterMonth = filters?.month?.trim() || '';
    const approvedCompleted = allApprovedCompleted.filter((s) => {
      const refDate = String(s.completedDate || s.scheduledDate || '').slice(0, 10);
      if (filterDate) return refDate === filterDate;
      if (filterMonth) return refDate.startsWith(`${filterMonth}-`);
      return true;
    });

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
    let installedImageUrl: string | null = null;
    let cpImageUrl: string | null = null;

    if (sr.customerProductId) {
      const cp = await dbConfig.getRepository(CustomerProduct).findOne({
        where: { organizationId, customerProductId: sr.customerProductId, isDeleted: false },
      });
      if (cp) {
        catalogProductId = cp.productId ?? null;
        installedImageUrl = cp.installedImageUrl ?? null;
        cpImageUrl = cp.imageUrl ?? null;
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

    const [cpImages, catImages, startImages, completeImages, trunkStock, serviceTypeRows, allServiceTypes] =
      await Promise.all([
        sr.customerProductId
          ? this.mediaService.list(organizationId, 'customer_product_attachment', sr.customerProductId)
          : Promise.resolve([]),
        catalogProductId
          ? this.mediaService.list(organizationId, 'product', catalogProductId)
          : Promise.resolve([]),
        this.mediaService.list(organizationId, 'service_request_start', serviceRequestId),
        this.mediaService.list(organizationId, 'service_request_complete', serviceRequestId),
        this.sparesService.getStaffTrunk(staffMemberId, organizationId),
        sr.serviceCategory
          ? dbConfig.query(
              `SELECT price
               FROM service_types
               WHERE organization_id = $1 AND is_active = TRUE AND LOWER(name) = LOWER($2)
               LIMIT 1`,
              [organizationId, sr.serviceCategory],
            )
          : Promise.resolve([]),
        dbConfig.query(
          `SELECT service_type_id AS id, name, COALESCE(price, 0)::numeric AS price
           FROM service_types
           WHERE organization_id = $1 AND is_active = TRUE
           ORDER BY name ASC`,
          [organizationId],
        ),
      ]);

    const configuredPrice =
      Array.isArray(serviceTypeRows) && serviceTypeRows[0]?.price !== undefined
        ? Number(serviceTypeRows[0].price)
        : 0;
    const isCoveredType = sr.serviceType === 'AMC' || sr.serviceType === 'Warranty';
    const defaultLabourFee = configuredPrice > 0 ? configuredPrice : 0;

    const resolvedProductImages = (() => {
      if (sr.serviceCategory === 'Installation' && !installedImageUrl) {
        if (catImages.length > 0) return [...cpImages, ...catImages];
        if (cpImageUrl) {
          return [
            ...cpImages,
            { mediaId: 'catalog-photo', url: cpImageUrl, originalName: 'Product Photo' },
          ];
        }
        return cpImages;
      }
      if (installedImageUrl) {
        return [
          { mediaId: 'installed-photo', url: installedImageUrl, originalName: 'Installed Product Photo' },
          ...cpImages,
        ];
      }
      return [...cpImages, ...catImages];
    })();

    const activeTrunk = trunkStock.filter((item) => Number(item.quantity ?? 0) > 0);
    const trunkSpareIds = Array.from(
      new Set(activeTrunk.map((item) => item.sparePartId).filter(Boolean)),
    );
    const trunkTaxRateMap = new Map<string, number>();
    if (trunkSpareIds.length > 0 && dbConfig.isInitialized) {
      try {
        const taxRows = (await dbConfig.query(
          `SELECT sp.spare_part_id AS id, COALESCE(t.rate, 0)::numeric AS rate
           FROM spare_parts sp
           LEFT JOIN taxes t ON t.tax_id = sp.tax_id
           WHERE sp.organization_id = $1 AND sp.spare_part_id = ANY($2::uuid[])`,
          [organizationId, trunkSpareIds],
        )) as Array<{ id: string; rate: string | number }>;
        for (const tr of taxRows) {
          const parsed = Number(tr.rate ?? 0);
          trunkTaxRateMap.set(tr.id, Number.isFinite(parsed) && parsed > 0 ? parsed : 0);
        }
      } catch {
        // default 0%
      }
    }

    return {
      ...sr,
      defaultLabourFee,
      serviceTypes: Array.isArray(allServiceTypes)
        ? allServiceTypes.map((st: { id: string; name: string; price: string | number }) => ({
            id: String(st.id),
            name: String(st.name),
            price: Number(st.price ?? 0),
          }))
        : [],
      productColor,
      warrantyStatus,
      warrantyEndDate,
      productImages: resolvedProductImages,
      startImages,
      completeImages,
      trunkStock: activeTrunk.map((item) => ({
        ...item,
        taxRate: trunkTaxRateMap.get(item.sparePartId) ?? 0,
      })),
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
    await dbConfig.transaction(async (manager) => {
      const repo = manager.getRepository(CustomerServiceRequest);
      const entity = await repo.findOne({
        where: { organizationId, serviceRequestId, isDeleted: false },
        lock: { mode: 'pessimistic_write' },
      });
      if (!entity || entity.technicianId !== staffMemberId) {
        throw new ApiError('Forbidden', 'Forbidden: service request is not assigned to you', 403);
      }

      if (entity.status !== 'In Progress') {
        const allowed = ALLOWED_STATUS_TRANSITIONS[entity.status] || [];
        if (!allowed.includes('In Progress')) {
          throw new ApiError(
            'ServiceRequest.updateStatus',
            `Invalid status transition from '${entity.status}' to 'In Progress'. Allowed transitions: ${allowed.length > 0 ? allowed.join(', ') : 'none (terminal state)'}`,
          );
        }
      }

      const now = unixSeconds();
      const prevStatus = entity.status;
      entity.productVerified = input?.productVerified ?? true;
      if (input?.verificationNotes) {
        const prefix = entity.internalNotes ? `${entity.internalNotes}\n` : '';
        entity.internalNotes = `${prefix}[Agent Start Verification]: ${input.verificationNotes}`;
      }

      const scanned = input?.scannedSerialCode?.trim() || '';
      if (scanned) {
        let expectedSerial: string | null = null;
        if (entity.customerProductId) {
          const cp = await manager.getRepository(CustomerProduct).findOne({
            where: { organizationId, customerProductId: entity.customerProductId, isDeleted: false },
          });
          expectedSerial = cp?.serialNumber?.trim() || null;
        }
        const matched = Boolean(
          expectedSerial && scanned.toLowerCase() === expectedSerial.toLowerCase(),
        );
        entity.verifiedSerialCode = scanned;
        entity.barcodeVerificationMethod = input?.barcodeVerificationMethod ?? 'manual_entry';
        entity.barcodeVerified = matched;
        entity.barcodeVerifiedAt = now;

        await manager.getRepository(ServiceRequestAuditLog).save(
          manager.getRepository(ServiceRequestAuditLog).create({
            organizationId,
            serviceRequestId,
            action: 'barcode_verification',
            fromStatus: prevStatus,
            toStatus: 'In Progress',
            notes: `Code "${scanned}" via ${entity.barcodeVerificationMethod} — ${matched ? 'VERIFIED (Matched)' : expectedSerial ? `MISMATCH (Expected ${expectedSerial})` : 'Recorded (No product serial on file)'}`,
            actorUserId: userId,
            actorName: entity.technicianName ?? null,
            createdDate: now,
          }),
        );
      } else {
        entity.verifiedSerialCode = null;
        entity.barcodeVerificationMethod = null;
        entity.barcodeVerified = false;
        entity.barcodeVerifiedAt = null;
      }

      entity.status = 'In Progress';
      entity.startedDate = toIstIsoDateStr(new Date());
      entity.startedAt = now;
      entity.updatedBy = userId;
      entity.updatedDate = now;
      await repo.save(entity);

      if (prevStatus !== 'In Progress') {
        await manager.getRepository(ServiceRequestAuditLog).save(
          manager.getRepository(ServiceRequestAuditLog).create({
            organizationId,
            serviceRequestId,
            action: 'status_change',
            fromStatus: prevStatus,
            toStatus: 'In Progress',
            notes: 'Started work via Field Agent Portal',
            actorUserId: userId,
            actorName: entity.technicianName ?? null,
            createdDate: now,
          }),
        );
      }
    });

    return this.serviceRequestService.getById(organizationId, serviceRequestId);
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
    const result = await this.serviceRequestService.completeAndClose(
      organizationId,
      serviceRequestId,
      safeInput,
      userId,
    );
    void AdminNotificationService.create({
      organizationId,
      eventType: 'service_completed',
      title: `Service Completed: ${sr.requestNumber}`,
      message: `${sr.technicianName || 'Field Agent'} completed service ${sr.requestNumber} for ${sr.customerName || 'Customer'}.`,
      actorName: sr.technicianName || 'Field Agent',
      referenceId: serviceRequestId,
      referenceRoute: '/services',
    });
    return result;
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

    const invoiceIds = Array.from(
      new Set(
        completedList
          .map((s) => s.invoiceId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    );
    const linkedInvoices =
      invoiceIds.length > 0
        ? await dbConfig.getRepository(Invoice).find({
            where: { organizationId, invoiceId: In(invoiceIds), isDeleted: false },
            select: ['invoiceId', 'amountPaid', 'balanceDue'],
          })
        : [];
    const invoiceMap = new Map(linkedInvoices.map((inv) => [inv.invoiceId, inv]));

    const customerPendingDues = completedList
      .map((s) => {
        const linkedInv = s.invoiceId ? invoiceMap.get(s.invoiceId) : undefined;
        const liveBalanceDue = linkedInv
          ? Math.max(0, Number(linkedInv.balanceDue ?? 0))
          : Math.max(0, Number(s.customerBalanceDue ?? 0));
        const livePaidAmount = linkedInv
          ? Math.max(0, Number(linkedInv.amountPaid ?? 0))
          : Math.max(0, Number(s.customerPaidAmount ?? 0));
        return {
          serviceRequestId: s.serviceRequestId,
          requestNumber: s.requestNumber,
          customerName: s.customerName || 'Customer',
          customerPhone: s.customerPhone ?? null,
          totalCharges: Number(s.totalCharges ?? 0),
          customerPaidAmount: livePaidAmount,
          customerBalanceDue: liveBalanceDue,
          completedDate: s.completedDate ?? null,
          approvalStatus: s.approvalStatus ?? 'approved',
        };
      })
      .filter((d) => d.customerBalanceDue > 0);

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

  private async assertCompletedAssignedService(
    organizationId: string,
    staffMemberId: string,
    serviceRequestId: string,
  ) {
    const sr = await this.getAssignedServiceById(organizationId, staffMemberId, serviceRequestId);
    if (sr.status !== 'Completed') {
      throw new ApiError(
        'StaffPortal.invoice',
        'Invoice is available only after the service is completed/submitted',
        400,
      );
    }
    return sr;
  }

  async getServiceInvoiceData(
    organizationId: string,
    staffMemberId: string,
    serviceRequestId: string,
  ) {
    const sr = await this.assertCompletedAssignedService(
      organizationId,
      staffMemberId,
      serviceRequestId,
    );

    const invoiceRepo = dbConfig.getRepository(Invoice);
    const [invRow, spareRows, branding] = await Promise.all([
      sr.invoiceId
        ? invoiceRepo.findOne({ where: { organizationId, invoiceId: sr.invoiceId, isDeleted: false } })
        : invoiceRepo.findOne({
            where: {
              organizationId,
              sourceType: In(['service_closure', 'service_booking', 'service_request']),
              sourceId: serviceRequestId,
              isDeleted: false,
            },
            order: { createdDate: 'DESC' },
          }),
      dbConfig.getRepository(CustomerSparePart).find({
        where: { organizationId, serviceRequestId, isDeleted: false },
        order: { createdDate: 'ASC' },
      }),
      this.invoiceSettingsService.getBranding(organizationId),
    ]);

    const invoice = invRow
      ? {
          id: invRow.invoiceId,
          invoiceId: invRow.invoiceId,
          invoiceNumber: invRow.invoiceNumber,
          customerId: invRow.customerId,
          customerName: invRow.customerName,
          customerPhone: invRow.customerPhone,
          customerEmail: invRow.customerEmail,
          customerAddress: invRow.customerAddress,
          invoiceCategory: invRow.invoiceCategory,
          sourceType: invRow.sourceType,
          sourceId: invRow.sourceId,
          invoiceDate: invRow.invoiceDate,
          dueDate: invRow.dueDate,
          subtotal: invRow.subtotal,
          taxAmount: invRow.taxAmount,
          discountAmount: invRow.discountAmount,
          exchangeAmount: invRow.exchangeAmount,
          grandTotal: invRow.grandTotal,
          amountPaid: invRow.amountPaid,
          balanceDue: invRow.balanceDue,
          status: invRow.status,
          paymentTerms: invRow.paymentTerms,
          notes: invRow.notes,
        }
      : null;

    const spareIdsForTax = Array.from(
      new Set(spareRows.map((sp) => sp.sparePartId).filter((id): id is string => Boolean(id))),
    );
    const spareTaxMap = new Map<string, number>();
    if (spareIdsForTax.length > 0 && dbConfig.isInitialized) {
      try {
        const taxRows = (await dbConfig.query(
          `SELECT sp.spare_part_id AS id, COALESCE(t.rate, 0)::numeric AS rate
           FROM spare_parts sp
           LEFT JOIN taxes t ON t.tax_id = sp.tax_id
           WHERE sp.organization_id = $1 AND sp.spare_part_id = ANY($2::uuid[])`,
          [organizationId, spareIdsForTax],
        )) as Array<{ id: string; rate: string | number }>;
        for (const tr of taxRows) {
          const parsed = Number(tr.rate ?? 0);
          spareTaxMap.set(tr.id, Number.isFinite(parsed) && parsed > 0 ? parsed : 0);
        }
      } catch {
        // default 0%
      }
    }

    const usedParts = spareRows.map((sp) => ({
      customerSpareId: sp.customerSparePartId,
      partName: sp.partName,
      quantity: sp.quantity,
      unitPrice: Number(sp.unitPrice ?? 0),
      gstRate: sp.sparePartId ? (spareTaxMap.get(sp.sparePartId) ?? 0) : 0,
      totalAmount: Number(sp.totalPrice ?? Number(sp.unitPrice ?? 0) * Math.max(1, sp.quantity)),
      serviceRequestId: sp.serviceRequestId,
    }));

    return {
      serviceRequest: sr,
      invoice,
      usedParts,
      branding,
    };
  }

  async generateServiceInvoicePdf(
    organizationId: string,
    staffMemberId: string,
    serviceRequestId: string,
    input: PortalServiceInvoicePdfInput,
  ) {
    const sr = await this.assertCompletedAssignedService(
      organizationId,
      staffMemberId,
      serviceRequestId,
    );
    const documentId = sr.invoiceId || serviceRequestId;
    return this.documentPdfService.generateOrGetCachedPdf(organizationId, {
      documentType: 'sales_invoice',
      documentId,
      documentVersion: 1,
      templateName: input.templateName,
      templateVersion: input.templateVersion,
      filename: input.filename,
      html: input.html,
    });
  }

  async createServiceInvoiceShareLink(
    organizationId: string,
    staffMemberId: string,
    userId: string,
    serviceRequestId: string,
    input: PortalServiceInvoiceShareInput,
  ) {
    const sr = await this.assertCompletedAssignedService(
      organizationId,
      staffMemberId,
      serviceRequestId,
    );
    const documentId = sr.invoiceId || serviceRequestId;
    return this.documentShareService.createShareLink(organizationId, userId, {
      documentType: 'sales_invoice',
      documentId,
      documentNumber: input.documentNumber || sr.manualBillNumber || sr.requestNumber,
      templateName: input.templateName,
      templateVersion: input.templateVersion,
      brandingSnapshot: input.brandingSnapshot,
      documentData: input.documentData,
      html: input.html,
      expiresInDays: input.expiresInDays,
    });
  }
}
