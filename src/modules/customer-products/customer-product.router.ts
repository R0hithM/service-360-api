import { Router, Request, Response, NextFunction } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { CustomerProductController } from './customer-product.controller';
import { customerProductSchemas, ListCustomerProductsQuery } from './customer-product.schema';

const customerProductController = Container.get(CustomerProductController);
const customerProductsRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// POST /api/customer-products — register/add a product
customerProductsRouter.post(
  '/',
  validate({ body: customerProductSchemas.create }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await customerProductController.createCustomerProduct(
        req.body,
        organizationId,
        userId
      );
      res.status(201).json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.create', error));
    }
  }
);

// GET /api/customer-products — paginated list
customerProductsRouter.get(
  '/',
  validate({ query: customerProductSchemas.list }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as ListCustomerProductsQuery;
      const result = await customerProductController.listCustomerProducts(
        query.page,
        query.limit,
        query.customerId,
        query.productType,
        query.search,
        query.status,
        organizationId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.list', error));
    }
  }
);

// GET /api/customer-products/customer/:customerId — list by customer
customerProductsRouter.get(
  '/customer/:customerId',
  validate({ params: customerProductSchemas.customerParams }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await customerProductController.listByCustomer(
        req.params.customerId,
        organizationId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.listByCustomer', error));
    }
  }
);

// GET /api/customer-products/:id — get single
customerProductsRouter.get(
  '/:id',
  validate({ params: customerProductSchemas.idParams }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await customerProductController.getCustomerProduct(
        req.params.id,
        organizationId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.getById', error));
    }
  }
);

// PUT /api/customer-products/:id — update
customerProductsRouter.put(
  '/:id',
  validate({ params: customerProductSchemas.idParams, body: customerProductSchemas.update }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await customerProductController.updateCustomerProduct(
        req.params.id,
        req.body,
        organizationId,
        userId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.update', error));
    }
  }
);

// PATCH /api/customer-products/:id — partial update
customerProductsRouter.patch(
  '/:id',
  validate({ params: customerProductSchemas.idParams, body: customerProductSchemas.update }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await customerProductController.updateCustomerProduct(
        req.params.id,
        req.body,
        organizationId,
        userId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.patch', error));
    }
  }
);

// DELETE /api/customer-products/:id — soft delete
customerProductsRouter.delete(
  '/:id',
  validate({ params: customerProductSchemas.idParams }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await customerProductController.deleteCustomerProduct(
        req.params.id,
        organizationId,
        userId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.delete', error));
    }
  }
);

export default customerProductsRouter;

