import { NextFunction, Request, Response, Router } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { CustomerWarrantyController } from './customer-warranty.controller';
import { customerWarrantySchemas, ListOrganizationWarrantiesQuery } from './customer-warranty.schema';

const customerWarrantyController = Container.get(CustomerWarrantyController);
const customerWarrantiesRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// GET /api/customer-warranties/overview - Lightweight KPIs for Warranty Management overview cards
customerWarrantiesRouter.get('/overview', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { organizationId } = currentUser(res);
    const result = await customerWarrantyController.getOrganizationWarranties(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      1,
      1,
      organizationId
    );
    res.json({
      success: true,
      data: {
        activeCount: Number(result.summary?.activeCount || 0),
        expiringCount: Number(result.summary?.expiringCount || 0),
        expiredCount: Number(result.summary?.expiredCount || 0),
        totalRegisteredCount: Number(result.summary?.totalRegisteredProducts || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) return next(error);
    next(wrapError('CustomerWarranties.overview', error));
  }
});

// GET /api/customer-warranties
customerWarrantiesRouter.get(
  '/',
  validate({ query: customerWarrantySchemas.organizationWarrantiesQuery }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as ListOrganizationWarrantiesQuery;
      const result = await customerWarrantyController.getOrganizationWarranties(
        query.status,
        query.period,
        query.startDate,
        query.endDate,
        query.search,
        query.page,
        query.limit,
        organizationId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerWarranties.getOrganizationWarranties', error));
    }
  }
);

// GET /api/customer-warranties/customer/:customerId
customerWarrantiesRouter.get(
  '/customer/:customerId',
  validate({ params: customerWarrantySchemas.customerParams }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await customerWarrantyController.getWarrantiesByCustomer(
        req.params.customerId,
        organizationId,
        userId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerWarranties.getByCustomer', error));
    }
  }
);

// GET /api/customer-warranties/product/:customerProductId/services
customerWarrantiesRouter.get(
  '/product/:customerProductId/services',
  validate({ params: customerWarrantySchemas.productParams }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await customerWarrantyController.getServicesByProduct(
        req.params.customerProductId,
        organizationId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerWarranties.getServicesByProduct', error));
    }
  }
);

// GET /api/customer-warranties/customer/:customerId/history
customerWarrantiesRouter.get(
  '/customer/:customerId/history',
  validate({
    params: customerWarrantySchemas.customerParams,
    query: customerWarrantySchemas.historyQuery,
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const { customerProductId, status, search, page, limit } = req.query as {
        customerProductId?: string;
        status?: string;
        search?: string;
        page?: number;
        limit?: number;
      };
      const result = await customerWarrantyController.getHistoryByCustomer(
        req.params.customerId,
        customerProductId,
        status,
        search,
        page,
        limit,
        organizationId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerWarranties.getHistory', error));
    }
  }
);

// PUT /api/customer-warranties/services/:serviceId/assign
customerWarrantiesRouter.put(
  '/services/:serviceId/assign',
  validate({
    params: customerWarrantySchemas.idParams,
    body: customerWarrantySchemas.assign,
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await customerWarrantyController.assignTechnician(
        req.params.serviceId,
        req.body,
        organizationId,
        userId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerWarranties.assign', error));
    }
  }
);

// PUT /api/customer-warranties/services/:serviceId/reschedule
customerWarrantiesRouter.put(
  '/services/:serviceId/reschedule',
  validate({
    params: customerWarrantySchemas.idParams,
    body: customerWarrantySchemas.reschedule,
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await customerWarrantyController.rescheduleService(
        req.params.serviceId,
        req.body,
        organizationId,
        userId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerWarranties.reschedule', error));
    }
  }
);

// POST /api/customer-warranties/services/:serviceId/start
customerWarrantiesRouter.post(
  '/services/:serviceId/start',
  validate({
    params: customerWarrantySchemas.idParams,
    body: customerWarrantySchemas.start,
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await customerWarrantyController.startService(
        req.params.serviceId,
        req.body,
        organizationId,
        userId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerWarranties.start', error));
    }
  }
);

// POST /api/customer-warranties/services/:serviceId/complete
customerWarrantiesRouter.post(
  '/services/:serviceId/complete',
  validate({
    params: customerWarrantySchemas.idParams,
    body: customerWarrantySchemas.complete,
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await customerWarrantyController.completeService(
        req.params.serviceId,
        req.body,
        organizationId,
        userId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerWarranties.complete', error));
    }
  }
);

// POST /api/customer-warranties/services/:serviceId/cancel
customerWarrantiesRouter.post(
  '/services/:serviceId/cancel',
  validate({
    params: customerWarrantySchemas.idParams,
    body: customerWarrantySchemas.cancel,
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await customerWarrantyController.cancelService(
        req.params.serviceId,
        req.body,
        organizationId,
        userId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('CustomerWarranties.cancel', error));
    }
  }
);

export default customerWarrantiesRouter;

