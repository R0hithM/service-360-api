import { Router, Response } from 'express';
import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { PurchaseOrderController } from './purchase-order.controller';
import { ListPurchaseOrdersQuery, purchaseOrdersSchemas } from './purchase-orders.schema';

const purchaseOrderController = Container.get(PurchaseOrderController);
const purchaseOrdersRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// GET /api/purchase-orders — paginated, filterable list.
purchaseOrdersRouter.get(
  '/',
  validate({ query: purchaseOrdersSchemas.list }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as ListPurchaseOrdersQuery;
      const result = await purchaseOrderController.list(
        query.page,
        query.limit,
        query.search,
        query.status,
        query.supplierId,
        query.poDateFrom,
        query.poDateTo,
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
      next(wrapError('PurchaseOrders.list', error));
    }
  },
);

// GET /api/purchase-orders/overview — lightweight KPIs for Purchase & Procurement overview cards.
purchaseOrdersRouter.get('/overview', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const rows = (await dbConfig.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'Draft')::int AS "pendingDelivery",
         COALESCE(SUM(grand_total) FILTER (WHERE status = 'Completed'), 0)::numeric AS "totalSpent",
         COUNT(*)::int AS "totalCount",
         COALESCE(SUM(balance_due) FILTER (WHERE status <> 'Draft'), 0)::numeric AS "unpaidAmount"
       FROM purchase_orders
       WHERE organization_id = $1 AND is_deleted = FALSE`,
      [organizationId],
    )) as Array<{
      pendingDelivery: number;
      totalSpent: string | number;
      totalCount: number;
      unpaidAmount: string | number;
    }>;
    const row = rows[0] ?? { pendingDelivery: 0, totalSpent: 0, totalCount: 0, unpaidAmount: 0 };
    res.json({
      success: true,
      data: {
        pendingDelivery: Number(row.pendingDelivery || 0),
        totalSpent: Number(row.totalSpent || 0),
        totalCount: Number(row.totalCount || 0),
        unpaidAmount: Number(row.unpaidAmount || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('PurchaseOrders.overview', error));
  }
});

// GET /api/purchase-orders/stats — list KPIs. Registered before /:id.
purchaseOrdersRouter.get('/stats', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    res.json(await purchaseOrderController.stats(organizationId));
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('PurchaseOrders.stats', error));
  }
});

// GET /api/purchase-orders/:id — fetch single purchase order with lines and payments.
purchaseOrdersRouter.get(
  '/:id',
  validate({ params: purchaseOrdersSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      res.json(await purchaseOrderController.getById(req.params.id, organizationId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('PurchaseOrders.getById', error));
    }
  },
);

// POST /api/purchase-orders — create a purchase order (header + lines + optional payments).
purchaseOrdersRouter.post(
  '/',
  validate({ body: purchaseOrdersSchemas.create }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await purchaseOrderController.create(req.body, organizationId, userId);
      res.status(201).json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('PurchaseOrders.create', error));
    }
  },
);

// PUT /api/purchase-orders/:id — edit a Draft purchase order.
purchaseOrdersRouter.put(
  '/:id',
  validate({ params: purchaseOrdersSchemas.idParams, body: purchaseOrdersSchemas.update }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(
        await purchaseOrderController.update(req.params.id, req.body, organizationId, userId),
      );
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('PurchaseOrders.update', error));
    }
  },
);

// PATCH /api/purchase-orders/:id/complete — Draft -> Completed, posts stock.
purchaseOrdersRouter.patch(
  '/:id/complete',
  validate({ params: purchaseOrdersSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await purchaseOrderController.complete(req.params.id, organizationId, userId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('PurchaseOrders.complete', error));
    }
  },
);

// DELETE /api/purchase-orders/:id — soft delete a Draft purchase order.
purchaseOrdersRouter.delete(
  '/:id',
  validate({ params: purchaseOrdersSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await purchaseOrderController.softDelete(req.params.id, organizationId, userId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('PurchaseOrders.softDelete', error));
    }
  },
);

// POST /api/purchase-orders/:id/payments — record a supplier payment.
purchaseOrdersRouter.post(
  '/:id/payments',
  validate({ params: purchaseOrdersSchemas.idParams, body: purchaseOrdersSchemas.addPayment }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await purchaseOrderController.addPayment(
        req.params.id,
        req.body,
        organizationId,
        userId,
      );
      res.status(201).json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('PurchaseOrders.addPayment', error));
    }
  },
);

// DELETE /api/purchase-orders/:id/payments/:paymentId — remove a payment.
purchaseOrdersRouter.delete(
  '/:id/payments/:paymentId',
  validate({ params: purchaseOrdersSchemas.paymentParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(
        await purchaseOrderController.deletePayment(
          req.params.id,
          req.params.paymentId,
          organizationId,
          userId,
        ),
      );
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('PurchaseOrders.deletePayment', error));
    }
  },
);

export default purchaseOrdersRouter;
