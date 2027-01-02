import { NextFunction, Request, Response, Router } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { requirePermission } from '../../middlewares/permission';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { AmcContractController } from './amc-contract.controller';
import {
  AmcBulkImportService,
  amcBulkImportBodySchema,
} from './amc-bulk-import.service';
import { amcContractSchemas } from './amc-contract.schema';

const amcContractController = Container.get(AmcContractController);
const amcBulkImportService = Container.get(AmcBulkImportService);
const amcContractsRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// POST /api/amc-contracts - Create new contract with validation & visits
amcContractsRouter.post(
  '/',
  validate({ body: amcContractSchemas.create }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await amcContractController.createContract(req.body, organizationId, userId);
      res.status(201).json({
        success: true,
        message: 'AMC Contract and scheduled visits registered successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('AmcContracts.createContract', error));
    }
  }
);

// POST /api/amc-contracts/bulk-import - Dry-run preview & idempotent import of equipment + warranty + AMC.
amcContractsRouter.post(
  '/bulk-import',
  requirePermission('amc:create'),
  validate({ body: amcBulkImportBodySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await amcBulkImportService.run(organizationId, userId, req.body);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('AmcContracts.bulkImport', error));
    }
  },
);

// GET /api/amc-contracts/overview - Lightweight KPIs for AMC overview cards
amcContractsRouter.get('/overview', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { organizationId } = currentUser(res);
    const result = await amcContractController.listContracts(undefined, undefined, 1, 1, organizationId);
    res.json({
      success: true,
      data: {
        activeCount: Number(result.summary?.totalActive || 0),
        expiringCount: Number(result.summary?.totalExpiring || 0),
        expiredCount: Number(result.summary?.totalExpired || 0),
        totalRegisteredCount: Number(result.summary?.totalContracts || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) return next(error);
    next(wrapError('AmcContracts.overview', error));
  }
});

// GET /api/amc-contracts - Organization-wide listing for AMC dashboard
amcContractsRouter.get(
  '/',
  validate({ query: amcContractSchemas.query }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const { status, search, page, limit } = req.query as {
        status?: string;
        search?: string;
        page?: number;
        limit?: number;
      };
      const result = await amcContractController.listContracts(
        status,
        search,
        page ? Number(page) : undefined,
        limit ? Number(limit) : undefined,
        organizationId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('AmcContracts.listContracts', error));
    }
  }
);

// GET /api/amc-contracts/customer/:customerId - Customer profile AMC agreements
amcContractsRouter.get(
  '/customer/:customerId',
  validate({ params: amcContractSchemas.customerParams }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await amcContractController.getContractsByCustomer(
        req.params.customerId,
        organizationId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('AmcContracts.getContractsByCustomer', error));
    }
  }
);

// GET /api/amc-contracts/:contractId - Single contract with all visits
amcContractsRouter.get(
  '/:contractId',
  validate({ params: amcContractSchemas.contractParams }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await amcContractController.getContractById(
        req.params.contractId,
        organizationId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('AmcContracts.getContractById', error));
    }
  }
);

// PUT /api/amc-contracts/visits/:visitId/assign - Assign technician to visit
amcContractsRouter.put(
  '/visits/:visitId/assign',
  validate({
    params: amcContractSchemas.visitParams,
    body: amcContractSchemas.assignVisit,
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await amcContractController.assignVisit(
        req.params.visitId,
        req.body,
        organizationId
      );
      res.json({
        success: true,
        message: 'Technician assigned to AMC service visit successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('AmcContracts.assignVisit', error));
    }
  }
);

// POST /api/amc-contracts/visits/:visitId/complete - Mark visit completed
amcContractsRouter.post(
  '/visits/:visitId/complete',
  validate({
    params: amcContractSchemas.visitParams,
    body: amcContractSchemas.completeVisit,
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await amcContractController.completeVisit(
        req.params.visitId,
        req.body,
        organizationId
      );
      res.json({
        success: true,
        message: 'AMC service visit marked as Completed',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('AmcContracts.completeVisit', error));
    }
  }
);

export default amcContractsRouter;
