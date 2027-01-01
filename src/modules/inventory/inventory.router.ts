import { Router, Response } from 'express';
import { Container } from 'typedi';
import { z } from 'zod';
import { dbConfig } from '../../config/db';
import { JwtPayload } from '../../middlewares/auth';
import { resolveUserPermissions } from '../../middlewares/permission';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { InventoryController } from './inventory.controller';
import { InventorySettingsService } from './inventory-settings.service';
import { InventoryBatchService } from './inventory-batch.service';
import {
  CreateStockAdjustmentInput,
  ListStockAdjustmentsQuery,
  inventorySchemas,
} from './inventory.schema';

const inventoryController = Container.get(InventoryController);
const inventorySettingsService = Container.get(InventorySettingsService);
const inventoryBatchService = Container.get(InventoryBatchService);
const inventoryRouter = Router();

const updateInventorySettingsSchema = z
  .object({
    trackingMode: z.enum(['normal', 'batch']).optional(),
    defaultAllocationStrategy: z.enum(['FEFO', 'MANUAL']).optional(),
    allowManualBatchSelection: z.boolean().optional(),
    blockExpiredSales: z.boolean().optional(),
    expiryAlertDays: z.number().int().min(0).max(365).optional(),
  })
  .strict();

const reconcileBatchSchema = z
  .object({
    newAvailableQuantity: z.number().int().min(0),
    reason: z.string().min(1).max(255),
    adjustmentType: z.enum(['CORRECTION', 'DAMAGED', 'EXPIRED', 'MISSING', 'INTERNAL_USE']).optional(),
    remarks: z.string().max(1000).nullable().optional(),
  })
  .strict();

const openingBatchSchema = z
  .object({
    itemType: z.enum(['product', 'spare_part']),
    productId: z.string().uuid().nullable().optional(),
    sparePartId: z.string().uuid().nullable().optional(),
    batchNumber: z.string().min(1).max(100),
    manufacturingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    quantity: z.number().int().min(1),
    purchasePrice: z.number().min(0).optional(),
    mrp: z.number().min(0).optional(),
    notes: z.string().max(1000).nullable().optional(),
  })
  .strict();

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

// ---------------------------------------------------------------------------
// Inventory Tracking Configuration (Normal vs Batch-wise)
// ---------------------------------------------------------------------------

inventoryRouter.get('/settings', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const data = await inventorySettingsService.getSettings(organizationId);
    res.json({ success: true, data });
  } catch (error: unknown) {
    next(error instanceof ApiError ? error : wrapError('Inventory.getSettings', error));
  }
});

inventoryRouter.put(
  '/settings',
  validate({ body: updateInventorySettingsSchema }),
  async (req, res, next) => {
    try {
      const user = currentUser(res);
      const resolved = await resolveUserPermissions(res, user);
      const canConfigure =
        resolved?.roleCode === 'ADMINISTRATOR' ||
        resolved?.granted.has('inventory:configure') === true;
      if (!canConfigure) {
        throw new ApiError(
          'Inventory.updateSettings',
          'Only authorized administrators can change inventory tracking mode.',
          403,
        );
      }
      const data = await inventorySettingsService.updateSettings(
        user.organizationId,
        user.userId,
        req.body,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('Inventory.updateSettings', error));
    }
  },
);

// ---------------------------------------------------------------------------
// Batch Management & Expiry Alerts
// ---------------------------------------------------------------------------

inventoryRouter.get('/batches/summary', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const data = await inventoryBatchService.getSummary(organizationId);
    res.json({ success: true, data });
  } catch (error: unknown) {
    next(error instanceof ApiError ? error : wrapError('Inventory.batchSummary', error));
  }
});

inventoryRouter.get('/batches/expiry-alerts', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const days = req.query.days !== undefined ? Number(req.query.days) : undefined;
    const data = await inventoryBatchService.getExpiryAlerts(
      organizationId,
      Number.isFinite(days) ? days : undefined,
    );
    res.json({ success: true, data });
  } catch (error: unknown) {
    next(error instanceof ApiError ? error : wrapError('Inventory.expiryAlerts', error));
  }
});

inventoryRouter.get('/batches/eligible', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const itemType = req.query.itemType === 'spare_part' ? 'spare_part' : 'product';
    const itemId = String(req.query.itemId ?? '').trim();
    if (!itemId) {
      throw new ApiError('Inventory.eligibleBatches', 'itemId is required', 400);
    }
    const data = await inventoryBatchService.getEligibleBatches(organizationId, itemType, itemId);
    res.json({ success: true, data });
  } catch (error: unknown) {
    next(error instanceof ApiError ? error : wrapError('Inventory.eligibleBatches', error));
  }
});

inventoryRouter.get('/batches', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const itemType =
      req.query.itemType === 'product' || req.query.itemType === 'spare_part'
        ? req.query.itemType
        : undefined;
    const data = await inventoryBatchService.listBatches({
      organizationId,
      page,
      limit,
      search: req.query.search ? String(req.query.search) : undefined,
      itemType,
      productId: req.query.productId ? String(req.query.productId) : undefined,
      sparePartId: req.query.sparePartId ? String(req.query.sparePartId) : undefined,
      supplierId: req.query.supplierId ? String(req.query.supplierId) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      expiringWithinDays:
        req.query.expiringWithinDays !== undefined ? Number(req.query.expiringWithinDays) : undefined,
      includeExpired: req.query.includeExpired === 'false' ? false : true,
      includeDepleted: req.query.includeDepleted === 'false' ? false : true,
    });
    res.json({ success: true, ...data });
  } catch (error: unknown) {
    next(error instanceof ApiError ? error : wrapError('Inventory.listBatches', error));
  }
});

inventoryRouter.post(
  '/batches/opening-allocation',
  validate({ body: openingBatchSchema }),
  async (req, res, next) => {
    try {
      const user = currentUser(res);
      const resolved = await resolveUserPermissions(res, user);
      const canEdit =
        resolved?.roleCode === 'ADMINISTRATOR' ||
        resolved?.granted.has('inventory:edit') === true;
      if (!canEdit) {
        throw new ApiError('Inventory.openingBatch', 'Permission denied', 403);
      }
      const data = await inventoryBatchService.allocateOpeningStockToBatch(
        user.organizationId,
        user.userId,
        req.body,
      );
      res.status(201).json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('Inventory.openingBatch', error));
    }
  },
);

inventoryRouter.post(
  '/batches/:id/reconcile',
  validate({ body: reconcileBatchSchema }),
  async (req, res, next) => {
    try {
      const user = currentUser(res);
      const resolved = await resolveUserPermissions(res, user);
      const canEdit =
        resolved?.roleCode === 'ADMINISTRATOR' ||
        resolved?.granted.has('inventory:edit') === true;
      if (!canEdit) {
        throw new ApiError('Inventory.reconcileBatch', 'Permission denied', 403);
      }
      const data = await inventoryBatchService.reconcileBatch(
        user.organizationId,
        user.userId,
        req.params.id,
        req.body,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('Inventory.reconcileBatch', error));
    }
  },
);

export default inventoryRouter;

