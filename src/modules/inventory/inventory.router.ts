import { Router, Response } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { InventoryController } from './inventory.controller';
import {
  CreateStockAdjustmentInput,
  ListStockAdjustmentsQuery,
  inventorySchemas,
} from './inventory.schema';

const inventoryController = Container.get(InventoryController);
const inventoryRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// POST /api/inventory/stock-adjustments
inventoryRouter.post(
  '/stock-adjustments',
  validate({ body: inventorySchemas.createStockAdjustment }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const body = req.body as CreateStockAdjustmentInput;
      const result = await inventoryController.createAdjustment(body, organizationId, userId);
      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Inventory.createStockAdjustment', error));
    }
  },
);

// GET /api/inventory/stock-adjustments
inventoryRouter.get(
  '/stock-adjustments',
  validate({ query: inventorySchemas.listStockAdjustments }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as ListStockAdjustmentsQuery;
      const result = await inventoryController.listAdjustments(
        query.page,
        query.limit,
        query.search,
        query.itemId,
        query.productId,
        query.sparePartId,
        query.itemType,
        query.adjustmentType,
        query.status,
        query.fromDate,
        query.toDate,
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
      next(wrapError('Inventory.listStockAdjustments', error));
    }
  },
);

// GET /api/inventory/stock-adjustments/:id
inventoryRouter.get('/stock-adjustments/:id', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const result = await inventoryController.getAdjustmentById(req.params.id, organizationId);
    res.json({
      success: true,
      data: result,
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Inventory.getStockAdjustmentById', error));
  }
});

export default inventoryRouter;

