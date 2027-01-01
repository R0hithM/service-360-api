import type { NextFunction, Request, Response } from 'express';
import { ApiError } from '../../models/api-error';

const WINDOW_MS = 60 * 60 * 1000;
export const MAX_OTP_REQUESTS_PER_IP = 10;

/**
 * Stops one client from emailing many different addresses. In memory and per
 * process, like the other public limiters; the per-email limit is in the database.
 */
export function createOtpIpLimiter() {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, _res: Response, next: NextFunction): void => {
    const now = Date.now();
    if (buckets.size > 1000) {
      for (const [key, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(key);
      }
    }
    const forwarded = req.headers['x-forwarded-for'];
    const ip =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : '') || req.ip || 'unknown';

    const bucket = buckets.get(ip);
    if (!bucket || bucket.resetAt <= now) {
      buckets.set(ip, { count: 1, resetAt: now + WINDOW_MS });
      next();
      return;
    }
    if (bucket.count >= MAX_OTP_REQUESTS_PER_IP) {
      next(
        new ApiError(
          'Otp.rateLimited',
          'Too many codes requested from this network. Please try again later.',
          429,
          { retryAfterSeconds: Math.ceil((bucket.resetAt - now) / 1000) },
        ),
      );
      return;
    }
    bucket.count += 1;
    next();
  };
}
