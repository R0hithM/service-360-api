import { Router } from 'express';
import { Container } from 'typedi';
import { requireSuperAdmin } from '../superadmin.middleware';
import { SuperAdminUsersService } from './users.service';

const usersRouter = Router();
const service = Container.get(SuperAdminUsersService);

usersRouter.get('/', requireSuperAdmin, async (req, res, next) => {
  try {
    const data = await service.list({
      organizationId: req.query.organizationId ? String(req.query.organizationId) : undefined,
      role: req.query.role ? String(req.query.role) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 25,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

usersRouter.get('/by-organization', requireSuperAdmin, async (req, res, next) => {
  try {
    const data = await service.listByOrganization({
      organizationId: req.query.organizationId ? String(req.query.organizationId) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

usersRouter.get('/:id', requireSuperAdmin, async (req, res, next) => {
  try {
    const data = await service.getDetail(req.params.id);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

export default usersRouter;
