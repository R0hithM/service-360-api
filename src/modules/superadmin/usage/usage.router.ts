import { Router } from 'express';
import { Container } from 'typedi';
import { z } from 'zod';
import { validate } from '../../../middlewares/validation';
import { requireSuperAdmin } from '../superadmin.middleware';
import { OrganizationUsageAggregatorService } from './usage-aggregator.service';
import { OrganizationUsageLimitsService } from './usage-limits.service';

const orgIdParamSchema = z.object({
  id: z.string().uuid(),
});

const nullablePositiveInt32 = z
  .number()
  .int()
  .positive()
  .max(2_147_483_647)
  .nullable()
  .optional();

const nullablePositiveBigInt = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER)
  .nullable()
  .optional();

export const updateUsageLimitsSchema = z
  .object({
    maxUsers: nullablePositiveInt32,
    maxCustomers: nullablePositiveInt32,
    maxInvoices: nullablePositiveInt32,
    maxDatabaseBytes: nullablePositiveBigInt,
    maxFileStorageBytes: nullablePositiveBigInt,
    enforceLimits: z.boolean().optional(),
  })
  .strict();

const usageRouter = Router();
const aggregator = Container.get(OrganizationUsageAggregatorService);
const limitsService = Container.get(OrganizationUsageLimitsService);

usageRouter.get('/storage/overview', requireSuperAdmin, async (_req, res, next) => {
  try {
    const data = await aggregator.getStorageOverview();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

usageRouter.post('/recalculate-usage', requireSuperAdmin, async (_req, res, next) => {
  try {
    await aggregator.recalculateAll();
    const data = await aggregator.getStorageOverview();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

usageRouter.get('/usage-limits', requireSuperAdmin, async (_req, res, next) => {
  try {
    const data = await limitsService.listAll();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

usageRouter.get(
  '/usage-limits/:id',
  requireSuperAdmin,
  validate({ params: orgIdParamSchema }),
  async (req, res, next) => {
    try {
      const data = await limitsService.getForOrganization(String(req.params.id));
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },
);

usageRouter.put(
  '/usage-limits/:id',
  requireSuperAdmin,
  validate({ params: orgIdParamSchema, body: updateUsageLimitsSchema }),
  async (req, res, next) => {
    try {
      const sa = res.locals.superAdmin as { superAdminId: string };
      const ip =
        (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
        req.ip ||
        null;
      const data = await limitsService.updateForOrganization(
        String(req.params.id),
        sa.superAdminId,
        req.body,
        ip,
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },
);

export default usageRouter;
