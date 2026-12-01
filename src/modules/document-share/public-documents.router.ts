import { NextFunction, Request, Response, Router } from 'express';
import { Container } from 'typedi';
import { ApiError } from '../../models/api-error';
import { DocumentShareService } from './document-share.service';

const service = Container.get(DocumentShareService);
const publicDocumentsRouter = Router();

const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 60;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function publicRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  if (rateBuckets.size > 1000) {
    for (const [key, bucket] of rateBuckets.entries()) {
      if (bucket.resetAt <= now) rateBuckets.delete(key);
    }
  }
  const clientIp =
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
      : '') ||
    req.ip ||
    'unknown';

  const existing = rateBuckets.get(clientIp);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(clientIp, { count: 1, resetAt: now + RATE_WINDOW_MS });
    next();
    return;
  }

  if (existing.count >= MAX_REQUESTS_PER_WINDOW) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    res.setHeader('Cache-Control', 'no-store');
    res.status(429).json({
      success: false,
      errors: {
        type: 'PublicDocument.rateLimited',
        message: 'Too many document requests. Please try again shortly.',
      },
    });
    return;
  }

  existing.count += 1;
  next();
}

publicDocumentsRouter.get(
  '/documents/:token',
  publicRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      const { buffer, cacheHit, filename } = await service.resolvePublicPdf(req.params.token);
      const isDownload = req.query.download === '1' || req.query.download === 'true';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${isDownload ? 'attachment' : 'inline'}; filename="${filename}"`,
      );
      res.setHeader('X-PDF-Cache', cacheHit ? 'HIT' : 'MISS');
      res.send(buffer);
    } catch (error) {
      next(error instanceof ApiError ? error : new ApiError('PublicDocument.get', String(error)));
    }
  },
);

export default publicDocumentsRouter;
