import { Router, Response } from 'express';
import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
import { JwtPayload } from '../../middlewares/auth';
import { resolveUserPermissions } from '../../middlewares/permission';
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

    const selectCols = `
      COUNT(*)::int AS "totalSkus",
      COALESCE(SUM(COALESCE(stock, 0) * COALESCE(NULLIF(cost, 0), sell_price, 0)), 0)::numeric AS "inventoryValue",
      COUNT(*) FILTER (WHERE COALESCE(stock, 0) > 0 AND COALESCE(stock, 0) <= COALESCE(reorder_level, 0))::int AS "lowStockCount",
      COUNT(*) FILTER (WHERE COALESCE(stock, 0) > COALESCE(reorder_level, 0))::int AS "inStockCount"
    `;

    const sql =
      tab === 'products'
        ? `SELECT ${selectCols} FROM products WHERE organization_id = $1 AND is_active = TRUE`
        : tab === 'spares'
          ? `SELECT ${selectCols} FROM spare_parts WHERE organization_id = $1 AND is_active = TRUE`
          : `SELECT
               COALESCE(SUM("totalSkus"), 0)::int AS "totalSkus",
               COALESCE(SUM("inventoryValue"), 0)::numeric AS "inventoryValue",
               COALESCE(SUM("lowStockCount"), 0)::int AS "lowStockCount",
               COALESCE(SUM("inStockCount"), 0)::int AS "inStockCount"
             FROM (
               SELECT ${selectCols} FROM products WHERE organization_id = $1 AND is_active = TRUE
               UNION ALL
               SELECT ${selectCols} FROM spare_parts WHERE organization_id = $1 AND is_active = TRUE
             ) combined`;

    const rows = (await dbConfig.query(sql, [organizationId])) as Array<{
      totalSkus: number;
      inventoryValue: string | number;
      lowStockCount: number;
      inStockCount: number;
    }>;
    const row = rows[0] ?? { totalSkus: 0, inventoryValue: 0, lowStockCount: 0, inStockCount: 0 };
    const resolved = await resolveUserPermissions(res, currentUser(res));
    const canViewCost =
      resolved?.roleCode === 'ADMINISTRATOR' ||
      resolved?.granted.has('inventory:view_cost') === true;
    const totals = {
      totalSkus: Number(row.totalSkus || 0),
      inventoryValue: canViewCost ? Number(row.inventoryValue || 0) : 0,
      lowStockCount: Number(row.lowStockCount || 0),
      inStockCount: Number(row.inStockCount || 0),
    };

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

