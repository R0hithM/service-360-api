import { Router, Response } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { StaffSparesController } from './staff-spares.controller';
import { assignStaffSpareSchema, returnStaffSpareSchema } from './staff-spares.schema';

const controller = Container.get(StaffSparesController);
const staffSparesRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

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

// GET /api/staff-spares/transfers/:staffMemberId
staffSparesRouter.get('/transfers/:staffMemberId', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const { staffMemberId } = req.params;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    const result = await controller.getTransfers(staffMemberId, limit, organizationId);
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
