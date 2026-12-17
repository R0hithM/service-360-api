import { Router } from 'express';
import { Container } from 'typedi';
import { requireSuperAdmin, SuperAdminContext } from '../superadmin.middleware';
import { SessionTrackingService } from './sessions.service';

const sessionsRouter = Router();
const service = Container.get(SessionTrackingService);

sessionsRouter.get('/', requireSuperAdmin, async (req, res, next) => {
  try {
    const data = await service.listSessions({
      organizationId: req.query.organizationId ? String(req.query.organizationId) : undefined,
      userId: req.query.userId ? String(req.query.userId) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      fromTs: req.query.fromTs ? Number(req.query.fromTs) : undefined,
      toTs: req.query.toTs ? Number(req.query.toTs) : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 25,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

sessionsRouter.post('/:sessionId/revoke', requireSuperAdmin, async (req, res, next) => {
  try {
    const sa = res.locals.superAdmin as SuperAdminContext;
    const data = await service.revokeSession(req.params.sessionId, sa.superAdminId, req.ip);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

export default sessionsRouter;
