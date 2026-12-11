import { Router, Response } from 'express';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { DashboardQuery, dashboardSchemas } from './dashboard.schema';
import { DashboardService } from './dashboard.service';

const dashboardRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

dashboardRouter.get('/', validate({ query: dashboardSchemas.query }), async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const query = req.query as unknown as DashboardQuery;
    const data = await DashboardService.getExecutiveDashboard(organizationId, query);
    res.json({ success: true, data });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(
      new ApiError('Dashboard.get', error instanceof Error ? error.message : String(error)),
    );
  }
});

export default dashboardRouter;
