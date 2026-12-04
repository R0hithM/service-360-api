import { Router, Response } from 'express';
import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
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

// GET /api/inventory/overview — lightweight KPIs for Inventory overview cards
inventoryRouter.get('/overview', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const tab = req.query.tab === 'products' ? 'products' : req.query.tab === 'spares' ? 'spares' : 'all';

    const queryForTable = (table: 'products' | 'spare_parts') =>
      dbConfig.query(
        `SELECT
           COUNT(*)::int AS "totalSkus",
           COALESCE(SUM(COALESCE(stock, 0) * COALESCE(NULLIF(cost, 0), sell_price, 0)), 0)::numeric AS "inventoryValue",
           COUNT(*) FILTER (WHERE COALESCE(stock, 0) > 0 AND COALESCE(stock, 0) <= COALESCE(reorder_level, 0))::int AS "lowStockCount",
           COUNT(*) FILTER (WHERE COALESCE(stock, 0) > COALESCE(reorder_level, 0))::int AS "inStockCount"
         FROM ${table}
         WHERE organization_id = $1 AND is_active = TRUE`,
        [organizationId],
      ) as Promise<Array<{ totalSkus: number; inventoryValue: string | number; lowStockCount: number; inStockCount: number }>>;

    const results =
      tab === 'products'
        ? await queryForTable('products')
        : tab === 'spares'
          ? await queryForTable('spare_parts')
          : [...(await queryForTable('products')), ...(await queryForTable('spare_parts'))];

    const totals = results.reduce<{
      totalSkus: number;
      inventoryValue: number;
      lowStockCount: number;
      inStockCount: number;
    }>(
      (acc, r) => ({
        totalSkus: acc.totalSkus + Number(r.totalSkus || 0),
        inventoryValue: acc.inventoryValue + Number(r.inventoryValue || 0),
        lowStockCount: acc.lowStockCount + Number(r.lowStockCount || 0),
        inStockCount: acc.inStockCount + Number(r.inStockCount || 0),
      }),
      { totalSkus: 0, inventoryValue: 0, lowStockCount: 0, inStockCount: 0 },
    );

    res.json({
      success: true,
      data: totals,
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Inventory.overview', error));
  }
});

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

