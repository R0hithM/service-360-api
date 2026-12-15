import { Response, Router } from 'express';
import { Container } from 'typedi';
import { JwtPayload } from '../../middlewares/auth';
import { requirePermission } from '../../middlewares/permission';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { UserController } from './user.controller';
import { usersSchemas } from './users.schema';

const userController = Container.get(UserController);
const userRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

userRouter.post(
  '/',
  requirePermission('users:manage'),
  validate({ body: usersSchemas.create }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const user = await userController.createUser(req.body, organizationId, userId);
      res.status(201).json({ success: true, data: user });
    } catch (error: unknown) {
      next(
        error instanceof ApiError
          ? error
          : new ApiError('Users.createUser', error instanceof Error ? error.message : String(error)),
      );
    }
  },
);

userRouter.get('/', requirePermission('users:view', 'users:manage'), async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const users = await userController.getUsers(organizationId);
    res.json({ success: true, data: users });
  } catch (error: unknown) {
    next(
      error instanceof ApiError
        ? error
        : new ApiError('Users.getUsers', error instanceof Error ? error.message : String(error)),
    );
  }
});

userRouter.get('/:id', requirePermission('users:view', 'users:manage'), async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const user = await userController.getUserById(req.params.id, organizationId);
    res.json({ success: true, data: user });
  } catch (error: unknown) {
    next(
      error instanceof ApiError
        ? error
        : new ApiError('Users.getUserById', error instanceof Error ? error.message : String(error)),
    );
  }
});

userRouter.put(
  '/:id/password',
  requirePermission('users:manage'),
  validate({ body: usersSchemas.resetPassword }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await userController.resetPassword(
        req.params.id,
        req.body,
        organizationId,
        userId,
      );
      res.json(result);
    } catch (error: unknown) {
      next(
        error instanceof ApiError
          ? error
          : new ApiError(
              'Users.resetPassword',
              error instanceof Error ? error.message : String(error),
            ),
      );
    }
  },
);

userRouter.put(
  '/:id',
  requirePermission('users:manage'),
  validate({ body: usersSchemas.update }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const user = await userController.updateUser(req.params.id, req.body, organizationId, userId);
      res.json({ success: true, data: user });
    } catch (error: unknown) {
      next(
        error instanceof ApiError
          ? error
          : new ApiError('Users.updateUser', error instanceof Error ? error.message : String(error)),
      );
    }
  },
);

userRouter.delete('/:id', requirePermission('users:manage'), async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const success = await userController.deleteUser(req.params.id, organizationId);
    res.json({ success });
  } catch (error: unknown) {
    next(
      error instanceof ApiError
        ? error
        : new ApiError('Users.deleteUser', error instanceof Error ? error.message : String(error)),
    );
  }
});

export default userRouter;
