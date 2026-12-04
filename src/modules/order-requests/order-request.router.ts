import { Router, Request, Response, NextFunction } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { OrderRequestController } from './order-request.controller';
import {
  CreateOrderRequestInput,
  ListOrderRequestsQuery,
  UpdateOrderRequestInput,
  ConvertOrderRequestInput,
  orderRequestSchemas,
} from './order-request.schema';

const orderRequestController = Container.get(OrderRequestController);
const orderRequestsRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// POST /api/order-requests
orderRequestsRouter.post(
  '/',
  validate({ body: orderRequestSchemas.create }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const body = req.body as CreateOrderRequestInput;
      const result = await orderRequestController.createOrderRequest(body, organizationId, userId);
      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('OrderRequest.create', error));
    }
  },
);

// GET /api/order-requests/overview
orderRequestsRouter.get('/overview', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const stats = await orderRequestController.stats(organizationId);
    res.json({
      success: true,
      data: {
        total: Number(stats.total || 0),
        pending: Number(stats.pending || 0),
        convertedToPo: Number(stats.convertedToPo || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('OrderRequest.overview', error));
  }
});

// GET /api/order-requests/stats
orderRequestsRouter.get('/stats', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const stats = await orderRequestController.stats(organizationId);
    res.json({
      success: true,
      data: stats,
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('OrderRequest.stats', error));
  }
});

// GET /api/order-requests
orderRequestsRouter.get(
  '/',
  validate({ query: orderRequestSchemas.list }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as ListOrderRequestsQuery;
      const result = await orderRequestController.listOrderRequests(
        query.page,
        query.limit,
        query.search,
        query.status,
        query.supplierId,
        query.sortBy,
        query.sortOrder,
        organizationId,
      );
      res.json({
        success: true,
        ...result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('OrderRequest.list', error));
    }
  },
);

// GET /api/order-requests/:id
orderRequestsRouter.get('/:id', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const result = await orderRequestController.getOrderRequestById(req.params.id, organizationId);
    res.json({
      success: true,
      data: result,
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('OrderRequest.getById', error));
  }
});

// PUT & PATCH /api/order-requests/:id
const updateHandler = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { organizationId } = currentUser(res);
    const body = req.body as UpdateOrderRequestInput;
    const result = await orderRequestController.updateOrderRequest(req.params.id, body, organizationId);
    res.json({
      success: true,
      data: result,
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('OrderRequest.update', error));
  }
};

orderRequestsRouter.put('/:id', validate({ body: orderRequestSchemas.update }), updateHandler);
orderRequestsRouter.patch('/:id', validate({ body: orderRequestSchemas.update }), updateHandler);

// PATCH /api/order-requests/:id/convert
orderRequestsRouter.patch(
  '/:id/convert',
  validate({ body: orderRequestSchemas.convert }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const body = req.body as ConvertOrderRequestInput;
      const result = await orderRequestController.convertOrderRequest(req.params.id, body, organizationId);
      res.json({
        success: true,
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('OrderRequest.convert', error));
    }
  },
);

// DELETE /api/order-requests/:id
orderRequestsRouter.delete('/:id', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const result = await orderRequestController.deleteOrderRequest(req.params.id, organizationId);
    res.json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('OrderRequest.delete', error));
  }
});

export default orderRequestsRouter;

