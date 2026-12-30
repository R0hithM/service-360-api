import { NextFunction, Request, Response, Router } from 'express';
import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
import { JwtPayload } from '../../middlewares/auth';
import { requirePermission } from '../../middlewares/permission';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { ComplaintController } from './complaint.controller';
import { complaintSchemas, ListComplaintsQuery, ListRemarksQuery } from './complaint.schema';

const controller = Container.get(ComplaintController);
const complaintRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// GET /api/complaints/overview - Lightweight KPIs for Complaints overview cards
complaintRouter.get('/overview', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { organizationId } = currentUser(res);
    const rows = (await dbConfig.query(
      `SELECT
         COUNT(*) FILTER (WHERE status IN ('Open', 'Assigned', 'In Progress'))::int AS open,
         COUNT(*) FILTER (WHERE LOWER(COALESCE(priority, '')) = 'critical' AND status NOT IN ('Resolved', 'Cancelled'))::int AS critical,
         COUNT(*) FILTER (WHERE status = 'Resolved' AND updated_date IS NOT NULL AND updated_date >= EXTRACT(EPOCH FROM date_trunc('month', NOW()))::BIGINT)::int AS "resolvedMtd",
         COALESCE(ROUND(AVG(CASE WHEN status = 'Resolved' AND updated_date IS NOT NULL AND updated_date >= created_date THEN (updated_date - created_date) / 3600.0 END)::numeric, 1), 0)::numeric AS "avgResolutionHours"
       FROM complaints
       WHERE organization_id = $1 AND is_deleted = FALSE`,
      [organizationId],
    )) as Array<{ open: number; critical: number; resolvedMtd: number; avgResolutionHours: string | number }>;
    const row = rows[0] ?? { open: 0, critical: 0, resolvedMtd: 0, avgResolutionHours: 0 };
    res.json({
      success: true,
      data: {
        open: Number(row.open || 0),
        critical: Number(row.critical || 0),
        resolvedMtd: Number(row.resolvedMtd || 0),
        avgResolutionHours: Number(row.avgResolutionHours || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) return next(error);
    next(wrapError('Complaints.overview', error));
  }
});

// POST /api/complaints - Create complaint
complaintRouter.post(
  '/',
  validate({ body: complaintSchemas.create }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await controller.create(req.body, organizationId, userId);
      res.status(201).json({
        success: true,
        message: 'Complaint registered successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.create', error));
    }
  }
);

// GET /api/complaints - List complaints with pagination and filters
complaintRouter.get(
  '/',
  validate({ query: complaintSchemas.query }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await controller.list(organizationId, req.query as unknown as ListComplaintsQuery);
      res.json({
        success: true,
        data: result.items,
        pagination: result.pagination,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.list', error));
    }
  }
);

// GET /api/complaints/customer/:customerId - List complaints for a customer
complaintRouter.get(
  '/customer/:customerId',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const { customerId } = req.params;
      const result = await controller.listByCustomer(organizationId, customerId);
      res.json({
        success: true,
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.listByCustomer', error));
    }
  }
);

// GET /api/complaints/remarks/settings - Get organization remark recycle days setting
complaintRouter.get(
  '/remarks/settings',
  requirePermission('remarks:view', 'complaints:view'),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await controller.getRemarkSettings(organizationId);
      res.json({
        success: true,
        data,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.getRemarkSettings', error));
    }
  },
);

// PUT /api/complaints/remarks/settings - Update organization remark recycle days setting
complaintRouter.put(
  '/remarks/settings',
  requirePermission('remarks:edit', 'complaints:edit'),
  validate({ body: complaintSchemas.updateRemarkSettings }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await controller.updateRemarkSettings(
        organizationId,
        Number(req.body.remarkRecycleDays),
      );
      res.json({
        success: true,
        message: `Remark recycle window updated to ${data.remarkRecycleDays} days`,
        data,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.updateRemarkSettings', error));
    }
  },
);

// GET /api/complaints/remarks - List recall remarks with summary KPIs
complaintRouter.get(
  '/remarks',
  requirePermission('remarks:view', 'complaints:view'),
  validate({ query: complaintSchemas.remarksQuery }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await controller.listRemarks(
        organizationId,
        req.query as unknown as ListRemarksQuery,
      );
      res.json({
        success: true,
        data: result.items,
        summary: result.summary,
        remarkRecycleDays: result.remarkRecycleDays ?? 10,
        pagination: result.pagination,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.listRemarks', error));
    }
  },
);

// GET /api/complaints/staff/:staffId/remarks - Staff profile remarks summary & history
complaintRouter.get(
  '/staff/:staffId/remarks',
  requirePermission('remarks:view', 'complaints:view'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const periodRaw = String(req.query.period || 'all');
      const period =
        periodRaw === 'day' || periodRaw === 'week' || periodRaw === 'month'
          ? periodRaw
          : 'all';
      const result = await controller.getStaffRemarks(
        organizationId,
        req.params.staffId,
        period,
      );
      res.json({
        success: true,
        data: result.items,
        summary: result.summary,
        remarkRecycleDays: result.remarkRecycleDays ?? 10,
        pagination: result.pagination,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.getStaffRemarks', error));
    }
  },
);

// POST /api/complaints/:id/close-remark - Close a 10-day remark with classification reason
complaintRouter.post(
  '/:id/close-remark',
  requirePermission('remarks:edit', 'complaints:edit'),
  validate({ params: complaintSchemas.params, body: complaintSchemas.closeRemark }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = currentUser(res);
      const actorName =
        (user as JwtPayload & { name?: string; email?: string }).name ||
        (user as JwtPayload & { email?: string }).email ||
        'Office Admin';
      const result = await controller.closeRemark(
        user.organizationId,
        req.params.id,
        req.body,
        user.userId,
        actorName,
      );
      res.json({
        success: true,
        message: 'Remark closed successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.closeRemark', error));
    }
  },
);

// GET /api/complaints/:id - Get complaint details
complaintRouter.get(
  '/:id',
  validate({ params: complaintSchemas.params }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const { id } = req.params;
      const result = await controller.getById(organizationId, id);
      res.json({
        success: true,
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.getById', error));
    }
  }
);

// PUT /api/complaints/:id - Update complaint / assign technician
complaintRouter.put(
  '/:id',
  validate({ params: complaintSchemas.params, body: complaintSchemas.update }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const { id } = req.params;
      const result = await controller.update(id, req.body, organizationId, userId);
      res.json({
        success: true,
        message: 'Complaint updated successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.update', error));
    }
  }
);

// DELETE /api/complaints/:id - Delete complaint
complaintRouter.delete(
  '/:id',
  validate({ params: complaintSchemas.params }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const { id } = req.params;
      await controller.delete(organizationId, id, userId);
      res.json({
        success: true,
        message: 'Complaint deleted successfully',
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.delete', error));
    }
  }
);

// POST /api/complaints/:id/restore - Restore soft-deleted complaint
complaintRouter.post(
  '/:id/restore',
  validate({ params: complaintSchemas.params }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const { id } = req.params;
      const result = await controller.restore(organizationId, id, userId);
      res.json({
        success: true,
        message: 'Complaint restored successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.restore', error));
    }
  }
);

export default complaintRouter;
