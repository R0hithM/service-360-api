import { Router, Response } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { CustomerController } from './customer.controller';
import { CustomerOptionsQuery, ListCustomersQuery, customersSchemas } from './customers.schema';

const customerController = Container.get(CustomerController);
const customersRouter = Router();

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
