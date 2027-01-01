import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { dbConfig } from '../config/db';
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
  sessionId?: string;
  tokenScope?: string;
};

export async function authMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = req.headers.authorization?.slice(7); // strip "Bearer ";
    if (!token) {
      _res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const decoded = jwt.verify(token, env.JWT_SECRET) as JwtPayload & { aud?: string };
    if (decoded.tokenScope === 'superadmin' || decoded.aud === 'service360-superadmin') {
      _res.status(401).json({ message: 'Super Admin tokens cannot access ERP tenant endpoints' });
      return;
    }

    if (dbConfig.isInitialized && decoded.userId && decoded.organizationId) {
      const rows = (await dbConfig.query(
        `SELECT
          u.is_active AS "userActive",
          o.is_active AS "orgActive",
          COALESCE(o.status, CASE WHEN o.is_active THEN 'active' ELSE 'inactive' END) AS "orgStatus",
          us.session_status AS "sessionStatus"
        FROM users u
        JOIN organizations o ON o.organization_id = u.organization_id
        LEFT JOIN user_sessions us
          ON us.session_id = $2
         AND us.user_id = u.user_id
        WHERE u.user_id = $1 AND u.organization_id = $3
        LIMIT 1`,
        [decoded.userId, decoded.sessionId ?? null, decoded.organizationId],
      )) as Array<{
        userActive: boolean;
        orgActive: boolean;
        orgStatus: string;
        sessionStatus: string | null;
      }>;

      const row = rows[0];
      if (!row || !row.userActive) {
        _res.status(401).json({ message: 'User account is inactive or not found' });
        return;
      }
      if (!row.orgActive || row.orgStatus !== 'active') {
        _res.status(401).json({
          message: 'Your organization has been deactivated or suspended. Please contact support.',
        });
        return;
      }
      if (decoded.sessionId && row.sessionStatus !== 'active') {
        _res.status(401).json({ message: 'Session has been revoked or expired' });
        return;
      }
    }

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
