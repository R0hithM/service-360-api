import { NextFunction, Request, RequestHandler, Response } from 'express';
import { dbConfig } from '../config/db';
import { JwtPayload } from './auth';

export interface StaffPortalContext {
  userId: string;
  organizationId: string;
  staffMemberId: string;
  staffCode: string;
  staffName: string;
  staffType: 'Field Agent' | 'Office / Sales Staff' | string;
}

/**
 * Verifies the authenticated JWT user is active in DB and linked to an active,
 * non-deleted `staff_members` record. Completely independent of ERP `security_roles`.
 */
export const requireStaffPortalAccess: RequestHandler = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const user = res.locals.user as JwtPayload | undefined;
    if (!user) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }

    const cached = res.locals.staffMember as StaffPortalContext | undefined;
    if (cached) {
      next();
      return;
    }

    const rows = (await dbConfig.query(
      `
      SELECT
        u.user_id,
        u.organization_id,
        sm.staff_member_id,
        sm.code AS staff_code,
        sm.name AS staff_name,
        sm.staff_type
      FROM users u
      JOIN staff_members sm
        ON sm.staff_member_id = u.staff_member_id
       AND sm.organization_id = u.organization_id
      WHERE u.user_id = $1
        AND u.organization_id = $2
        AND u.is_active = TRUE
        AND sm.is_active = TRUE
        AND sm.is_deleted = FALSE
      LIMIT 1
      `,
      [user.userId, user.organizationId],
    )) as Array<{
      user_id: string;
      organization_id: string;
      staff_member_id: string;
      staff_code: string;
      staff_name: string;
      staff_type: string;
    }>;

    if (rows.length === 0) {
      res.status(403).json({
        success: false,
        message: 'Forbidden: active staff portal profile required',
      });
      return;
    }

    const row = rows[0];
    res.locals.staffMember = {
      userId: row.user_id,
      organizationId: row.organization_id,
      staffMemberId: row.staff_member_id,
      staffCode: row.staff_code,
      staffName: row.staff_name,
      staffType: row.staff_type,
    } satisfies StaffPortalContext;

    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Restricts Field-Agent-only endpoints (services, trunk spares, cash handover)
 * so Office / Sales Staff cannot invoke field operations.
 */
export const requireFieldAgent: RequestHandler = (
  _req: Request,
  res: Response,
  next: NextFunction,
): void => {
  const ctx = res.locals.staffMember as StaffPortalContext | undefined;
  if (!ctx) {
    res.status(403).json({ success: false, message: 'Forbidden: staff context missing' });
    return;
  }
  if (ctx.staffType !== 'Field Agent') {
    res.status(403).json({
      success: false,
      message: 'Forbidden: Field Agent role required for this operation',
    });
    return;
  }
  next();
};
