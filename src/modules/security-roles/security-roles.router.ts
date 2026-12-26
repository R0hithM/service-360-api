import { Response, Router } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { requirePermission } from '../../middlewares/permission';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { SecurityRoleController } from './security-role.controller';
import { securityRolesSchemas } from './security-roles.schema';

const controller = Container.get(SecurityRoleController);
const securityRolesRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

securityRolesRouter.get(
  '/options',
  requirePermission('users:view', 'users:create', 'users:edit', 'roles:manage'),
  async (_req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await controller.options(organizationId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('SecurityRoles.options', error));
    }
  },
);

securityRolesRouter.get(
  '/permissions-catalog',
  requirePermission('users:view', 'roles:manage'),
  async (_req, res, next) => {
    try {
      const data = await controller.permissionsCatalog();
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('SecurityRoles.catalog', error));
    }
  },
);

securityRolesRouter.get(
  '/',
  requirePermission('users:view', 'roles:manage'),
  async (_req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const data = await controller.list(organizationId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('SecurityRoles.list', error));
    }
  },
);

securityRolesRouter.post(
  '/',
  requirePermission('roles:manage'),
  validate({ body: securityRolesSchemas.create }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await controller.create(req.body, organizationId, userId);
      res.status(201).json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('SecurityRoles.create', error));
    }
  },
);

securityRolesRouter.put(
  '/:id/permissions',
  requirePermission('roles:manage'),
  validate({ body: securityRolesSchemas.updatePermissions }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await controller.updatePermissions(req.params.id, req.body, organizationId, userId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('SecurityRoles.updatePermissions', error));
    }
  },
);

securityRolesRouter.put(
  '/:id',
  requirePermission('roles:manage'),
  validate({ body: securityRolesSchemas.update }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const data = await controller.update(req.params.id, req.body, organizationId, userId);
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('SecurityRoles.update', error));
    }
  },
);

securityRolesRouter.delete(
  '/:id',
  requirePermission('roles:manage'),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await controller.remove(req.params.id, organizationId);
      res.json(result);
    } catch (error: unknown) {
      next(error instanceof ApiError ? error : wrapError('SecurityRoles.delete', error));
    }
  },
);

export default securityRolesRouter;
