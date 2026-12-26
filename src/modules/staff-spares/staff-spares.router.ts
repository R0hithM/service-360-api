import { Router, Response } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { StaffSparesController } from './staff-spares.controller';
import {
  assignBulkStaffSparesSchema,
  assignStaffSpareSchema,
  consumeStaffSpareSchema,
  returnStaffSpareSchema,
  type TransferHistoryFilter,
} from './staff-spares.schema';

const controller = Container.get(StaffSparesController);
const staffSparesRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// GET /api/staff-spares/dashboard
staffSparesRouter.get('/dashboard', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const status =
      req.query.status === 'active' || req.query.status === 'inactive' || req.query.status === 'all'
        ? req.query.status
        : 'all';
    const stockFilter =
      req.query.stockFilter === 'with_stock' ||
      req.query.stockFilter === 'zero_stock' ||
      req.query.stockFilter === 'all'
        ? req.query.stockFilter
        : 'all';
    const date = typeof req.query.date === 'string' ? req.query.date : undefined;
    const result = await controller.getDashboard(search, status, stockFilter, date, organizationId);
    res.json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('StaffSpares.getDashboard', error));
  }
});

// GET /api/staff-spares/staff/:staffMemberId
staffSparesRouter.get('/staff/:staffMemberId', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const { staffMemberId } = req.params;
    const result = await controller.getStaffTrunk(staffMemberId, organizationId);
    res.json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('StaffSpares.getStaffTrunk', error));
  }
});

// POST /api/staff-spares/assign
staffSparesRouter.post('/assign', validate({ body: assignStaffSpareSchema }), async (req, res, next) => {
  try {
    const { organizationId, userId } = currentUser(res);
    const result = await controller.assignSparePart(req.body, organizationId, userId);
    res.status(201).json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('StaffSpares.assignSparePart', error));
  }
});

// POST /api/staff-spares/assign-bulk
staffSparesRouter.post(
  '/assign-bulk',
  validate({ body: assignBulkStaffSparesSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await controller.assignBulkSpareParts(req.body, organizationId, userId);
      res.status(201).json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('StaffSpares.assignBulkSpareParts', error));
    }
  },
);

// POST /api/staff-spares/return
staffSparesRouter.post('/return', validate({ body: returnStaffSpareSchema }), async (req, res, next) => {
  try {
    const { organizationId, userId } = currentUser(res);
    const result = await controller.returnSparePart(req.body, organizationId, userId);
    res.json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('StaffSpares.returnSparePart', error));
  }
});

// POST /api/staff-spares/consume
staffSparesRouter.post(
  '/consume',
  validate({ body: consumeStaffSpareSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await controller.consumeSparePart(req.body, organizationId, userId);
      res.status(201).json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('StaffSpares.consumeSparePart', error));
    }
  },
);

// GET /api/staff-spares/daily-movement/:staffMemberId
staffSparesRouter.get('/daily-movement/:staffMemberId', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const { staffMemberId } = req.params;
    const date = typeof req.query.date === 'string' ? req.query.date : undefined;
    const result = await controller.getDailyMovement(staffMemberId, date, organizationId);
    res.json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('StaffSpares.getDailyMovement', error));
  }
});

// GET /api/staff-spares/transfers/:staffMemberId
staffSparesRouter.get('/transfers/:staffMemberId', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const { staffMemberId } = req.params;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    const transferType =
      req.query.transferType === 'ISSUE' ||
      req.query.transferType === 'RETURN' ||
      req.query.transferType === 'CONSUME'
        ? req.query.transferType
        : undefined;
    const sparePartId = typeof req.query.sparePartId === 'string' ? req.query.sparePartId : undefined;
    const fromDate = req.query.fromDate ? Number(req.query.fromDate) : undefined;
    const toDate = req.query.toDate ? Number(req.query.toDate) : undefined;
    const filters: TransferHistoryFilter = {
      transferType,
      sparePartId,
      fromDate: Number.isFinite(fromDate) ? fromDate : undefined,
      toDate: Number.isFinite(toDate) ? toDate : undefined,
    };
    const result = await controller.getTransfers(staffMemberId, limit, organizationId, filters);
    res.json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('StaffSpares.getTransfers', error));
  }
});

export default staffSparesRouter;
