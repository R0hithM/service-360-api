import { Router } from 'express';
import { Container } from 'typedi';
import { z } from 'zod';
import { validate } from '../../../middlewares/validation';
import { requireSuperAdmin } from '../superadmin.middleware';
import { DashboardRangePreset, SuperAdminDashboardService } from './dashboard.service';

const kpiDetailsQuerySchema = z.object({
  metric: z.enum([
    'total_organizations',
    'active_organizations',
    'inactive_organizations',
    'suspended_organizations',
    'total_users',
    'currently_active_users',
    'total_logins_today',
    'orgs_logged_in_today',
    'total_logouts_today',
    'new_organizations_today',
    'failed_login_attempts',
  ]),
  preset: z.enum(['today', 'yesterday', '7d', '30d', 'custom']).optional(),
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
});

const dashboardRouter = Router();
const service = Container.get(SuperAdminDashboardService);

dashboardRouter.get('/', requireSuperAdmin, async (req, res, next) => {
  try {
    const preset = (String(req.query.preset || '7d') as DashboardRangePreset) || '7d';
    const fromDate = req.query.fromDate ? String(req.query.fromDate) : undefined;
    const toDate = req.query.toDate ? String(req.query.toDate) : undefined;
    const data = await service.getOverview(preset, fromDate, toDate);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

dashboardRouter.get(
  '/kpi-details',
  requireSuperAdmin,
  validate({ query: kpiDetailsQuerySchema }),
  async (req, res, next) => {
    try {
      const metric = String(req.query.metric || '');
      const preset = (String(req.query.preset || '7d') as DashboardRangePreset) || '7d';
      const fromDate = req.query.fromDate ? String(req.query.fromDate) : undefined;
      const toDate = req.query.toDate ? String(req.query.toDate) : undefined;
      const data = await service.getKpiDetails(metric, preset, fromDate, toDate);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },
);

export default dashboardRouter;
