import { createHash, createHmac, randomBytes } from 'crypto';
import jwt from 'jsonwebtoken';
import { SESSION } from '../config/constants';
import { env } from '../config/env';
import type { JwtPayload } from '../middlewares/auth';

/**
 * Sign a short-lived JWT access token. The refresh token keeps the session alive.
 *
 * @param payload – claims to embed in the token (sub, email, etc.)
 * @returns signed token string
 */
export function signToken(payload: Omit<JwtPayload, 'iat' | 'exp'>): string {
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: SESSION.ACCESS_TOKEN_TTL,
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

/** A new opaque refresh token. Only its hash (`hashRefreshToken`) is stored. */
export function newRefreshToken(): string {
  return randomBytes(48).toString('base64url');
}

/**
 * The token that replaces `refreshToken` when it is used. Derived with the server
 * secret, so tabs that send the same token at once all receive the same new one.
 */
export function nextRefreshToken(sessionId: string, refreshToken: string): string {
  return createHmac('sha512', env.JWT_SECRET)
    .update(`refresh-token:${sessionId}:${refreshToken}`)
    .digest('base64url');
}

export function hashRefreshToken(refreshToken: string): string {
  return createHash('sha256').update(refreshToken).digest('hex');
}
