import { NextFunction, Request, Response, Router } from 'express';
import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
import { JwtPayload } from '../../middlewares/auth';
import { requirePermission } from '../../middlewares/permission';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { CustomerServiceRequestController } from './customer-service-request.controller';
import { customerServiceRequestSchemas } from './customer-service-request.schema';
import {
  workQueueSchemas,
  type ApproveAndSettleInput,
  type BulkAssignInput,
  type BulkRescheduleInput,
  type MarkPaymentReceivedInput,
  type RejectApprovalInput,
  type ReopenServiceRequestInput,
  type WorkQueueQuery,
  type WorkQueueTransitionInput,
} from './service-work-queue.schema';
import { ServiceWorkQueueService } from './service-work-queue.service';
import { ServiceBulkImportService, serviceBulkImportBodySchema } from './service-bulk-import.service';

const controller = Container.get(CustomerServiceRequestController);
const customerServiceRequestsRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// POST /api/customer-service-requests - Create service request
customerServiceRequestsRouter.post(
  '/',
  requirePermission('services:create'),
  validate({ body: customerServiceRequestSchemas.create }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await controller.create(req.body, organizationId, userId);
      res.status(201).json({
        success: true,
        message: 'Service request created successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerServiceRequests.create', error));
    }
  }
);

// GET /api/customer-service-requests - List service requests
customerServiceRequestsRouter.get(
  '/',
  validate({ query: customerServiceRequestSchemas.query }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const { status, serviceType, priority, customerId, technicianId, search, tab, scheduledDate, schedulePeriod, page, limit } = req.query as {
        status?: string;
        serviceType?: string;
        priority?: string;
        customerId?: string;
        technicianId?: string;
        search?: string;
        tab?: string;
        scheduledDate?: string;
        schedulePeriod?: string;
        page?: number;
        limit?: number;
      };
      const result = await controller.list(
        status,
        serviceType,
        priority,
        customerId,
        search,
        tab,
        scheduledDate,
        schedulePeriod,
        page ? Number(page) : undefined,
        limit ? Number(limit) : undefined,
        organizationId,
        technicianId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerServiceRequests.list', error));
    }
  }
);

// POST /api/customer-service-requests/bulk-import — Reminders & Historical Service Calls CSV import
customerServiceRequestsRouter.post(
  '/bulk-import',
  requirePermission('services:create'),
  validate({ body: serviceBulkImportBodySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const service = Container.get(ServiceBulkImportService);
      const data = await service.run(organizationId, userId, req.body);
      res.status(200).json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerServiceRequests.bulkImport', error));
    }
  },
);

// GET /api/customer-service-requests/work-queue/summary — Summary cards + 7 tab counts
customerServiceRequestsRouter.get(
  '/work-queue/summary',
  validate({ query: workQueueSchemas.summaryQuery }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const limitDays = Number(req.query.settlementDelayLimitDays || 2);
      const data = await ServiceWorkQueueService.getSummary(organizationId, limitDays);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('WorkQueue.summary', error));
    }
  },
);

// GET /api/customer-service-requests/work-queue — Server-paginated & filtered work-queue
customerServiceRequestsRouter.get(
  '/work-queue',
  validate({ query: workQueueSchemas.query }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as WorkQueueQuery;
      const data = await ServiceWorkQueueService.list(organizationId, query);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('WorkQueue.list', error));
    }
  },
);

// POST /api/customer-service-requests/work-queue/bulk-assign
customerServiceRequestsRouter.post(
  '/work-queue/bulk-assign',
  requirePermission('services:assign', 'services:edit'),
  validate({ body: workQueueSchemas.bulkAssign }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId, email } = currentUser(res);
      const { actorName } = await ServiceWorkQueueService.resolveActor(organizationId, userId, email);
      const data = await ServiceWorkQueueService.bulkAssign(
        organizationId,
        req.body as BulkAssignInput,
        userId,
        actorName,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('WorkQueue.bulkAssign', error));
    }
  },
);

// POST /api/customer-service-requests/work-queue/bulk-reschedule
customerServiceRequestsRouter.post(
  '/work-queue/bulk-reschedule',
  requirePermission('services:assign', 'services:edit'),
  validate({ body: workQueueSchemas.bulkReschedule }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId, email } = currentUser(res);
      const { actorName } = await ServiceWorkQueueService.resolveActor(organizationId, userId, email);
      const data = await ServiceWorkQueueService.bulkReschedule(
        organizationId,
        req.body as BulkRescheduleInput,
        userId,
        actorName,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('WorkQueue.bulkReschedule', error));
    }
  },
);

// POST /api/customer-service-requests/work-queue/approve
customerServiceRequestsRouter.post(
  '/work-queue/approve',
  requirePermission('services:approve'),
  validate({ body: workQueueSchemas.approve }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId, email } = currentUser(res);
      const { actorName } = await ServiceWorkQueueService.resolveActor(
        organizationId,
        userId,
        email,
      );
      const data = await ServiceWorkQueueService.approveAndSettle(
        organizationId,
        req.body as ApproveAndSettleInput,
        userId,
        actorName,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('WorkQueue.approve', error));
    }
  },
);

// POST /api/customer-service-requests/work-queue/reject
customerServiceRequestsRouter.post(
  '/work-queue/reject',
  requirePermission('services:approve'),
  validate({ body: workQueueSchemas.reject }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId, email } = currentUser(res);
      const { actorName } = await ServiceWorkQueueService.resolveActor(
        organizationId,
        userId,
        email,
      );
      const data = await ServiceWorkQueueService.rejectToAssigned(
        organizationId,
        req.body as RejectApprovalInput,
        userId,
        actorName,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('WorkQueue.reject', error));
    }
  },
);

// POST /api/customer-service-requests/work-queue/mark-received
customerServiceRequestsRouter.post(
  '/work-queue/mark-received',
  validate({ body: workQueueSchemas.markReceived }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId, email } = currentUser(res);
      const { actorName, isAccountsOrAdmin } = await ServiceWorkQueueService.resolveActor(
        organizationId,
        userId,
        email,
      );
      if (!isAccountsOrAdmin) {
        return next(
          new ApiError('WorkQueue.markReceived', 'Only Accounts or Admin roles can mark payment as received'),
        );
      }
      const data = await ServiceWorkQueueService.markPaymentReceived(
        organizationId,
        req.body as MarkPaymentReceivedInput,
        userId,
        actorName,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('WorkQueue.markReceived', error));
    }
  },
);

// POST /api/customer-service-requests/:id/reopen
customerServiceRequestsRouter.post(
  '/:id/reopen',
  validate({ body: workQueueSchemas.reopen }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId, email } = currentUser(res);
      const { actorName, isAccountsOrAdmin } = await ServiceWorkQueueService.resolveActor(
        organizationId,
        userId,
        email,
      );
      if (!isAccountsOrAdmin) {
        return next(
          new ApiError('WorkQueue.reopen', 'Only Accounts or Admin roles can reopen service calls'),
        );
      }
      const data = await ServiceWorkQueueService.reopen(
        organizationId,
        String(req.params.id),
        req.body as ReopenServiceRequestInput,
        userId,
        actorName,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('WorkQueue.reopen', error));
    }
  },
);

// POST /api/customer-service-requests/:id/transition
customerServiceRequestsRouter.post(
  '/:id/transition',
  validate({ body: workQueueSchemas.transition }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId, email } = currentUser(res);
      const { actorName } = await ServiceWorkQueueService.resolveActor(organizationId, userId, email);
      const data = await ServiceWorkQueueService.transitionStatus(
        organizationId,
        String(req.params.id),
        req.body as WorkQueueTransitionInput,
        userId,
        actorName,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('WorkQueue.transition', error));
    }
  },
);

// GET /api/customer-service-requests/:id/audit-logs
customerServiceRequestsRouter.get(
  '/:id/audit-logs',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await ServiceWorkQueueService.getAuditLogs(
        organizationId,
        String(req.params.id),
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('WorkQueue.auditLogs', error));
    }
  },
);

// GET /api/customer-service-requests/management-overview - Lightweight KPIs for Service Management cards
customerServiceRequestsRouter.get('/management-overview', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { organizationId } = currentUser(res);
    const rows = (await dbConfig.query(
      `SELECT
         COUNT(*) FILTER (WHERE status NOT IN ('Completed', 'Cancelled'))::int AS "activeCalls",
         COUNT(*) FILTER (WHERE status = 'In Progress')::int AS "inProgress",
         COUNT(*) FILTER (WHERE status = 'Completed')::int AS completed,
         COUNT(*) FILTER (WHERE status NOT IN ('Completed', 'Cancelled') AND LOWER(COALESCE(priority, '')) IN ('critical', 'urgent', 'high'))::int AS "slaBreachRisk"
       FROM customer_service_requests
       WHERE organization_id = $1 AND is_deleted = FALSE`,
      [organizationId],
    )) as Array<{ activeCalls: number; inProgress: number; completed: number; slaBreachRisk: number }>;
    const row = rows[0] ?? { activeCalls: 0, inProgress: 0, completed: 0, slaBreachRisk: 0 };
    res.json({
      success: true,
      data: {
        activeCalls: Number(row.activeCalls || 0),
        inProgress: Number(row.inProgress || 0),
        completed: Number(row.completed || 0),
        slaBreachRisk: Number(row.slaBreachRisk || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) return next(error);
    next(wrapError('CustomerServiceRequests.managementOverview', error));
  }
});

// GET /api/customer-service-requests/overview - Lightweight KPIs for Service List cards
customerServiceRequestsRouter.get('/overview', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { organizationId } = currentUser(res);
    const stats = await controller.stats(organizationId);
    res.json({
      success: true,
      data: {
        total: Number(stats.total || 0),
        scheduled: Number(stats.scheduled || 0),
        inProgress: Number(stats.inProgress || 0),
        completed: Number(stats.completed || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) return next(error);
    next(wrapError('CustomerServiceRequests.overview', error));
  }
});

// GET /api/customer-service-requests/stats - Aggregate service KPIs
customerServiceRequestsRouter.get('/stats', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { organizationId } = currentUser(res);
    const result = await controller.stats(organizationId);
    res.json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) return next(error);
    next(wrapError('CustomerServiceRequests.stats', error));
  }
});

// GET /api/customer-service-requests/customer/:customerId - Customer's service history
customerServiceRequestsRouter.get(
  '/customer/:customerId',
  validate({ params: customerServiceRequestSchemas.customerParams }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await controller.listByCustomer(req.params.customerId, organizationId);
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerServiceRequests.listByCustomer', error));
    }
  }
);

// GET /api/customer-service-requests/:id - Single service request
customerServiceRequestsRouter.get(
  '/:id',
  validate({ params: customerServiceRequestSchemas.params }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await controller.getById(req.params.id, organizationId);
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerServiceRequests.getById', error));
    }
  }
);

// PUT /api/customer-service-requests/:id - Update service request
customerServiceRequestsRouter.put(
  '/:id',
  validate({ params: customerServiceRequestSchemas.params, body: customerServiceRequestSchemas.update }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await controller.update(req.params.id, req.body, organizationId, userId);
      res.json({
        success: true,
        message: 'Service request updated successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerServiceRequests.update', error));
    }
  }
);

// PUT /api/customer-service-requests/:id/assign - Assign technician
customerServiceRequestsRouter.put(
  '/:id/assign',
  validate({ params: customerServiceRequestSchemas.params, body: customerServiceRequestSchemas.assignTechnician }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await controller.assignTechnician(req.params.id, req.body, organizationId, userId);
      res.json({
        success: true,
        message: 'Technician assigned successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerServiceRequests.assignTechnician', error));
    }
  }
);

// PUT /api/customer-service-requests/:id/status - Update lifecycle status
customerServiceRequestsRouter.put(
  '/:id/status',
  validate({ params: customerServiceRequestSchemas.params, body: customerServiceRequestSchemas.updateStatus }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await controller.updateStatus(req.params.id, req.body, organizationId, userId);
      res.json({
        success: true,
        message: 'Service request status updated successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerServiceRequests.updateStatus', error));
    }
  }
);

// POST /api/customer-service-requests/:id/closure - Complete and close service request with reconciliation
customerServiceRequestsRouter.post(
  '/:id/closure',
  validate({
    params: customerServiceRequestSchemas.params,
    body: customerServiceRequestSchemas.completeAndClose,
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await controller.completeAndClose(req.params.id, req.body, organizationId, userId);
      res.json({
        success: true,
        message: 'Service request completed and closed successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerServiceRequests.completeAndClose', error));
    }
  }
);

// PUT /api/customer-service-requests/:id/closure - Edit completed service closure and payment reconciliation (Pending Approval only)
customerServiceRequestsRouter.put(
  '/:id/closure',
  requirePermission('services:approve'),
  validate({
    params: customerServiceRequestSchemas.params,
    body: customerServiceRequestSchemas.completeAndClose,
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await controller.updateClosure(req.params.id, req.body, organizationId, userId);
      res.json({
        success: true,
        message: 'Service closure and payment updated successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerServiceRequests.updateClosure', error));
    }
  }
);

// DELETE /api/customer-service-requests/:id - Soft-delete
customerServiceRequestsRouter.delete(
  '/:id',
  validate({ params: customerServiceRequestSchemas.params }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await controller.delete(req.params.id, organizationId, userId);
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerServiceRequests.delete', error));
    }
  }
);

export default customerServiceRequestsRouter;
