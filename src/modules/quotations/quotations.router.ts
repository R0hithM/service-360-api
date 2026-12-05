import { Router, Response } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { QuotationController } from './quotation.controller';
import { ListQuotationsQuery, quotationsSchemas } from './quotations.schema';

const quotationController = Container.get(QuotationController);
const quotationsRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// GET /api/quotations — paginated, filterable list.
quotationsRouter.get('/', validate({ query: quotationsSchemas.list }), async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const query = req.query as unknown as ListQuotationsQuery;
    const result = await quotationController.list(
      query.page,
      query.limit,
      query.search,
      query.statusId,
      query.customerId,
      query.leadId,
      query.sourceId,
      query.productId,
      query.quoteDateFrom,
      query.quoteDateTo,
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
    next(wrapError('Quotations.list', error));
  }
});

// GET /api/quotations/overview — lightweight KPIs for Quotations overview cards.
quotationsRouter.get('/overview', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const stats = await quotationController.stats(organizationId);
    res.json({
      success: true,
      data: {
        totalCount: Number(stats.total || 0),
        totalQuotedValue: Number(stats.totalQuotedValue || 0),
        acceptedValue: Number(stats.acceptedValue || 0),
        newThisMonth: Number(stats.newThisMonth || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Quotations.overview', error));
  }
});

// GET /api/quotations/stats — list KPIs. Registered before /:id.
quotationsRouter.get('/stats', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    res.json(await quotationController.stats(organizationId));
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Quotations.stats', error));
  }
});

// GET /api/quotations/:id — fetch single quotation with item lines.
quotationsRouter.get(
  '/:id',
  validate({ params: quotationsSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      res.json(await quotationController.getById(req.params.id, organizationId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Quotations.getById', error));
    }
  },
);


// POST /api/quotations — create a quotation (header + item lines).
quotationsRouter.post('/', validate({ body: quotationsSchemas.create }), async (req, res, next) => {
  try {
    const { organizationId, userId } = currentUser(res);
    const result = await quotationController.create(req.body, organizationId, userId);
    res.status(201).json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Quotations.create', error));
  }
});

// PUT /api/quotations/:id — correct a quotation (header patch and/or item replacement).
quotationsRouter.put(
  '/:id',
  validate({ params: quotationsSchemas.idParams, body: quotationsSchemas.update }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(await quotationController.update(req.params.id, req.body, organizationId, userId));
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Quotations.update', error));
    }
  },
);

// PATCH /api/quotations/:id/status — change the quotation status.
quotationsRouter.patch(
  '/:id/status',
  validate({ params: quotationsSchemas.idParams, body: quotationsSchemas.changeStatus }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      res.json(
        await quotationController.changeStatus(req.params.id, req.body, organizationId, userId),
      );
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Quotations.changeStatus', error));
    }
  },
);

export default quotationsRouter;
