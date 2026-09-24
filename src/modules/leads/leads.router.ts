import { Router, Response } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { LeadController } from './lead.controller';
import { ListLeadsQuery, leadsSchemas } from './leads.schema';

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

export default leadsRouter;
