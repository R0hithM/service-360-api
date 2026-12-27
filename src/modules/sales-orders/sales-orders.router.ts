import { Router, Response } from 'express';
import { requirePermission } from '../../middlewares/permission';
import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { SalesOrderController } from './sales-order.controller';
import { ListSalesOrdersQuery, SalesAnalyticsQuery, salesOrdersSchemas } from './sales-orders.schema';

const salesOrderController = Container.get(SalesOrderController);
const salesOrdersRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// GET /api/sales-orders — paginated, filterable list.
salesOrdersRouter.get(
  '/',
  validate({ query: salesOrdersSchemas.list }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as ListSalesOrdersQuery;
      const result = await salesOrderController.list(
        query.page,
        query.limit,
        query.search,
        query.status,
        query.customerId,
        query.orderDateFrom,
        query.orderDateTo,
        query.sortBy,
        query.sortOrder,
        organizationId,
        query.paymentStatus,
        query.customerSegment,
        query.categoryId,
      );
      res.json(result);
    } catch (error: unknown) {
      console.error('[SalesOrders.create ERROR]:', error);
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('SalesOrders.list', error));
    }
  },
);

// GET /api/sales-orders/overview — lightweight KPIs for Billing & Invoices overview cards.
salesOrdersRouter.get('/overview', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const rows = (await dbConfig.query(
      `SELECT
         COUNT(*)::int AS "totalOrders",
         COALESCE(SUM(grand_total) FILTER (WHERE status <> 'Draft'), 0)::numeric AS "totalInvoiced",
         COALESCE(SUM(amount_paid) FILTER (WHERE status <> 'Draft'), 0)::numeric AS "totalCollected",
         COALESCE(SUM(balance_due) FILTER (WHERE status <> 'Draft'), 0)::numeric AS "totalOutstanding",
         COUNT(*) FILTER (WHERE status = 'Completed')::int AS "completedOrders"
       FROM sales_orders
       WHERE organization_id = $1 AND is_deleted = FALSE`,
      [organizationId],
    )) as Array<{
      totalOrders: number;
      totalInvoiced: string | number;
      totalCollected: string | number;
      totalOutstanding: string | number;
      completedOrders: number;
    }>;
    const row = rows[0] ?? {
      totalOrders: 0,
      totalInvoiced: 0,
      totalCollected: 0,
      totalOutstanding: 0,
      completedOrders: 0,
    };
    res.json({
      success: true,
      data: {
        totalOrders: Number(row.totalOrders || 0),
        totalInvoiced: Number(row.totalInvoiced || 0),
        totalCollected: Number(row.totalCollected || 0),
        totalOutstanding: Number(row.totalOutstanding || 0),
        completedOrders: Number(row.completedOrders || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('SalesOrders.overview', error));
  }
});

// GET /api/sales-orders/stats — list KPIs. Registered before /:id.
salesOrdersRouter.get('/stats', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    res.json(await salesOrderController.stats(organizationId));
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('SalesOrders.stats', error));
  }
});

// GET /api/sales-orders/analytics — Quote-to-Cash Command Center analytics. Registered before /:id.
salesOrdersRouter.get(
  '/analytics',
  validate({ query: salesOrdersSchemas.analytics }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as SalesAnalyticsQuery;
      const data = await salesOrderController.analytics(
        query.fromDate,
        query.toDate,
        organizationId,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('SalesOrders.analytics', error));
    }
  },
);

// GET /api/sales-orders/:id — fetch single sales order with lines and payments.
salesOrdersRouter.get(
  '/:id',
  validate({ params: salesOrdersSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      res.json(await salesOrderController.getById(req.params.id, organizationId));
    } catch (error: unknown) {
      console.error('[SalesOrders.create ERROR]:', error);
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('SalesOrders.getById', error));
    }
  },
);

// POST /api/sales-orders — create a sales order (header + lines + optional payments).
salesOrdersRouter.post(
  '/',
  validate({ body: salesOrdersSchemas.create }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await salesOrderController.create(req.body, organizationId, userId);
      res.status(201).json(result);
    } catch (error: unknown) {
      console.error('[SalesOrders.create ERROR]:', error);
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('SalesOrders.create', error));
    }
  },
);

// PUT /api/sales-orders/:id — edit a Draft sales order.
salesOrdersRouter.put(
  '/:id',
  validate({ params: salesOrdersSchemas.idParams, body: salesOrdersSchemas.update }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(
        await salesOrderController.update(req.params.id, req.body, organizationId, userId),
      );
    } catch (error: unknown) {
      console.error('[SalesOrders.create ERROR]:', error);
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('SalesOrders.update', error));
    }
  },
);

// PATCH /api/sales-orders/:id/complete — Draft -> Completed, deducts stock.
salesOrdersRouter.patch(
  '/:id/complete',
  validate({ params: salesOrdersSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await salesOrderController.complete(req.params.id, organizationId, userId));
    } catch (error: unknown) {
      console.error('[SalesOrders.create ERROR]:', error);
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('SalesOrders.complete', error));
    }
  },
);

// DELETE /api/sales-orders/:id — soft delete a Draft sales order.
salesOrdersRouter.delete(
  '/:id',
  validate({ params: salesOrdersSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await salesOrderController.softDelete(req.params.id, organizationId, userId));
    } catch (error: unknown) {
      console.error('[SalesOrders.create ERROR]:', error);
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('SalesOrders.softDelete', error));
    }
  },
);

// POST /api/sales-orders/:id/payments — record a customer payment.
salesOrdersRouter.post(
  '/:id/payments',
  validate({ params: salesOrdersSchemas.idParams, body: salesOrdersSchemas.addPayment }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await salesOrderController.addPayment(
        req.params.id,
        req.body,
        organizationId,
        userId,
      );
      res.status(201).json(result);
    } catch (error: unknown) {
      console.error('[SalesOrders.create ERROR]:', error);
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('SalesOrders.addPayment', error));
    }
  },
);

// DELETE /api/sales-orders/:id/payments/:paymentId — remove a payment.
salesOrdersRouter.delete(
  '/:id/payments/:paymentId',
  validate({ params: salesOrdersSchemas.paymentParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(
        await salesOrderController.deletePayment(
          req.params.id,
          req.params.paymentId,
          organizationId,
          userId,
        ),
      );
    } catch (error: unknown) {
      console.error('[SalesOrders.create ERROR]:', error);
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('SalesOrders.deletePayment', error));
    }
  },
);


// GET /api/sales-orders/:id/returns — list all returns against this sales order.
salesOrdersRouter.get(
  '/:id/returns',
  validate({ params: salesOrdersSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      res.json(await salesOrderController.getReturns(req.params.id, organizationId));
    } catch (error: unknown) {
      console.error('[SalesOrders.create ERROR]:', error);
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('SalesOrders.getReturns', error));
    }
  },
);

// POST /api/sales-orders/:id/returns — create a return against this sales order (requires edit permission).
salesOrdersRouter.post(
  '/:id/returns',
  requirePermission('billing:edit', 'sales:edit'),
  validate({ params: salesOrdersSchemas.idParams, body: salesOrdersSchemas.createReturn }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await salesOrderController.createReturn(
        req.params.id,
        req.body,
        organizationId,
        userId,
      );
      res.status(201).json(result);
    } catch (error: unknown) {
      console.error('[SalesOrders.create ERROR]:', error);
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('SalesOrders.createReturn', error));
    }
  },
);

export default salesOrdersRouter;
