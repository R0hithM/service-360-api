import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import type { JwtPayload } from '../middlewares/auth';

/**
 * Sign a JWT access token.
 *
 * @param payload – claims to embed in the token (sub, email, etc.)
 * @returns signed token string
 */
export function signToken(payload: Omit<JwtPayload, 'iat' | 'exp'>): string {
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: '1d' as string & jwt.SignOptions['expiresIn'],
  });
}

/**
 * Verify a JWT token and return the decoded payload.
 *
 * @throws {JsonWebTokenError | TokenExpiredError} if the token is invalid
 */
export function verifyToken(token: string): JwtPayload {
  return jwt.verify(token, env.JWT_SECRET) as JwtPayload;
}
