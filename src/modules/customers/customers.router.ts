import { Router, Response } from 'express';
import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
import { JwtPayload } from '../../middlewares/auth';
import { requirePermission } from '../../middlewares/permission';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { z } from 'zod';
import { CustomerController } from './customer.controller';
import {
  CustomerBulkImportService,
  customerBulkImportBodySchema,
} from './customer-bulk-import.service';
import { CustomerProfileService } from './customer-profile.service';
import { CustomerFullReportService } from './customer-full-report.service';
import { CustomerOptionsQuery, ListCustomersQuery, customersSchemas } from './customers.schema';

const customerController = Container.get(CustomerController);
const customerBulkImportService = Container.get(CustomerBulkImportService);
const customerProfileService = Container.get(CustomerProfileService);
const customersRouter = Router();

const noteIdParamsSchema = z.object({ id: z.string().uuid(), noteId: z.string().uuid() }).strict();
const createNoteSchema = z
  .object({
    title: z.string().trim().max(200).nullable().optional(),
    description: z.string().trim().min(1, 'Note description is required').max(5000),
  })
  .strict();
const updateNoteSchema = z
  .object({
    title: z.string().trim().max(200).nullable().optional(),
    description: z.string().trim().min(1, 'Note description cannot be empty').max(5000).optional(),
  })
  .strict();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// GET /api/customers — paginated, filterable list.
customersRouter.get('/', validate({ query: customersSchemas.list }), async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const query = req.query as unknown as ListCustomersQuery;
    const result = await customerController.list(
      query.page,
      query.limit,
      query.search,
      query.status,
      query.typeId,
      query.categoryId,
      query.tagId,
      query.zoneId,
      query.sourceId,
      query.isGuest,
      query.sortBy,
      query.sortOrder,
      organizationId,
      query.customerSegment,
      query.productCategoryId,
      query.productId,
      query.serviceCategory,
    );
    res.json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Customers.list', error));
  }
});

// GET /api/customers/overview — lightweight KPIs for All Customer List overview cards.
customersRouter.get('/overview', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const stats = await customerController.stats(organizationId);
    const active = stats.byStatus?.find((s) => s.status.toLowerCase() === 'active')?.count ?? 0;
    const inactive = stats.byStatus?.find((s) => s.status.toLowerCase() === 'inactive')?.count ?? 0;
    res.json({
      success: true,
      data: {
        total: Number(stats.total || 0),
        active: Number(active),
        inactive: Number(inactive),
        newThisMonth: Number(stats.newThisMonth || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Customers.overview', error));
  }
});

// GET /api/customers/guests/overview — Guest Customers Directory KPIs.
customersRouter.get('/guests/overview', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const rows = (await dbConfig.query(
      `SELECT
         COUNT(*)::int AS "guestTotal",
         COALESCE(SUM(sr.completed_count), 0)::int AS "guestServiceCalls",
         COALESCE(SUM(c.total_spent), 0)::numeric AS "guestSpendTotal"
       FROM customers c
       INNER JOIN LATERAL (
         SELECT COUNT(*)::int AS completed_count
         FROM customer_service_requests csr
         WHERE csr.organization_id = c.organization_id
           AND csr.customer_id = c.customer_id
           AND csr.is_deleted = FALSE
           AND csr.status = 'Completed'
       ) sr ON sr.completed_count > 0
       WHERE c.organization_id = $1 AND c.is_deleted = FALSE AND c.is_guest = TRUE`,
      [organizationId],
    )) as Array<{ guestTotal: number; guestServiceCalls: number; guestSpendTotal: string | number }>;
    const row = rows[0] ?? { guestTotal: 0, guestServiceCalls: 0, guestSpendTotal: 0 };
    res.json({
      success: true,
      data: {
        guestTotal: Number(row.guestTotal || 0),
        guestServiceCalls: Number(row.guestServiceCalls || 0),
        guestSpendTotal: Number(row.guestSpendTotal || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Customers.guestsOverview', error));
  }
});

// GET /api/customers/stats — list KPIs.
customersRouter.get('/stats', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    res.json(await customerController.stats(organizationId));
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Customers.stats', error));
  }
});

// GET /api/customers/options — capped dropdown options (Active customers only).
customersRouter.get(
  '/options',
  validate({ query: customersSchemas.options }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as CustomerOptionsQuery;
      res.json(
        await customerController.options(
          query.search,
          query.orderBy,
          query.limit,
          query.isActive,
          query.includeGuests,
          organizationId
        ),
      );
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Customers.options', error));
    }
  },
);

// POST /api/customers — create a customer (staff or lead conversion).
customersRouter.post('/', validate({ body: customersSchemas.create }), async (req, res, next) => {
  try {
    const { organizationId, userId } = currentUser(res);
    const result = await customerController.create(req.body, organizationId, userId);
    res.status(201).json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Customers.create', error));
  }
});

// POST /api/customers/bulk-import — dry-run validation preview & idempotent batched upsert.
customersRouter.post(
  '/bulk-import',
  requirePermission('customers:create'),
  validate({ body: customerBulkImportBodySchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await customerBulkImportService.run(organizationId, userId, req.body);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Customers.bulkImport', error));
    }
  },
);

// GET /api/customers/:id/overview — aggregated 4-card overview for Customer Profile.
customersRouter.get(
  '/:id/full-report',
  validate({ params: customersSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await CustomerFullReportService.getFullReport(
        organizationId,
        String(req.params.id),
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Customers.fullReport', error));
    }
  },
);

customersRouter.get(
  '/:id/overview',
  validate({ params: customersSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await customerProfileService.getOverview(req.params.id, organizationId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Customers.profileOverview', error));
    }
  },
);

// GET /api/customers/:id/timeline — paginated live activity timeline for Customer Profile.
customersRouter.get(
  '/:id/timeline',
  validate({ params: customersSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const page = Number(req.query.page ?? 1) || 1;
      const limit = Number(req.query.limit ?? 20) || 20;
      const result = await customerProfileService.getTimeline(
        req.params.id,
        organizationId,
        page,
        limit,
      );
      res.json({ success: true, ...result });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Customers.timeline', error));
    }
  },
);

// GET /api/customers/:id/notes — list customer notes with optional search.
customersRouter.get(
  '/:id/notes',
  validate({ params: customersSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const data = await customerProfileService.listNotes(req.params.id, organizationId, search);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Customers.notes.list', error));
    }
  },
);

// POST /api/customers/:id/notes — create customer note.
customersRouter.post(
  '/:id/notes',
  validate({ params: customersSchemas.idParams, body: createNoteSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await customerProfileService.createNote(
        req.params.id,
        organizationId,
        userId,
        req.body,
      );
      res.status(201).json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Customers.notes.create', error));
    }
  },
);

// PUT /api/customers/:id/notes/:noteId — update customer note.
customersRouter.put(
  '/:id/notes/:noteId',
  validate({ params: noteIdParamsSchema, body: updateNoteSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await customerProfileService.updateNote(
        req.params.id,
        req.params.noteId,
        organizationId,
        userId,
        req.body,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Customers.notes.update', error));
    }
  },
);

// DELETE /api/customers/:id/notes/:noteId — soft-delete customer note.
customersRouter.delete(
  '/:id/notes/:noteId',
  validate({ params: noteIdParamsSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await customerProfileService.deleteNote(
        req.params.id,
        req.params.noteId,
        organizationId,
        userId,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Customers.notes.delete', error));
    }
  },
);

// GET /api/customers/:id — get a customer profile by ID.
customersRouter.get(
  '/:id',
  validate({ params: customersSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      res.json(await customerController.getCustomer(req.params.id, organizationId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Customers.getById', error));
    }
  },
);

// PUT /api/customers/:id — update a customer profile.
customersRouter.put(
  '/:id',
  validate({ params: customersSchemas.idParams, body: customersSchemas.update }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await customerController.update(req.params.id, req.body, organizationId, userId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Customers.update', error));
    }
  },
);

// POST /api/customers/:id/convert-guest — Convert guest to permanent customer
customersRouter.post(
  '/:id/convert-guest',
  validate({ params: customersSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await customerController.convertGuest(req.params.id, organizationId);
      res.json({
        success: true,
        message: 'Guest customer converted to registered customer successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Customers.convertGuest', error));
    }
  },
);

// DELETE /api/customers/:id — soft delete a customer.
customersRouter.delete(
  '/:id',
  validate({ params: customersSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await customerController.softDelete(req.params.id, organizationId, userId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Customers.softDelete', error));
    }
  },
);

export default customersRouter;
