import { NextFunction, Request, Response, Router } from 'express';
import net from 'node:net';
import { z } from 'zod';
import type { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { WebPushService } from './push.service';

const pushRouter = Router();

export function createPushRateLimiter() {
  const RATE_WINDOW_MS = 60_000;
  const MAX_REQUESTS = 30;
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return function pushRateLimiter(req: Request, res: Response, next: NextFunction): void {
    const userId =
      (res.locals.user as JwtPayload | undefined)?.userId ||
      (res.locals.superAdmin as { superAdminId?: string } | undefined)?.superAdminId ||
      req.ip ||
      'anon';
    const now = Date.now();
    const cur = buckets.get(userId);
    if (!cur || cur.resetAt <= now) {
      buckets.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS });
      next();
      return;
    }
    if (cur.count >= MAX_REQUESTS) {
      res.status(429).json({ success: false, message: 'Too many push requests. Please slow down.' });
      return;
    }
    cur.count += 1;
    next();
  };
}

const pushRateLimiter = createPushRateLimiter();

function getUser(res: Response): JwtPayload {
  const user = res.locals.user as JwtPayload | undefined;
  if (!user?.userId || !user?.organizationId) {
    throw new ApiError('Auth.unauthorized', 'Missing organization context', 401);
  }
  return user;
}

const ALLOWED_PUSH_EXACT_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
]);

const ALLOWED_PUSH_HOST_SUFFIXES = [
  '.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
  '.push.samsungosp.com',
  '.vivopush.com',
];

export function isAllowedPushEndpointUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (net.isIP(host) !== 0) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain')
  ) {
    return false;
  }

  if (ALLOWED_PUSH_EXACT_HOSTS.has(host)) return true;
  return ALLOWED_PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

export const pushEndpointSchema = z
  .string()
  .url()
  .max(2048)
  .refine(isAllowedPushEndpointUrl, {
    message: 'Push subscription endpoint must be an HTTPS URL on a supported push provider host',
  });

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

const preferencesSchema = z
  .object({
    pushEnabled: z.boolean().optional(),
    customerAlerts: z.boolean().optional(),
    purchaseAlerts: z.boolean().optional(),
    salesAlerts: z.boolean().optional(),
    paymentAlerts: z.boolean().optional(),
    inventoryAlerts: z.boolean().optional(),
    serviceAlerts: z.boolean().optional(),
    systemAlerts: z.boolean().optional(),
  })
  .strict();

pushRouter.get('/vapid-public-key', (_req: Request, res: Response) => {
  res.json({
    success: true,
    data: {
      configured: WebPushService.isConfigured(),
      publicKey: WebPushService.getVapidPublicKey(),
    },
  });
});

pushRouter.get('/status', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const user = getUser(res);
    const data = await WebPushService.getStatus(user.userId);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

pushRouter.post(
  '/subscribe',
  pushRateLimiter,
  validate({ body: subscribeSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = getUser(res);
      const body = req.body as z.infer<typeof subscribeSchema>;
      const data = await WebPushService.upsertSubscription({
        userId: user.userId,
        organizationId: user.organizationId,
        principalType: 'erp_user',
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

pushRouter.post(
  '/unsubscribe',
  validate({ body: unsubscribeSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = getUser(res);
      const body = req.body as z.infer<typeof unsubscribeSchema>;
      await WebPushService.unsubscribeDevice(user.userId, body.endpoint ?? null);
      res.json({ success: true, data: { ok: true } });
    } catch (err) {
      next(err);
    }
  },
);

pushRouter.put(
  '/preferences',
  validate({ body: preferencesSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = getUser(res);
      const body = req.body as z.infer<typeof preferencesSchema>;
      const data = await WebPushService.updatePreferences(user.userId, user.organizationId, body);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },
);

pushRouter.post(
  '/test',
  pushRateLimiter,
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const user = getUser(res);
      await WebPushService.dispatchToUsers([user.userId], user.organizationId, {
        title: 'VYAVAST Background Push Active',
        body: 'Test notification delivered! Background alerts work even when the ERP tab is closed.',
        category: 'system_alerts',
        eventType: 'push_test',
        url: '/settings',
      });
      res.json({ success: true, data: { ok: true } });
    } catch (err) {
      next(err);
    }
  },
);

export default pushRouter;
