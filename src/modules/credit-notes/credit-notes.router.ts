import { Response, Router } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { CreditNotesController } from './credit-notes.controller';
import { creditNotesSchemas, ListCreditNotesQuery } from './credit-notes.schema';

const controller = Container.get(CreditNotesController);
const creditNotesRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

creditNotesRouter.get(
  '/',
  validate({ query: creditNotesSchemas.list }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as ListCreditNotesQuery;
      const result = await controller.list(
        query.page,
        query.limit,
        query.search,
        query.status,
        query.tab,
        query.customerId,
        query.issueDateFrom,
        query.issueDateTo,
        query.sortBy,
        query.sortOrder,
        organizationId,
      );
      res.json({ success: true, ...result });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CreditNotes.list', error));
    }
  },
);

creditNotesRouter.get('/overview', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const stats = await controller.stats(organizationId);
    res.json({
      success: true,
      data: {
        totalNotes: Number(stats.totalNotes || 0),
        totalAdvanceHeld: Number(stats.totalAdvanceHeld || 0),
        totalAdjustedToInvoice: Number(stats.totalAdjustedToInvoice || 0),
        pendingConversion: Number(stats.pendingConversionCount || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('CreditNotes.overview', error));
  }
});

creditNotesRouter.get('/stats', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const data = await controller.stats(organizationId);
    res.json({ success: true, data });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('CreditNotes.stats', error));
  }
});

creditNotesRouter.get(
  '/customer/:customerId',
  validate({ params: creditNotesSchemas.customerIdParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await controller.getByCustomer(req.params.customerId, organizationId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CreditNotes.getByCustomer', error));
    }
  },
);

creditNotesRouter.get(
  '/:id',
  validate({ params: creditNotesSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await controller.getById(req.params.id, organizationId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CreditNotes.getById', error));
    }
  },
);

creditNotesRouter.post(
  '/',
  validate({ body: creditNotesSchemas.create }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await controller.create(req.body, organizationId, userId);
      res.status(201).json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CreditNotes.create', error));
    }
  },
);

creditNotesRouter.put(
  '/:id',
  validate({ params: creditNotesSchemas.idParams, body: creditNotesSchemas.update }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await controller.update(req.params.id, req.body, organizationId, userId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CreditNotes.update', error));
    }
  },
);

creditNotesRouter.post(
  '/:id/issue',
  validate({ params: creditNotesSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await controller.issue(req.params.id, organizationId, userId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CreditNotes.issue', error));
    }
  },
);

creditNotesRouter.post(
  '/:id/cancel',
  validate({ params: creditNotesSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await controller.cancel(req.params.id, organizationId, userId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CreditNotes.cancel', error));
    }
  },
);

creditNotesRouter.get(
  '/:id/payments',
  validate({ params: creditNotesSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await controller.getPayments(req.params.id, organizationId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CreditNotes.getPayments', error));
    }
  },
);

creditNotesRouter.post(
  '/:id/payments',
  validate({ params: creditNotesSchemas.idParams, body: creditNotesSchemas.addPayment }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await controller.addPayment(req.params.id, req.body, organizationId, userId);
      res.status(201).json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CreditNotes.addPayment', error));
    }
  },
);

creditNotesRouter.get(
  '/:id/refunds',
  validate({ params: creditNotesSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await controller.getRefundHistory(req.params.id, organizationId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CreditNotes.refundHistory', error));
    }
  },
);

creditNotesRouter.post(
  '/:id/refund',
  validate({ params: creditNotesSchemas.idParams, body: creditNotesSchemas.refund }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await controller.refund(req.params.id, req.body, organizationId, userId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CreditNotes.refund', error));
    }
  },
);

creditNotesRouter.post(
  '/:id/convert-to-invoice',
  validate({ params: creditNotesSchemas.idParams, body: creditNotesSchemas.convertToInvoice }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await controller.convertToInvoice(req.params.id, req.body, organizationId, userId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CreditNotes.convertToInvoice', error));
    }
  },
);

creditNotesRouter.post(
  '/:id/apply',
  validate({ params: creditNotesSchemas.idParams, body: creditNotesSchemas.applyToInvoice }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await controller.applyToInvoice(req.params.id, req.body, organizationId, userId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CreditNotes.applyToInvoice', error));
    }
  },
);

creditNotesRouter.delete(
  '/:id',
  validate({ params: creditNotesSchemas.idParams }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await controller.remove(req.params.id, organizationId, userId);
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CreditNotes.delete', error));
    }
  },
);

export default creditNotesRouter;
