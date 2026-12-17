import { Router } from 'express';
import { Container } from 'typedi';
import { requireSuperAdmin } from '../superadmin.middleware';
import { DashboardRangePreset, SuperAdminDashboardService } from './dashboard.service';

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

export default dashboardRouter;
