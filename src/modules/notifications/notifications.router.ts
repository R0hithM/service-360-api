import { NextFunction, Request, Response, Router } from 'express';
import type { JwtPayload } from '../../middlewares/auth';
import { resolveUserPermissions } from '../../middlewares/permission';
import { ApiError } from '../../models/api-error';
import { AdminNotificationService, type AdminNotificationEventType } from './notifications.service';

const notificationsRouter = Router();

function getOrgId(res: Response): string {
  const orgId = (res.locals.user as JwtPayload | undefined)?.organizationId;
  if (!orgId) throw new ApiError('Auth.unauthorized', 'Missing organization context', 401);
  return orgId;
}

async function resolveAllowedEventTypes(
  res: Response,
): Promise<AdminNotificationEventType[] | undefined> {
  const user = res.locals.user as JwtPayload | undefined;
  if (!user) return [];
  const resolved = await resolveUserPermissions(res, user);
  if (!resolved) return [];
  if (resolved.roleCode === 'ADMINISTRATOR') return undefined;
  const set = new Set<AdminNotificationEventType>();
  if (resolved.granted.has('staff:view') || resolved.granted.has('staff:manage')) {
    set.add('staff_leave_applied');
    set.add('staff_punch_in');
    set.add('staff_punch_out');
  }
  if (resolved.granted.has('notifications:view')) {
    set.add('staff_punch_in');
    set.add('staff_punch_out');
    set.add('service_completed');
    set.add('support_ticket_updated');
  }
  return Array.from(set);
}

notificationsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = getOrgId(res);
    const limit = Number(req.query.limit || 30);
    const allowedEventTypes = await resolveAllowedEventTypes(res);
    const data = await AdminNotificationService.listForOrg(orgId, limit, allowedEventTypes);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.patch('/:id/read', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = getOrgId(res);
    const id = String(req.params.id || '');
    const allowedEventTypes = await resolveAllowedEventTypes(res);
    const data = await AdminNotificationService.markRead(orgId, id, allowedEventTypes);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post('/read-all', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = getOrgId(res);
    const allowedEventTypes = await resolveAllowedEventTypes(res);
    const data = await AdminNotificationService.markAllRead(orgId, allowedEventTypes);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

export default notificationsRouter;
