import { Router, Response } from 'express';
import { Container } from 'typedi';
import { z } from 'zod';
import { JwtPayload } from '../../middlewares/auth';
import { requirePermission } from '../../middlewares/permission';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';
import { StaffCashSubmissionsService } from './staff-cash-submissions.service';
import { StaffAttendanceService } from './staff-attendance.service';
import { staffAttendanceSchemas } from './staff-attendance.schema';
import { StaffPerformanceService } from './staff-performance.service';
import {
  BulkAssignTargetsInput,
  CopyStaffTargetsInput,
  StaffPerformanceQuery,
  UpsertStaffTargetsInput,
  staffPerformanceSchemas,
} from './staff-performance.schema';
import { ListStaffQuery, StaffOptionsQuery, staffSchemas } from './staff.schema';

const staffController = Container.get(StaffController);
const staffService = Container.get(StaffService);
const staffRouter = Router();
const changePortalPasswordSchema = z
  .object({
    password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  })
  .strict();

const requestPortalEmailOtpSchema = z
  .object({
    email: z.string().trim().email('Please enter a valid email address').max(255),
  })
  .strict();

const verifyPortalEmailChangeSchema = z
  .object({
    email: z.string().trim().email('Please enter a valid email address').max(255),
    otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
  })
  .strict();

const upsertSalaryStructureSchema = z
  .object({
    basicSalary: z.coerce.number().min(0),
    hra: z.coerce.number().min(0).default(0),
    conveyanceAllowance: z.coerce.number().min(0).default(0),
    medicalAllowance: z.coerce.number().min(0).optional(),
    specialAllowance: z.coerce.number().min(0).default(0),
    pfDeduction: z.coerce.number().min(0).default(0),
    esiDeduction: z.coerce.number().min(0).optional(),
    tdsDeduction: z.coerce.number().min(0).optional(),
    bankAccountNumber: z.string().max(64).nullable().optional(),
    ifscCode: z.string().max(32).nullable().optional(),
    panNumber: z.string().max(32).nullable().optional(),
    uanNumber: z.string().max(32).nullable().optional(),
  })
  .strict();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// GET /api/staff — paginated, filterable list.
staffRouter.get('/', validate({ query: staffSchemas.list }), async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const query = req.query as unknown as ListStaffQuery;
    const result = await staffController.list(
      query.page,
      query.limit,
      query.search,
      query.staffType,
      query.roleId,
      query.isActive,
      query.sortBy,
      query.sortOrder,
      organizationId,
    );
    res.json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Staff.list', error));
  }
});

// GET /api/staff/overview — lightweight KPIs for Staff List overview cards.
staffRouter.get('/overview', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const stats = await staffController.stats(organizationId);
    const fieldAgents = stats.byStaffType?.find((t) => t.staffType === 'Field Agent')?.count ?? 0;
    const officeSalesStaff = stats.byStaffType?.find((t) => t.staffType === 'Office / Sales Staff')?.count ?? 0;
    res.json({
      success: true,
      data: {
        total: Number(stats.total || 0),
        fieldAgents: Number(fieldAgents),
        officeSalesStaff: Number(officeSalesStaff),
        active: Number(stats.active || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Staff.overview', error));
  }
});

// GET /api/staff/stats — list KPIs. Registered before /:id.
staffRouter.get('/stats', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    res.json(await staffController.stats(organizationId));
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Staff.stats', error));
  }
});

// GET /api/staff/options — lightweight dropdown options (no pagination).
// Registered before /:id so the literal 'options' path is not captured by the
// id param.
staffRouter.get('/options', validate({ query: staffSchemas.options }), async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const query = req.query as unknown as StaffOptionsQuery;
    res.json(
      await staffController.options(
        query.search,
        query.staffType,
        query.roleId,
        query.forErpRegistration,
        organizationId,
      ),
    );
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Staff.options', error));
  }
});

// GET /api/staff/performance — organization-wide staff performance & target attainment.
staffRouter.get(
  '/performance',
  validate({ query: staffPerformanceSchemas.query }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as StaffPerformanceQuery;
      const data = await StaffPerformanceService.getTeamPerformance(organizationId, query);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.performance', error));
    }
  },
);

// POST /api/staff/targets/bulk — assign monthly KPI targets to multiple staff of the same type.
staffRouter.post(
  '/targets/bulk',
  requirePermission('staff:edit'),
  validate({ body: staffPerformanceSchemas.bulkAssign }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const body = req.body as BulkAssignTargetsInput;
      const data = await StaffPerformanceService.bulkAssignTargets(organizationId, body, userId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.targetsBulk', error));
    }
  },
);

// POST /api/staff/targets/copy — copy targets from one month to another.
staffRouter.post(
  '/targets/copy',
  requirePermission('staff:edit'),
  validate({ body: staffPerformanceSchemas.copyTargets }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const body = req.body as CopyStaffTargetsInput;
      const data = await StaffPerformanceService.copyPreviousMonthTargets(
        organizationId,
        body,
        userId,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.targetsCopy', error));
    }
  },
);

// GET /api/staff/attendance/logs — global paginated attendance log with GPS & override audit.
staffRouter.get(
  '/attendance/logs',
  validate({ query: staffAttendanceSchemas.globalLogsQuery }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await StaffAttendanceService.getGlobalAttendanceLogs(
        organizationId,
        req.query as Record<string, unknown>,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('StaffAttendance.getGlobalLogs', error));
    }
  },
);

// GET /api/staff/attendance/team — organization-wide monthly attendance, week-off & leave roster.
staffRouter.get(
  '/attendance/team',
  validate({ query: staffAttendanceSchemas.teamQuery }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const year = Number(req.query.year);
      const month = Number(req.query.month);
      const staffType =
        typeof req.query.staffType === 'string' ? req.query.staffType : undefined;
      const staffId =
        typeof req.query.staffId === 'string' ? req.query.staffId : undefined;
      const data = await StaffAttendanceService.getTeamMonthlyRoster(
        organizationId,
        year,
        month,
        { staffType, staffId },
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('StaffAttendance.getTeamRoster', error));
    }
  },
);

// GET /api/staff/:id/performance — individual staff profile performance & targets.
staffRouter.get(
  '/:id/performance',
  validate({ params: staffSchemas.idParams, query: staffPerformanceSchemas.query }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as StaffPerformanceQuery;
      const data = await StaffPerformanceService.getStaffPerformance(
        organizationId,
        String(req.params.id),
        query,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.profilePerformance', error));
    }
  },
);

// PUT /api/staff/:id/targets — upsert monthly targets for a staff member (and optional peers).
staffRouter.put(
  '/:id/targets',
  validate({ params: staffSchemas.idParams, body: staffPerformanceSchemas.upsertTargets }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const body = req.body as UpsertStaffTargetsInput;
      const data = await StaffPerformanceService.upsertStaffTargets(
        organizationId,
        String(req.params.id),
        body,
        userId,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.upsertTargets', error));
    }
  },
);

// GET /api/staff/:id/cash-submissions — list pending & settled service cash submissions for field agent.
staffRouter.get(
  '/:id/cash-submissions',
  validate({ params: staffSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await StaffCashSubmissionsService.listForStaff(organizationId, req.params.id);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.listCashSubmissions', error));
    }
  },
);

// POST /api/staff/:id/cash-submissions/settle — settle/submit payout FIFO across pending service invoices.
staffRouter.post(
  '/:id/cash-submissions/settle',
  validate({ params: staffSchemas.idParams, body: staffSchemas.settleCash }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await StaffCashSubmissionsService.settleForStaff(
        organizationId,
        req.params.id,
        req.body,
        userId,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.settleCashSubmissions', error));
    }
  },
);

staffRouter.post(
  '/:id/cash-submissions/handovers/:handoverId/approve',
  validate({
    params: z.object({ id: z.string().uuid(), handoverId: z.string().uuid() }),
  }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await StaffCashSubmissionsService.approveHandoverRequest(
        organizationId,
        req.params.id,
        req.params.handoverId,
        userId,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.approveCashHandover', error));
    }
  },
);

staffRouter.post(
  '/:id/cash-submissions/handovers/:handoverId/reject',
  validate({
    params: z.object({ id: z.string().uuid(), handoverId: z.string().uuid() }),
    body: z.object({ reason: z.string().trim().max(500).optional().nullable() }).optional(),
  }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await StaffCashSubmissionsService.rejectHandoverRequest(
        organizationId,
        req.params.id,
        req.params.handoverId,
        userId,
        req.body?.reason,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.rejectCashHandover', error));
    }
  },
);

// GET /api/staff/:id/attendance — monthly attendance calendar, summary, shift state & leave requests.
staffRouter.get(
  '/:id/attendance',
  validate({ params: staffSchemas.idParams, query: staffAttendanceSchemas.monthQuery }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const year = Number(req.query.year);
      const month = Number(req.query.month);
      const data = await StaffAttendanceService.getMonthlyAttendance(
        organizationId,
        req.params.id,
        year,
        month,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('StaffAttendance.getMonthly', error));
    }
  },
);

// GET /api/staff/:id/attendance/yearly — 12-month overview breakdown.
staffRouter.get(
  '/:id/attendance/yearly',
  validate({ params: staffSchemas.idParams, query: staffAttendanceSchemas.yearQuery }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const year = Number(req.query.year);
      const data = await StaffAttendanceService.getYearlyOverview(
        organizationId,
        req.params.id,
        year,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('StaffAttendance.getYearly', error));
    }
  },
);

// POST /api/staff/:id/attendance/shift — admin override login, break request, break start, break end, logout.
staffRouter.post(
  '/:id/attendance/shift',
  requirePermission('staff:edit', 'staff:create'),
  validate({ params: staffSchemas.idParams, body: staffAttendanceSchemas.shiftAction }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await StaffAttendanceService.recordShiftAction(
        organizationId,
        req.params.id,
        req.body,
        userId,
        { isAdminOverride: true },
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('StaffAttendance.shiftAction', error));
    }
  },
);

// PUT /api/staff/:id/attendance/week-offs — mark, move, remove, or toggle weekday week-offs.
staffRouter.put(
  '/:id/attendance/week-offs',
  validate({ params: staffSchemas.idParams, body: staffAttendanceSchemas.weekOffMutation }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await StaffAttendanceService.updateWeekOffs(
        organizationId,
        req.params.id,
        req.body,
        userId,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('StaffAttendance.weekOff', error));
    }
  },
);

// POST /api/staff/:id/leaves — apply leave (supports single date or range, excludes week-offs).
staffRouter.post(
  '/:id/leaves',
  validate({ params: staffSchemas.idParams, body: staffAttendanceSchemas.createLeave }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await StaffAttendanceService.applyLeave(
        organizationId,
        req.params.id,
        req.body,
        userId,
      );
      res.status(201).json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('StaffLeave.apply', error));
    }
  },
);

// PATCH /api/staff/:id/leaves/:leaveId — edit, approve, reject, or cancel leave (even after approval).
staffRouter.patch(
  '/:id/leaves/:leaveId',
  validate({ params: staffAttendanceSchemas.leaveParams, body: staffAttendanceSchemas.updateLeave }),
  async (req, res, next) => {
    try {
      const { organizationId, userId, roleId } = currentUser(res);
      const data = await StaffAttendanceService.updateLeave(
        organizationId,
        req.params.id,
        req.params.leaveId,
        req.body,
        { userId, roleId },
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('StaffLeave.update', error));
    }
  },
);

// GET /api/staff/:id — fetch a single staff member.
staffRouter.get('/:id', validate({ params: staffSchemas.idParams }), async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    res.json(await staffController.getById(req.params.id, organizationId));
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Staff.getById', error));
  }
});

// POST /api/staff — create a staff member.
staffRouter.post('/', requirePermission('staff:create'), validate({ body: staffSchemas.create }), async (req, res, next) => {
  try {
    const { organizationId, userId } = currentUser(res);
    const result = await staffController.create(req.body, organizationId, userId);
    res.status(201).json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Staff.create', error));
  }
});

// PUT /api/staff/:id — update a staff profile.
staffRouter.put(
  '/:id',
  requirePermission('staff:edit'),
  validate({ params: staffSchemas.idParams, body: staffSchemas.update }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await staffController.update(req.params.id, req.body, organizationId, userId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.update', error));
    }
  },
);

// GET /api/staff/:id/salary-structure — read staff salary & financial structure.
staffRouter.get(
  '/:id/salary-structure',
  validate({ params: staffSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await staffService.getSalaryStructure(req.params.id, organizationId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.getSalaryStructure', error));
    }
  },
);

// PUT /api/staff/:id/salary-structure — upsert staff salary & financial structure.
staffRouter.put(
  '/:id/salary-structure',
  requirePermission('staff:edit'),
  validate({ params: staffSchemas.idParams, body: upsertSalaryStructureSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await staffService.upsertSalaryStructure(
        req.params.id,
        req.body,
        organizationId,
        userId,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.upsertSalaryStructure', error));
    }
  },
);

// POST /api/staff/:id/send-activation — send activation email with Set Password link.
staffRouter.post(
  '/:id/send-activation',
  requirePermission('staff:create', 'staff:edit'),
  validate({ params: staffSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      const data = await staffService.sendActivationEmail(
        req.params.id,
        organizationId,
        userId,
        origin,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.sendActivationEmail', error));
    }
  },
);

// POST /api/staff/:id/portal-password — change or initialize Staff Portal password.
staffRouter.post(
  '/:id/portal-password',
  requirePermission('staff:change_password'),
  validate({ params: staffSchemas.idParams, body: changePortalPasswordSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await staffService.changePortalPassword(
        req.params.id,
        req.body.password,
        organizationId,
        userId,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.changePortalPassword', error));
    }
  },
);

// POST /api/staff/:id/portal-email/request-otp — send OTP to proposed new login email.
staffRouter.post(
  '/:id/portal-email/request-otp',
  requirePermission('staff:change_password'),
  validate({ params: staffSchemas.idParams, body: requestPortalEmailOtpSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await staffService.requestPortalEmailChangeOtp(
        req.params.id,
        req.body.email,
        organizationId,
        userId,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.requestPortalEmailChangeOtp', error));
    }
  },
);

// POST /api/staff/:id/portal-email/verify — verify OTP and update staff + login email.
staffRouter.post(
  '/:id/portal-email/verify',
  requirePermission('staff:change_password'),
  validate({ params: staffSchemas.idParams, body: verifyPortalEmailChangeSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await staffService.confirmPortalEmailChange(
        req.params.id,
        req.body.email,
        req.body.otp,
        organizationId,
        userId,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Staff.confirmPortalEmailChange', error));
    }
  },
);

// DELETE /api/staff/:id — soft delete a staff member.
staffRouter.delete('/:id', requirePermission('staff:edit'), validate({ params: staffSchemas.idParams }), async (req, res, next) => {
  try {
    const { organizationId, userId } = currentUser(res);
    res.json(await staffController.softDelete(req.params.id, organizationId, userId));
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Staff.softDelete', error));
  }
});

export default staffRouter;
