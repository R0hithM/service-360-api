import { Router } from 'express';
import { Container } from 'typedi';
import { z } from 'zod';
import { validate } from '../../../middlewares/validation';
import { requireSuperAdmin, SuperAdminContext } from '../superadmin.middleware';
import { SuperAdminSettingsService } from './settings.service';

const settingsRouter = Router();
const service = Container.get(SuperAdminSettingsService);

const updateSettingsSchema = z.object({
  sessionTimeoutMinutes: z.coerce.number().int().min(5).max(1440).optional(),
  auditRetentionDays: z.coerce.number().int().min(30).max(3650).optional(),
  activityRetentionDays: z.coerce.number().int().min(7).max(3650).optional(),
  notifyFailedLogins: z.boolean().optional(),
  notifyNewOrgs: z.boolean().optional(),
  dashboardDefaultRange: z.enum(['today', 'yesterday', '7d', '30d']).optional(),
});

settingsRouter.get('/', requireSuperAdmin, async (_req, res, next) => {
  try {
    const data = await service.getSettings();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

settingsRouter.patch(
  '/',
  requireSuperAdmin,
  validate({ body: updateSettingsSchema }),
  async (req, res, next) => {
    try {
      const sa = res.locals.superAdmin as SuperAdminContext;
      const data = await service.updateSettings(sa.superAdminId, req.body, req.ip);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },
);

export default settingsRouter;
