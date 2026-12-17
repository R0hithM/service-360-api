import { Router } from 'express';
import { Container } from 'typedi';
import { z } from 'zod';
import { validate } from '../../../middlewares/validation';
import { requireSuperAdmin, SuperAdminContext } from '../superadmin.middleware';
import { SuperAdminAuthService } from './auth.service';

const superAdminAuthRouter = Router();
const authService = Container.get(SuperAdminAuthService);

const loginSchema = z.object({
  identifier: z.string().trim().min(2).max(255),
  password: z.string().min(1).max(255),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(10).max(255),
});

const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(200).optional(),
  email: z.string().trim().email().max(255).optional(),
});

superAdminAuthRouter.post('/login', validate({ body: loginSchema }), async (req, res, next) => {
  try {
    const result = await authService.login(req.body.identifier, req.body.password, req.ip);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

superAdminAuthRouter.get('/me', requireSuperAdmin, async (_req, res, next) => {
  try {
    const sa = res.locals.superAdmin as SuperAdminContext;
    const profile = await authService.getProfile(sa.superAdminId);
    res.json({ success: true, data: profile });
  } catch (err) {
    next(err);
  }
});

superAdminAuthRouter.patch(
  '/profile',
  requireSuperAdmin,
  validate({ body: updateProfileSchema }),
  async (req, res, next) => {
    try {
      const sa = res.locals.superAdmin as SuperAdminContext;
      const profile = await authService.updateProfile(sa.superAdminId, req.body, req.ip);
      res.json({ success: true, data: profile });
    } catch (err) {
      next(err);
    }
  },
);

superAdminAuthRouter.post(
  '/change-password',
  requireSuperAdmin,
  validate({ body: changePasswordSchema }),
  async (req, res, next) => {
    try {
      const sa = res.locals.superAdmin as SuperAdminContext;
      const data = await authService.changePassword(
        sa.superAdminId,
        req.body.currentPassword,
        req.body.newPassword,
        req.ip,
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  },
);

superAdminAuthRouter.post('/logout', requireSuperAdmin, async (req, res, next) => {
  try {
    const sa = res.locals.superAdmin as SuperAdminContext;
    const data = await authService.logout(sa.superAdminId, sa.sessionId, req.ip);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

export default superAdminAuthRouter;
