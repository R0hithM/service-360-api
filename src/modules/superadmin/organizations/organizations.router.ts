import { Router } from 'express';
import { Container } from 'typedi';
import { z } from 'zod';
import { validate } from '../../../middlewares/validation';
import { requireSuperAdmin, SuperAdminContext } from '../superadmin.middleware';
import { SuperAdminOrganizationsService } from './organizations.service';
import { SuperAdminNotificationService } from '../notifications/superadmin-notifications.service';

const orgsRouter = Router();
const service = Container.get(SuperAdminOrganizationsService);

const statusSchema = z.object({
  status: z.enum(['active', 'inactive', 'suspended']),
  reason: z.string().trim().max(500).optional(),
});

orgsRouter.get('/', requireSuperAdmin, async (req, res, next) => {
  try {
    const data = await service.list({
      search: req.query.search ? String(req.query.search) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 25,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

orgsRouter.get('/:id', requireSuperAdmin, async (req, res, next) => {
  try {
    const data = await service.getDetail(req.params.id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

orgsRouter.patch(
  '/:id/status',
  requireSuperAdmin,
  validate({ body: statusSchema }),
  async (req, res, next) => {
    try {
      const sa = res.locals.superAdmin as SuperAdminContext;
      const data = await service.updateStatus(req.params.id, sa.superAdminId, req.body, req.ip);
      void SuperAdminNotificationService.create({
        eventType: 'organization_status_changed',
        title: `Organization ${req.body.status}`,
        message: `Organization status updated to ${req.body.status}.`,
        referenceId: String(req.params.id),
        referenceRoute: '/superadmin/organizations',
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },
);

export default orgsRouter;
