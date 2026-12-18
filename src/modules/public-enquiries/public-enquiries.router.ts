import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { dbConfig } from '../../config/db';
import { validate } from '../../middlewares/validation';
import { unixSeconds } from '../../utils/unix-time';
import { SuperAdminNotificationService } from '../superadmin/notifications/superadmin-notifications.service';

const publicEnquiriesRouter = Router();

const RATE_WINDOW_MS = 60_000;
const MAX_ENQUIRIES_PER_WINDOW = 10;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function enquiryRateLimiter(req: Request, res: Response, next: NextFunction): void {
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

  if (existing.count >= MAX_ENQUIRIES_PER_WINDOW) {
    res.status(429).json({
      success: false,
      errors: {
        type: 'PublicEnquiry.RateLimited',
        message: 'Too many requests. Please wait a minute and try again.',
      },
    });
    return;
  }

  existing.count += 1;
  next();
}

const createEnquirySchema = z
  .object({
    enquiryType: z.enum(['demo', 'contact']).default('demo'),
    fullName: z.string().trim().min(1, 'Name is required').max(200),
    organizationName: z.string().trim().max(255).optional(),
    email: z.string().trim().email('Valid email address is required').max(255),
    phone: z.string().trim().max(30).optional(),
    industry: z.string().trim().max(100).optional(),
    teamSize: z.string().trim().max(50).optional(),
    subject: z.string().trim().max(255).optional(),
    message: z.string().trim().max(2000).optional(),
  })
  .strict();

publicEnquiriesRouter.post(
  '/enquiries',
  enquiryRateLimiter,
  validate({ body: createEnquirySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createEnquirySchema>;
      const now = unixSeconds();

      const rows = (await dbConfig.query(
        `
        INSERT INTO public_enquiries (
          enquiry_type, full_name, organization_name, email, phone,
          industry, team_size, subject, message, created_date
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        RETURNING enquiry_id, created_date
        `,
        [
          body.enquiryType,
          body.fullName,
          body.organizationName || null,
          body.email.toLowerCase(),
          body.phone || null,
          body.industry || null,
          body.teamSize || null,
          body.subject || null,
          body.message || null,
          now,
        ],
      )) as Array<{ enquiry_id: string; created_date: string | number }>;

      const isDemo = body.enquiryType === 'demo';
      await SuperAdminNotificationService.create({
        eventType: isDemo ? 'demo_enquiry_created' : 'contact_enquiry_created',
        title: isDemo ? 'New Free Demo Request' : 'New Contact Us Enquiry',
        message: `${body.fullName}${body.organizationName ? ` (${body.organizationName})` : ''} submitted a ${isDemo ? 'demo request' : 'contact enquiry'}.`,
        organizationName: body.organizationName || null,
        actorName: body.fullName,
        referenceId: String(rows[0]?.enquiry_id || ''),
        referenceRoute: '/superadmin/support',
      });

      res.status(201).json({
        success: true,
        data: {
          enquiryId: rows[0]?.enquiry_id,
          createdAt: Number(rows[0]?.created_date ?? now),
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

export default publicEnquiriesRouter;
