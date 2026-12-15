import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { ApiError } from '../models/api-error';

export type JwtPayload = {
  userId: string;
  email: string;
  roleId: string;
  organizationId: string;
  securityRoleId?: string;
  securityRoleCode?: string;
};

export function authMiddleware(req: Request, _res: Response, next: NextFunction): void {
  try {
    const token = req.headers.authorization?.slice(7); // strip "Bearer ";
    if (!token) {
      _res.status(401).json({ message: 'Unauthorized' });
      return;
    };

    const decoded = jwt.verify(token, env.JWT_SECRET) as JwtPayload;
    _res.locals.user = decoded;
    next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) {
      logger.warn('Invalid JWT token', { message: error.message });
      _res.status(401).json({ message: 'Invalid or expired token' });
      return;
    }
    next(new ApiError('AuthMiddleware', error instanceof Error ? error.message : String(error)));
  }
}
