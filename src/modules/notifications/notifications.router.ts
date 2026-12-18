import { NextFunction, Request, Response, Router } from 'express';
import type { JwtPayload } from '../../middlewares/auth';
import { ApiError } from '../../models/api-error';
import { AdminNotificationService } from './notifications.service';

const notificationsRouter = Router();

function getOrgId(res: Response): string {
  const orgId = (res.locals.user as JwtPayload | undefined)?.organizationId;
  if (!orgId) throw new ApiError('Auth.unauthorized', 'Missing organization context', 401);
  return orgId;
}

notificationsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = getOrgId(res);
    const limit = Number(req.query.limit || 30);
    const data = await AdminNotificationService.listForOrg(orgId, limit);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.patch('/:id/read', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = getOrgId(res);
    const id = String(req.params.id || '');
    const data = await AdminNotificationService.markRead(orgId, id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post('/read-all', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = getOrgId(res);
    const data = await AdminNotificationService.markAllRead(orgId);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

export default notificationsRouter;
