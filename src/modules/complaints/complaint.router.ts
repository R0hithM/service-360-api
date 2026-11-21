import { NextFunction, Request, Response, Router } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { ComplaintController } from './complaint.controller';
import { complaintSchemas, ListComplaintsQuery } from './complaint.schema';

const controller = Container.get(ComplaintController);
const complaintRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// POST /api/complaints - Create complaint
complaintRouter.post(
  '/',
  validate({ body: complaintSchemas.create }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await controller.create(req.body, organizationId, userId);
      res.status(201).json({
        success: true,
        message: 'Complaint registered successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.create', error));
    }
  }
);

// GET /api/complaints - List complaints with pagination and filters
complaintRouter.get(
  '/',
  validate({ query: complaintSchemas.query }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await controller.list(organizationId, req.query as unknown as ListComplaintsQuery);
      res.json({
        success: true,
        data: result.items,
        pagination: result.pagination,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.list', error));
    }
  }
);

// GET /api/complaints/customer/:customerId - List complaints for a customer
complaintRouter.get(
  '/customer/:customerId',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const { customerId } = req.params;
      const result = await controller.listByCustomer(organizationId, customerId);
      res.json({
        success: true,
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.listByCustomer', error));
    }
  }
);

// GET /api/complaints/:id - Get complaint details
complaintRouter.get(
  '/:id',
  validate({ params: complaintSchemas.params }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const { id } = req.params;
      const result = await controller.getById(organizationId, id);
      res.json({
        success: true,
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.getById', error));
    }
  }
);

// PUT /api/complaints/:id - Update complaint / assign technician
complaintRouter.put(
  '/:id',
  validate({ params: complaintSchemas.params, body: complaintSchemas.update }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const { id } = req.params;
      const result = await controller.update(id, req.body, organizationId, userId);
      res.json({
        success: true,
        message: 'Complaint updated successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.update', error));
    }
  }
);

// DELETE /api/complaints/:id - Delete complaint
complaintRouter.delete(
  '/:id',
  validate({ params: complaintSchemas.params }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const { id } = req.params;
      await controller.delete(organizationId, id, userId);
      res.json({
        success: true,
        message: 'Complaint deleted successfully',
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.delete', error));
    }
  }
);

// POST /api/complaints/:id/restore - Restore soft-deleted complaint
complaintRouter.post(
  '/:id/restore',
  validate({ params: complaintSchemas.params }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const { id } = req.params;
      const result = await controller.restore(organizationId, id, userId);
      res.json({
        success: true,
        message: 'Complaint restored successfully',
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) return next(error);
      next(wrapError('Complaints.restore', error));
    }
  }
);

export default complaintRouter;
