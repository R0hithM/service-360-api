import { Router, Response } from 'express';
import { JwtPayload } from '../../middlewares/auth';
import { resolveUserPermissions } from '../../middlewares/permission';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { scopeDashboardByPermissions } from './dashboard-scope.helper';
import { DashboardQuery, dashboardSchemas } from './dashboard.schema';
import { DashboardService } from './dashboard.service';

const dashboardRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

dashboardRouter.get('/', validate({ query: dashboardSchemas.query }), async (req, res, next) => {
  try {
    const user = currentUser(res);
    const query = req.query as unknown as DashboardQuery;
    const rawData = await DashboardService.getExecutiveDashboard(user.organizationId, query);
    const rbac = await resolveUserPermissions(res, user);
    const data = rbac
      ? scopeDashboardByPermissions(rawData, rbac.roleCode, rbac.granted)
      : scopeDashboardByPermissions(rawData, null, new Set());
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
