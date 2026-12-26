import { Router, Response } from 'express';
import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
import { JwtPayload } from '../../middlewares/auth';
import { adminMiddleware } from '../../middlewares/admin';
import { requirePermission, resolveUserPermissions } from '../../middlewares/permission';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { ItemSearchController } from './item-search.controller';
import { ItemSearchQuery, itemSearchQuerySchema } from './item-search.schema';
import {
  BarcodeMasterService,
  ListBarcodesQuery,
  UpdateBarcodeBody,
  listBarcodesQuerySchema,
  updateBarcodeBodySchema,
  updateBarcodeParamsSchema,
} from './barcode-master.service';
import { MastersController } from './masters.controller';
import { SpecializedMastersController } from './specialized-masters.controller';
import {
  MASTER_RESOURCE_KEYS,
  MasterResourceKey,
  SimpleMasterResourceKey,
  SpecializedMasterResourceKey,
  isSpecializedMaster,
} from './masters.config';
import { ListMastersQuery, MasterOptionOrderBy, mastersSchemas, schemasForResource } from './masters.schema';

const mastersController = Container.get(MastersController);
const specializedMastersController = Container.get(SpecializedMastersController);
const itemSearchController = Container.get(ItemSearchController);
const barcodeMasterService = Container.get(BarcodeMasterService);
const mastersRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

// Lightweight KPIs for Supplier Directory overview cards.
mastersRouter.get('/suppliers/overview', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const rows = (await dbConfig.query(
      `SELECT
         COUNT(*)::int AS "totalCount",
         COUNT(*) FILTER (WHERE is_active = TRUE)::int AS "activeCount",
         COUNT(*) FILTER (WHERE is_default = TRUE)::int AS "defaultCount"
       FROM suppliers
       WHERE organization_id = $1`,
      [organizationId],
    )) as Array<{ totalCount: number; activeCount: number; defaultCount: number }>;
    const row = rows[0] ?? { totalCount: 0, activeCount: 0, defaultCount: 0 };
    res.json({
      success: true,
      data: {
        totalCount: Number(row.totalCount || 0),
        activeCount: Number(row.activeCount || 0),
        defaultCount: Number(row.defaultCount || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(new ApiError('Masters.suppliersOverview', error instanceof Error ? error.message : String(error)));
  }
});

// Aggregate row counts for every master table in the caller's organization.
// Mounted before the per-resource loop so it is registered as a top-level
// route (no resource is named "counts").
mastersRouter.get('/counts', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const result = await mastersController.allCounts(organizationId);
    res.json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(new ApiError('Masters.allCounts', error instanceof Error ? error.message : String(error)));
  }
});

// Unified line-item search (products / spare parts / service types) for the
// purchase and sales order pickers. Top-level route, registered before the
// per-resource loop like /counts.
mastersRouter.get(
  '/item-search',
  validate({ query: itemSearchQuerySchema }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as ItemSearchQuery;
      res.json(
        await itemSearchController.search(query.q, query.context ?? 'sales', query.limit, query.type, organizationId),
      );
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(
        new ApiError('Masters.itemSearch', error instanceof Error ? error.message : String(error)),
      );
    }
  },
);

// Lightweight Barcode Management Master endpoints replicating Inventory
// products and spare parts without duplicating tables.
mastersRouter.get(
  '/barcodes',
  validate({ query: listBarcodesQuerySchema }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as ListBarcodesQuery;
      res.json(await barcodeMasterService.list(organizationId, query));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(
        new ApiError('Masters.listBarcodes', error instanceof Error ? error.message : String(error)),
      );
    }
  },
);

mastersRouter.patch(
  '/barcodes/:itemType/:id',
  adminMiddleware,
  validate({ params: updateBarcodeParamsSchema, body: updateBarcodeBodySchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const params = req.params as { itemType: 'product' | 'spare_part'; id: string };
      const body = req.body as UpdateBarcodeBody;
      res.json(
        await barcodeMasterService.updateBarcode(
          organizationId,
          userId,
          params.itemType,
          params.id,
          body,
        ),
      );
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(
        new ApiError(
          'Masters.updateBarcode',
          error instanceof Error ? error.message : String(error),
        ),
      );
    }
  },
);

function mountResource(resource: MasterResourceKey): Router {
  const resourceRouter = Router({ mergeParams: true });
  const bodySchemas = schemasForResource(resource);

  resourceRouter.get('/', validate({ query: mastersSchemas.list }), async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as ListMastersQuery;
      const result = isSpecializedMaster(resource)
        ? await specializedMastersController.listByResource(
            resource as SpecializedMasterResourceKey,
            query.page,
            query.limit,
            query.search,
            query.isActive,
            organizationId,
          )
        : await mastersController.list(
            resource as SimpleMasterResourceKey,
            query.page,
            query.limit,
            query.search,
            query.isActive,
            organizationId,
          );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(new ApiError('Masters.list', error instanceof Error ? error.message : String(error)));
    }
  });

  resourceRouter.get('/counts', async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const result = isSpecializedMaster(resource)
        ? await specializedMastersController.countsByResource(
            resource as SpecializedMasterResourceKey,
            organizationId,
          )
        : await mastersController.counts(
            resource as SimpleMasterResourceKey,
            organizationId,
          );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(new ApiError('Masters.counts', error instanceof Error ? error.message : String(error)));
    }
  });

  // Lightweight dropdown options — active rows only, minimal payload.
  // Mounted before `/:id` so the literal `options` path is not captured by the
  // id param.
  resourceRouter.get('/options', validate({ query: mastersSchemas.options }), async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as { search?: string; orderBy?: MasterOptionOrderBy };
      const result = isSpecializedMaster(resource)
        ? await specializedMastersController.optionsByResource(
            resource as SpecializedMasterResourceKey,
            query.search,
            query.orderBy,
            organizationId,
          )
        : await mastersController.options(
            resource as SimpleMasterResourceKey,
            query.search,
            query.orderBy,
            organizationId,
          );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(new ApiError('Masters.options', error instanceof Error ? error.message : String(error)));
    }
  });

  const isInventoryResource =
    resource === 'products' || resource === 'spare-parts' || resource === 'service-types';
  const isSupplierResource = resource === 'suppliers';
  const createPerm = isInventoryResource
    ? 'inventory:create'
    : isSupplierResource
      ? 'purchase:create'
      : 'masters:create';
  const editPerm = isInventoryResource
    ? 'inventory:edit'
    : isSupplierResource
      ? 'purchase:edit'
      : 'masters:edit';

  resourceRouter.get(
    '/:id/audit',
    async (_req, res, next) => {
      try {
        const user = currentUser(res);
        const resolved = await resolveUserPermissions(res, user);
        if (!resolved) {
          res.status(403).json({ success: false, message: 'Forbidden: no active security role assigned' });
          return;
        }
        const hasAnyEdit = Array.from(resolved.granted).some((code) => code.endsWith(':edit'));
        const allowed =
          resolved.roleCode === 'ADMINISTRATOR' ||
          (resolved.granted.has('audit:view') && hasAnyEdit);
        if (!allowed) {
          res.status(403).json({
            success: false,
            message: 'Forbidden: Audit access requires audit:view and at least one Edit permission',
          });
          return;
        }
        next();
      } catch (err) {
        next(err);
      }
    },
    validate({ params: mastersSchemas.idParams }),
    async (req, res, next) => {
      try {
        const { organizationId } = currentUser(res);
        const result = isSpecializedMaster(resource)
          ? await specializedMastersController.getAuditByResource(
              resource as SpecializedMasterResourceKey,
              req.params.id,
              organizationId,
            )
          : await mastersController.getAudit(
              resource as SimpleMasterResourceKey,
              req.params.id,
              organizationId,
            );
        res.json(result);
      } catch (error: unknown) {
        if (error instanceof ApiError) {
          next(error);
          return;
        }
        next(
          new ApiError('Masters.getAudit', error instanceof Error ? error.message : String(error)),
        );
      }
    },
  );

  resourceRouter.get(
    '/:id',
    validate({ params: mastersSchemas.idParams }),
    async (req, res, next) => {
      try {
        const { organizationId } = currentUser(res);
        const result = isSpecializedMaster(resource)
          ? await specializedMastersController.getByIdByResource(
              resource as SpecializedMasterResourceKey,
              req.params.id,
              organizationId,
            )
          : await mastersController.getById(
              resource as SimpleMasterResourceKey,
              req.params.id,
              organizationId,
            );
        res.json(result);
      } catch (error: unknown) {
        if (error instanceof ApiError) {
          next(error);
          return;
        }
        next(new ApiError('Masters.getById', error instanceof Error ? error.message : String(error)));
      }
    },
  );

  resourceRouter.post(
    '/',
    adminMiddleware,
    requirePermission(createPerm),
    validate({ body: bodySchemas.create }),
    async (req, res, next) => {
      try {
        const { organizationId, userId } = currentUser(res);
        const result = isSpecializedMaster(resource)
          ? await specializedMastersController.createByResource(
              resource as SpecializedMasterResourceKey,
              req.body,
              organizationId,
              userId,
            )
          : await mastersController.create(
              resource as SimpleMasterResourceKey,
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
        next(new ApiError('Masters.create', error instanceof Error ? error.message : String(error)));
      }
    },
  );

  resourceRouter.put(
    '/:id',
    adminMiddleware,
    requirePermission(editPerm),
    validate({ params: mastersSchemas.idParams, body: bodySchemas.update }),
    async (req, res, next) => {
      try {
        const { organizationId, userId } = currentUser(res);
        const result = isSpecializedMaster(resource)
          ? await specializedMastersController.updateByResource(
              resource as SpecializedMasterResourceKey,
              req.params.id,
              req.body,
              organizationId,
              userId,
            )
          : await mastersController.update(
              resource as SimpleMasterResourceKey,
              req.params.id,
              req.body,
              organizationId,
              userId,
            );
        res.json(result);
      } catch (error: unknown) {
        if (error instanceof ApiError) {
          next(error);
          return;
        }
        next(new ApiError('Masters.update', error instanceof Error ? error.message : String(error)));
      }
    },
  );

  resourceRouter.delete(
    '/:id',
    adminMiddleware,
    requirePermission(editPerm),
    validate({ params: mastersSchemas.idParams }),
    async (req, res, next) => {
      try {
        const { organizationId, userId } = currentUser(res);
        const result = isSpecializedMaster(resource)
          ? await specializedMastersController.deleteByResource(
              resource as SpecializedMasterResourceKey,
              req.params.id,
              organizationId,
              userId,
            )
          : await mastersController.softDelete(
              resource as SimpleMasterResourceKey,
              req.params.id,
              organizationId,
              userId,
            );
        res.json(result);
      } catch (error: unknown) {
        if (error instanceof ApiError) {
          next(error);
          return;
        }
        next(
          new ApiError('Masters.softDelete', error instanceof Error ? error.message : String(error)),
        );
      }
    },
  );

  return resourceRouter;
}

for (const resource of MASTER_RESOURCE_KEYS) {
  mastersRouter.use(`/${resource}`, mountResource(resource));
}

export default mastersRouter;
