import { Router, Response } from 'express';
import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { LeadController } from './lead.controller';
import { ListLeadLogsQuery, ListLeadsQuery, leadsSchemas } from './leads.schema';

const leadController = Container.get(LeadController);
const leadsRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// GET /api/leads — paginated, filterable list.
leadsRouter.get('/', validate({ query: leadsSchemas.list }), async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const query = req.query as unknown as ListLeadsQuery;
    const result = await leadController.list(
      query.page,
      query.limit,
      query.search,
      query.statusId,
      query.sourceId,
      query.productId,
      query.assignedTo,
      query.priorityId,
      query.followUpFrom,
      query.followUpTo,
      query.followUpPreset,
      query.excludeConverted,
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
    next(wrapError('Leads.list', error));
  }
});

// GET /api/leads/options — lightweight lead options for autocomplete/dropdowns.
leadsRouter.get('/options', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const rawLimit = Number(req.query.limit ?? 20);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 50) : 20;

    const params: Array<string | number> = [organizationId];
    let searchClause = '';
    if (search) {
      params.push(`%${search}%`);
      searchClause = ` AND (customer_name ILIKE $2 OR code ILIKE $2 OR phone ILIKE $2)`;
    }
    params.push(limit);

    const rows = (await dbConfig.query(
      `SELECT
         lead_id AS id,
         code,
         customer_name AS name,
         phone
       FROM leads
       WHERE organization_id = $1 AND is_deleted = FALSE${searchClause}
       ORDER BY updated_date DESC
       LIMIT $${params.length}`,
      params,
    )) as Array<{ id: string; code: string; name: string; phone: string }>;

    res.json({ success: true, data: rows });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Leads.options', error));
  }
});

// GET /api/leads/overview — lightweight KPIs for Leads overview cards.
leadsRouter.get('/overview', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const stats = await leadController.stats(organizationId);
    const quotationShared = (stats.byStatus ?? [])
      .filter((s) => /quot/i.test(s.name))
      .reduce((sum, s) => sum + Number(s.count || 0), 0);
    res.json({
      success: true,
      data: {
        totalLeads: Number(stats.total || 0),
        quotationShared,
        missedFollowUps: Number(stats.missedFollowUps || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Leads.overview', error));
  }
});

// GET /api/leads/stats — list KPIs. Registered before /:id.
leadsRouter.get('/stats', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    res.json(await leadController.stats(organizationId));
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Leads.stats', error));
  }
});

// POST /api/leads — create a lead (staff).
leadsRouter.post('/', validate({ body: leadsSchemas.create }), async (req, res, next) => {
  try {
    const { organizationId, userId } = currentUser(res);
    const result = await leadController.create(req.body, organizationId, userId);
    res.status(201).json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Leads.create', error));
  }
});

// GET /api/leads/code/:code — lookup by human-readable code (LD00001 style).
// Registered before /:id so the literal "code" segment is not swallowed.
leadsRouter.get(
  '/code/:code',
  validate({ params: leadsSchemas.codeParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      res.json(await leadController.getByCode(req.params.code, organizationId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.getByCode', error));
    }
  },
);

// GET /api/leads/:id — full detail.
leadsRouter.get('/:id', validate({ params: leadsSchemas.idParams }), async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    res.json(await leadController.getById(req.params.id, organizationId));
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Leads.getById', error));
  }
});

// PUT /api/leads/:id — profile edit.
leadsRouter.put(
  '/:id',
  validate({ params: leadsSchemas.idParams, body: leadsSchemas.update }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await leadController.update(req.params.id, req.body, organizationId, userId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.update', error));
    }
  },
);

// DELETE /api/leads/:id — soft delete.
leadsRouter.delete('/:id', validate({ params: leadsSchemas.idParams }), async (req, res, next) => {
  try {
    const { organizationId, userId } = currentUser(res);
    res.json(await leadController.softDelete(req.params.id, organizationId, userId));
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Leads.softDelete', error));
  }
});

// GET /api/leads/:id/logs — paginated lead timeline (optional logType filter).
leadsRouter.get(
  '/:id/logs',
  validate({ params: leadsSchemas.idParams, query: leadsSchemas.listLogs }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as ListLeadLogsQuery;
      res.json(
        await leadController.logs(
          req.params.id,
          query.page,
          query.limit,
          query.logType,
          organizationId,
        ),
      );
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.logs', error));
    }
  },
);

// POST /api/leads/:id/products — add a product-interest line (recalculates catalog MRP).
leadsRouter.post(
  '/:id/products',
  validate({ params: leadsSchemas.idParams, body: leadsSchemas.addProduct }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await leadController.addProduct(req.params.id, req.body, organizationId, userId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.addProduct', error));
    }
  },
);

// PUT /api/leads/:id/products/:lineId — change a product-line quantity.
leadsRouter.put(
  '/:id/products/:lineId',
  validate({ params: leadsSchemas.productParams, body: leadsSchemas.updateProduct }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(
        await leadController.updateProduct(req.params.id, req.params.lineId, req.body, organizationId, userId),
      );
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.updateProduct', error));
    }
  },
);

// DELETE /api/leads/:id/products/:lineId — remove a product-interest line.
leadsRouter.delete(
  '/:id/products/:lineId',
  validate({ params: leadsSchemas.productParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await leadController.removeProduct(req.params.id, req.params.lineId, organizationId, userId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.removeProduct', error));
    }
  },
);

// POST /api/leads/:id/follow-ups — schedule a follow-up (one open row per lead).
leadsRouter.post(
  '/:id/follow-ups',
  validate({ params: leadsSchemas.idParams, body: leadsSchemas.scheduleFollowUp }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(
        await leadController.scheduleFollowUp(req.params.id, req.body, organizationId, userId),
      );
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.scheduleFollowUp', error));
    }
  },
);

// PUT /api/leads/:id/follow-ups/:followUpId — reschedule the open follow-up.
leadsRouter.put(
  '/:id/follow-ups/:followUpId',
  validate({ params: leadsSchemas.followUpParams, body: leadsSchemas.rescheduleFollowUp }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(
        await leadController.rescheduleFollowUp(
          req.params.id,
          req.params.followUpId,
          req.body,
          organizationId,
          userId,
        ),
      );
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.rescheduleFollowUp', error));
    }
  },
);

// POST /api/leads/:id/follow-ups/:followUpId/outcome — log the follow-up outcome.
leadsRouter.post(
  '/:id/follow-ups/:followUpId/outcome',
  validate({ params: leadsSchemas.followUpParams, body: leadsSchemas.followUpOutcome }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(
        await leadController.completeFollowUp(
          req.params.id,
          req.params.followUpId,
          req.body,
          organizationId,
          userId,
        ),
      );
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.completeFollowUp', error));
    }
  },
);

// POST /api/leads/:id/follow-ups/:followUpId/cancel — cancel the open follow-up.
leadsRouter.post(
  '/:id/follow-ups/:followUpId/cancel',
  validate({ params: leadsSchemas.followUpParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(
        await leadController.cancelFollowUp(
          req.params.id,
          req.params.followUpId,
          organizationId,
          userId,
        ),
      );
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.cancelFollowUp', error));
    }
  },
);

// POST /api/leads/:id/follow-ups/:followUpId/missed — mark the open follow-up Missed.
leadsRouter.post(
  '/:id/follow-ups/:followUpId/missed',
  validate({ params: leadsSchemas.followUpParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(
        await leadController.missFollowUp(
          req.params.id,
          req.params.followUpId,
          organizationId,
          userId,
        ),
      );
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.missFollowUp', error));
    }
  },
);

// PATCH /api/leads/:id/status — change the lead status (lost reason required for Lost).
leadsRouter.patch(
  '/:id/status',
  validate({ params: leadsSchemas.idParams, body: leadsSchemas.changeStatus }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await leadController.changeStatus(req.params.id, req.body, organizationId, userId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.changeStatus', error));
    }
  },
);

// POST /api/leads/:id/convert — mark the lead converted (Won).
leadsRouter.post(
  '/:id/convert',
  validate({ params: leadsSchemas.idParams, body: leadsSchemas.convert }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await leadController.convert(req.params.id, req.body, organizationId, userId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.convert', error));
    }
  },
);

// POST /api/leads/:id/notes — add a note to the lead timeline.
leadsRouter.post(
  '/:id/notes',
  validate({ params: leadsSchemas.idParams, body: leadsSchemas.addNote }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await leadController.addNote(req.params.id, req.body, organizationId, userId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.addNote', error));
    }
  },
);

// POST /api/leads/:id/value-adjustments — negotiate the deal value with a reason.
leadsRouter.post(
  '/:id/value-adjustments',
  validate({ params: leadsSchemas.idParams, body: leadsSchemas.valueAdjustment }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await leadController.adjustValue(req.params.id, req.body, organizationId, userId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.adjustValue', error));
    }
  },
);

// POST /api/leads/:id/restore — undo a soft delete.
leadsRouter.post(
  '/:id/restore',
  validate({ params: leadsSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await leadController.restore(req.params.id, organizationId, userId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Leads.restore', error));
    }
  },
);

export default leadsRouter;
