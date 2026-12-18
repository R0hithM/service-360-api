import { NextFunction, Request, Response, Router } from 'express';
import { requireSuperAdmin } from '../superadmin.middleware';
import { SuperAdminNotificationService } from './superadmin-notifications.service';

const superAdminNotificationsRouter = Router();

superAdminNotificationsRouter.use(requireSuperAdmin);

superAdminNotificationsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const limit = Number(req.query.limit || 40);
    const data = await SuperAdminNotificationService.list(limit);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

superAdminNotificationsRouter.patch('/:id/read', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await SuperAdminNotificationService.markRead(String(req.params.id || ''));
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

superAdminNotificationsRouter.post('/read-all', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await SuperAdminNotificationService.markAllRead();
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

export default superAdminNotificationsRouter;
