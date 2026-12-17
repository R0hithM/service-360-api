import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import { dbConfig } from '../../config/db';
import { SuperAdmin } from '../../models/entities/super-admin';

export const SUPERADMIN_JWT_ISSUER = 'service360-superadmin-auth';
export const SUPERADMIN_JWT_AUDIENCE = 'service360-superadmin';

export interface SuperAdminJwtPayload {
  sub: string;
  username: string;
  email: string;
  tokenScope: 'superadmin';
  sessionId: string;
  iat?: number;
  exp?: number;
  iss?: string;
  aud?: string;
}

export interface SuperAdminContext {
  superAdminId: string;
  username: string;
  email: string;
  fullName: string;
  sessionId: string;
}

function getSuperAdminSecret(): string {
  return env.SUPERADMIN_JWT_SECRET || env.JWT_SECRET;
}

export function signSuperAdminToken(
  payload: Omit<SuperAdminJwtPayload, 'iat' | 'exp' | 'iss' | 'aud' | 'tokenScope'>,
): string {
  return jwt.sign(
    {
      ...payload,
      tokenScope: 'superadmin',
    },
    getSuperAdminSecret(),
    {
      expiresIn: '12h',
      issuer: SUPERADMIN_JWT_ISSUER,
      audience: SUPERADMIN_JWT_AUDIENCE,
    },
  );
}

export function verifySuperAdminToken(token: string): SuperAdminJwtPayload {
  return jwt.verify(token, getSuperAdminSecret(), {
    issuer: SUPERADMIN_JWT_ISSUER,
    audience: SUPERADMIN_JWT_AUDIENCE,
  }) as SuperAdminJwtPayload;
}

export async function requireSuperAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ success: false, errors: { type: 'SuperAdmin.auth', message: 'Unauthorized' } });
      return;
    }

    const decoded = verifySuperAdminToken(token);
    if (decoded.tokenScope !== 'superadmin' || !decoded.sub) {
      res.status(403).json({
        success: false,
        errors: { type: 'SuperAdmin.auth', message: 'Forbidden: Super Admin access required' },
      });
      return;
    }

    const admin = await dbConfig.getRepository(SuperAdmin).findOne({
      where: { superAdminId: decoded.sub },
    });
    if (!admin || admin.status !== 'active') {
      res.status(403).json({
        success: false,
        errors: { type: 'SuperAdmin.auth', message: 'Super Admin account is inactive or not found' },
      });
      return;
    }

    const ctx: SuperAdminContext = {
      superAdminId: admin.superAdminId,
      username: admin.username,
      email: admin.email,
      fullName: admin.fullName,
      sessionId: decoded.sessionId,
    };
    res.locals.superAdmin = ctx;
    next();
  } catch (err) {
    if (err instanceof jwt.JsonWebTokenError) {
      res.status(401).json({
        success: false,
        errors: { type: 'SuperAdmin.auth', message: 'Invalid or expired Super Admin token' },
      });
      return;
    }
    next(err);
  }
}
