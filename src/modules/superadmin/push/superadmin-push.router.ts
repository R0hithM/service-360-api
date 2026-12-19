import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { requireSuperAdmin } from '../superadmin.middleware';
import { validate } from '../../../middlewares/validation';
import { WebPushService } from '../../push/push.service';
import { createPushRateLimiter, pushEndpointSchema } from '../../push/push.router';

const superAdminPushRouter = Router();
const saPushRateLimiter = createPushRateLimiter();

superAdminPushRouter.use(requireSuperAdmin);

const subscribeSchema = z
  .object({
    endpoint: pushEndpointSchema,
    keys: z.object({
      p256dh: z.string().min(10).max(512),
      auth: z.string().min(6).max(256),
    }),
    deviceType: z.string().max(40).optional().nullable(),
    browserName: z.string().max(80).optional().nullable(),
    platform: z.string().max(80).optional().nullable(),
    installedPwa: z.boolean().optional(),
    notificationPermission: z.string().max(20).optional(),
  })
  .strict();

const unsubscribeSchema = z
  .object({
    endpoint: z.string().url().max(2048).optional().nullable(),
  })
  .strict();

superAdminPushRouter.get('/vapid-public-key', (_req: Request, res: Response) => {
  res.json({
    success: true,
    data: {
      configured: WebPushService.isConfigured(),
      publicKey: WebPushService.getVapidPublicKey(),
    },
  });
});

superAdminPushRouter.get('/status', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const saId = String((res.locals.superAdmin as { superAdminId?: string } | undefined)?.superAdminId || '');
    const data = await WebPushService.getStatus(saId);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

superAdminPushRouter.post(
  '/subscribe',
  saPushRateLimiter,
  validate({ body: subscribeSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const saId = String((res.locals.superAdmin as { superAdminId?: string } | undefined)?.superAdminId || '');
      const body = req.body as z.infer<typeof subscribeSchema>;
      const data = await WebPushService.upsertSubscription({
        userId: saId,
        organizationId: null,
        principalType: 'super_admin',
        endpoint: body.endpoint,
        p256dh: body.keys.p256dh,
        auth: body.keys.auth,
        deviceType: body.deviceType ?? null,
        browserName: body.browserName ?? null,
        platform: body.platform ?? null,
        installedPwa: Boolean(body.installedPwa),
        notificationPermission: body.notificationPermission ?? 'granted',
      });
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },
);

superAdminPushRouter.post(
  '/unsubscribe',
  validate({ body: unsubscribeSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const saId = String((res.locals.superAdmin as { superAdminId?: string } | undefined)?.superAdminId || '');
      const body = req.body as z.infer<typeof unsubscribeSchema>;
      await WebPushService.unsubscribeDevice(saId, body.endpoint ?? null);
      res.json({ success: true, data: { ok: true } });
    } catch (err) {
      next(err);
    }
  },
);

superAdminPushRouter.post('/test', saPushRateLimiter, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const saId = String((res.locals.superAdmin as { superAdminId?: string } | undefined)?.superAdminId || '');
    await WebPushService.dispatchToUsers([saId], null, {
      title: 'VYAVAST Super Admin Push Active',
      body: 'Test background notification delivered to your Super Admin device.',
      category: 'system_alerts',
      eventType: 'superadmin_push_test',
      url: '/superadmin/notifications',
    });
    res.json({ success: true, data: { ok: true } });
  } catch (err) {
    next(err);
  }
});

export default superAdminPushRouter;
