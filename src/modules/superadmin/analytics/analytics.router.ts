import { Router } from 'express';
import { Container } from 'typedi';
import { requireSuperAdmin } from '../superadmin.middleware';
import { SuperAdminAnalyticsService } from './analytics.service';

const analyticsRouter = Router();
const service = Container.get(SuperAdminAnalyticsService);

analyticsRouter.get('/', requireSuperAdmin, async (req, res, next) => {
  try {
    const days = req.query.days ? Number(req.query.days) : 30;
    const data = await service.getUsageAnalytics(days);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

export default analyticsRouter;
