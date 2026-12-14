import { NextFunction, Request, RequestHandler, Response } from 'express';
import { dbConfig } from '../config/db';
import { JwtPayload } from './auth';

export interface MethodPermissionMap {
  GET?: string[];
  POST?: string[];
  PUT?: string[];
  PATCH?: string[];
  DELETE?: string[];
  /** Allows authenticated org users to read lightweight `/options` dropdown endpoints. */
  allowOptions?: boolean;
}

async function resolveUserPermissions(
  res: Response,
  user: JwtPayload,
): Promise<{ roleCode: string; granted: Set<string> } | null> {
  const cached = res.locals._rbacResolved as
    | { roleCode: string; granted: Set<string> }
    | undefined;
  if (cached) return cached;

  if (user.securityRoleCode === 'ADMINISTRATOR') {
    const result = { roleCode: 'ADMINISTRATOR', granted: new Set<string>() };
    res.locals._rbacResolved = result;
    return result;
  }

  const rows = (await dbConfig.query(
    `
    SELECT sr.code AS role_code, p.code AS perm_code
    FROM users u
    JOIN security_roles sr ON sr.security_role_id = u.security_role_id
    LEFT JOIN security_role_permissions srp ON srp.security_role_id = sr.security_role_id
    LEFT JOIN permissions p ON p.permission_id = srp.permission_id
    WHERE u.user_id = $1 AND u.organization_id = $2 AND u.is_active = TRUE
    `,
    [user.userId, user.organizationId],
  )) as Array<{ role_code: string; perm_code: string | null }>;

  if (rows.length === 0) {
    return null;
  }

  const result = {
    roleCode: rows[0].role_code,
    granted: new Set(rows.map((r) => r.perm_code).filter((c): c is string => Boolean(c))),
  };
  res.locals._rbacResolved = result;
  return result;
}

/**
 * Enforces micro-level RBAC permission(s) for the authenticated user's
 * security role. `ADMINISTRATOR` always passes; other roles must hold at least
 * one of the specified permission codes in `security_role_permissions`.
 */
export function requirePermission(...requiredCodes: string[]): RequestHandler {
  return async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = res.locals.user as JwtPayload | undefined;
      if (!user) {
        res.status(401).json({ success: false, message: 'Unauthorized' });
        return;
      }

      const resolved = await resolveUserPermissions(res, user);
      if (!resolved) {
        res.status(403).json({
          success: false,
          message: 'Forbidden: no active security role assigned',
        });
        return;
      }

      if (resolved.roleCode === 'ADMINISTRATOR') {
        next();
        return;
      }

      const allowed = requiredCodes.some((code) => resolved.granted.has(code));
      if (!allowed) {
        res.status(403).json({
          success: false,
          message: `Forbidden: requires permission (${requiredCodes.join(' or ')})`,
        });
        return;
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Centralized HTTP-method-aware RBAC guard for mounted module routers.
 * Fails closed (403) for any HTTP method not explicitly mapped.
 */
export function requireMethodPermissions(map: MethodPermissionMap): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const method = req.method.toUpperCase() as keyof Omit<MethodPermissionMap, 'allowOptions'>;

    if (map.allowOptions && method === 'GET' && req.path.endsWith('/options')) {
      const user = res.locals.user as JwtPayload | undefined;
      if (!user) {
        res.status(401).json({ success: false, message: 'Unauthorized' });
        return;
      }
      next();
      return;
    }

    const requiredCodes = map[method];
    if (!requiredCodes || requiredCodes.length === 0) {
      res.status(403).json({
        success: false,
        message: `Forbidden: ${method} is not permitted on this resource`,
      });
      return;
    }

    const handler = requirePermission(...requiredCodes);
    await handler(req, res, next);
  };
}
