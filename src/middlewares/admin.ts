import { NextFunction, Request, Response } from 'express';
import { Container } from 'typedi';
import { AUTH } from '../config/constants';
import { ApiError } from '../models/api-error';
import { JwtPayload } from './auth';
import { RoleRepository } from '../modules/roles/role.repository';

export function adminMiddleware(_req: Request, res: Response, next: NextFunction): void {
  const user = res.locals.user as JwtPayload | undefined;
  if (!user) {
    res.status(401).json({
      success: false,
      errors: { type: 'AdminMiddleware', message: 'Unauthorized' },
    });
    return;
  }

  const roleRepository = Container.get(RoleRepository);
  roleRepository
    .findByIdForOrganization(user.roleId, user.organizationId)
    .then((role) => {
      if (!role || !role.isActive || role.name !== AUTH.DEFAULT_ADMIN_ROLE_NAME) {
        res.status(403).json({
          success: false,
          errors: { type: 'AdminMiddleware', message: 'Admin access required' },
        });
        return;
      }
      next();
    })
    .catch((error: unknown) => {
      next(new ApiError('AdminMiddleware', error instanceof Error ? error.message : String(error)));
    });
}
