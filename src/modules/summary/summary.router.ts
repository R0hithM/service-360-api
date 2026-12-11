import { Router, Response } from 'express';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import {
  SummaryQueryParams,
  summaryQuerySchema,
  SummaryTabKey,
  summaryTabParamsSchema,
} from './summary.schema';
import { SummaryService } from './summary.service';

const summaryRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

summaryRouter.get(
  '/overview',
  validate({ query: summaryQuerySchema }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await SummaryService.getOverview(
        organizationId,
        req.query as unknown as SummaryQueryParams,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('Summary.overview', error));
    }
  },
);

summaryRouter.get(
  '/tab/:tabKey',
  validate({ params: summaryTabParamsSchema, query: summaryQuerySchema }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const { tabKey } = req.params as unknown as { tabKey: SummaryTabKey };
      const data = await SummaryService.getTabDetail(
        organizationId,
        tabKey,
        req.query as unknown as SummaryQueryParams,
      );
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('Summary.tab', error));
    }
  },
);

export default summaryRouter;
