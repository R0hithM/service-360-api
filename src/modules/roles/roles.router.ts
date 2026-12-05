import { Router, Response } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { RoleController } from './role.controller';
import { rolesSchemas } from './roles.schema';

const roleController = Container.get(RoleController);
const rolesRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// GET /api/roles/options — lightweight active roles for dropdowns (no permissions matrix).
rolesRouter.get('/options', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const roles = await roleController.list(organizationId);
    const options = roles
      .filter((r) => r.isActive !== false)
      .map((r) => ({
        id: r.id,
        name: r.name,
        isSystem: r.isSystem,
      }));
    res.json({ success: true, data: options });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Roles.options', error));
  }
});

// GET /api/roles — all roles for the organization (no pagination).
rolesRouter.get('/', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    res.json(await roleController.list(organizationId));
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Roles.list', error));
  }
});

// POST /api/roles — create a custom (non-system) role.
rolesRouter.post('/', validate({ body: rolesSchemas.create }), async (req, res, next) => {
  try {
    const { organizationId, userId } = currentUser(res);
    const result = await roleController.create(req.body, organizationId, userId);
    res.status(201).json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Roles.create', error));
  }
});

// PUT /api/roles/:id — edit a custom role (system roles are rejected).
rolesRouter.put(
  '/:id',
  validate({ params: rolesSchemas.idParams, body: rolesSchemas.update }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await roleController.update(req.params.id, req.body, organizationId, userId);
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Roles.update', error));
    }
  },
);

export default rolesRouter;
