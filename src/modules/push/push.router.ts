import { NextFunction, Request, Response, Router } from 'express';
import type { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { pushSchemas } from './push.schema';
import { PushService } from './push.service';

/**
 * Device registration for Web Push. Any authenticated user may manage their own
 * devices; what they are *sent* is decided by the notifying module.
 */
const pushRouter = Router();

const TEST_COOLDOWN_MS = 30_000;
const lastTestAt = new Map<string, number>();

function getUser(res: Response): JwtPayload {
  const user = res.locals.user as JwtPayload | undefined;
  if (!user?.userId || !user.organizationId) {
    throw new ApiError('Push.unauthorized', 'Missing user context', 401);
  }
  return user;
}

pushRouter.get('/config', (_req: Request, res: Response) => {
  res.json({
    success: true,
    data: { enabled: PushService.isEnabled(), publicKey: PushService.getPublicKey() },
  });
});

pushRouter.post(
  '/subscribe',
  validate({ body: pushSchemas.subscribe }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = getUser(res);
      if (!PushService.isEnabled()) {
        res.json({ success: true, data: { enabled: false, subscribed: false } });
        return;
      }
      await PushService.upsertSubscription(
        user.organizationId,
        user.userId,
        req.body,
        req.get('user-agent') ?? null,
      );
      res.json({ success: true, data: { enabled: true, subscribed: true } });
    } catch (err) {
      next(err);
    }
  },
);

pushRouter.post(
  '/unsubscribe',
  validate({ body: pushSchemas.unsubscribe }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = getUser(res);
      await PushService.removeSubscription(user.userId, req.body.endpoint);
      res.json({ success: true, data: { subscribed: false } });
    } catch (err) {
      next(err);
    }
  },
);

pushRouter.post('/test', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const user = getUser(res);
    if (!PushService.isEnabled()) {
      throw new ApiError('Push.disabled', 'Push notifications are not configured on the server', 503);
    }
    const now = Date.now();
    const last = lastTestAt.get(user.userId) ?? 0;
    if (now - last < TEST_COOLDOWN_MS) {
      throw new ApiError('Push.rateLimited', 'Please wait a few seconds before sending another test', 429);
    }
    lastTestAt.set(user.userId, now);
    if (lastTestAt.size > 5000) lastTestAt.clear();

    const devices = await PushService.countForUser(user.organizationId, user.userId);
    if (devices === 0) {
      throw new ApiError('Push.noDevices', 'No device is registered for push notifications', 404);
    }
    const delivered = await PushService.sendToUsers(user.organizationId, [user.userId], {
      title: 'Test notification',
      body: 'Push notifications are working on this device.',
      tag: 'push-test',
      eventType: 'push_test',
      url: '/',
    });
    res.json({ success: true, data: { devices, delivered } });
  } catch (err) {
    next(err);
  }
});

export default pushRouter;
