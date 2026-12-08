import { Router, Response } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { StaffController } from './staff.controller';
import { StaffCashSubmissionsService } from './staff-cash-submissions.service';
import { ListStaffQuery, StaffOptionsQuery, staffSchemas } from './staff.schema';

const staffController = Container.get(StaffController);
const staffRouter = Router();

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
      await staffController.options(query.search, query.staffType, query.roleId, organizationId),
    );
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Staff.options', error));
  }
});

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
staffRouter.post('/', validate({ body: staffSchemas.create }), async (req, res, next) => {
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

// DELETE /api/staff/:id — soft delete a staff member.
staffRouter.delete('/:id', validate({ params: staffSchemas.idParams }), async (req, res, next) => {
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
