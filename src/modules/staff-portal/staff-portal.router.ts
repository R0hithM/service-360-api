import { Response, Router } from 'express';
import multer from 'multer';
import { Container } from 'typedi';
import { z } from 'zod';
import { env } from '../../config/env';
import {
  requireFieldAgent,
  requireStaffPortalAccess,
  StaffPortalContext,
} from '../../middlewares/staff-portal';
import type { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { customerServiceRequestSchemas } from '../customer-service-requests/customer-service-request.schema';
import { MEDIA_MAX_FILES_PER_REQUEST } from '../media/media.config';
import { staffAttendanceSchemas } from '../staff/staff-attendance.schema';
import { StaffAttendanceService } from '../staff/staff-attendance.service';
import {
  completePortalServiceSchema,
  createAllowanceClaimSchema,
  portalServiceInvoicePdfSchema,
  portalServiceInvoiceShareSchema,
  returnPortalSpareSchema,
  startPortalServiceSchema,
  submitPortalPaymentSchema,
  submitServiceFeedbackSchema,
} from './staff-portal.schema';
import { StaffPortalService } from './staff-portal.service';
import { StaffNotificationService } from './staff-notifications.service';
import { ComplaintService } from '../complaints/complaint.service';

const service = Container.get(StaffPortalService);
const staffPortalRouter = Router();
const changeOwnPasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string().min(6, 'New password must be at least 6 characters').max(128),
  })
  .strict();

staffPortalRouter.use(requireStaffPortalAccess);

function ctx(res: Response): StaffPortalContext {
  return res.locals.staffMember as StaffPortalContext;
}

function wrapError(scope: string, error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// --- Shared Staff Endpoints (Office / Sales Staff & Field Agent) ---

staffPortalRouter.get('/dashboard', async (_req, res, next) => {
  try {
    const data = await service.getDashboard(ctx(res));
    res.json({ success: true, data });
  } catch (err) {
    next(wrapError('StaffPortal.dashboard', err));
  }
});

// --- Notification inbox (server-side; replaces the old per-device localStorage list) ---

const notificationIdParams = z.object({ id: z.string().uuid('Invalid notification id') });

staffPortalRouter.get('/notifications', async (req, res, next) => {
  try {
    const { organizationId, staffMemberId } = ctx(res);
    const limit = Number(req.query.limit || 30);
    const data = await StaffNotificationService.list(organizationId, staffMemberId, limit);
    res.json({ success: true, data });
  } catch (err) {
    next(wrapError('StaffPortal.notifications', err));
  }
});

staffPortalRouter.patch(
  '/notifications/:id/read',
  validate({ params: notificationIdParams }),
  async (req, res, next) => {
    try {
      const { organizationId, staffMemberId } = ctx(res);
      const data = await StaffNotificationService.markRead(
        organizationId,
        staffMemberId,
        String(req.params.id),
      );
      res.json({ success: true, data });
    } catch (err) {
      next(wrapError('StaffPortal.notificationRead', err));
    }
  },
);

staffPortalRouter.post('/notifications/read-all', async (_req, res, next) => {
  try {
    const { organizationId, staffMemberId } = ctx(res);
    const data = await StaffNotificationService.markAllRead(organizationId, staffMemberId);
    res.json({ success: true, data });
  } catch (err) {
    next(wrapError('StaffPortal.notificationsReadAll', err));
  }
});

staffPortalRouter.get('/geofence-status', async (_req, res, next) => {
  try {
    const { organizationId, staffMemberId } = ctx(res);
    const data = await StaffAttendanceService.getStaffGeofenceStatus(organizationId, staffMemberId);
    res.json({ success: true, data });
  } catch (err) {
    next(wrapError('StaffPortal.geofenceStatus', err));
  }
});

staffPortalRouter.get('/attendance', async (req, res, next) => {
  try {
    const { organizationId, staffMemberId } = ctx(res);
    const month = typeof req.query.month === 'string' ? req.query.month : undefined;
    const data = await service.getAttendance(organizationId, staffMemberId, month);
    res.json({ success: true, data });
  } catch (err) {
    next(wrapError('StaffPortal.attendance', err));
  }
});

staffPortalRouter.post(
  '/attendance/shift',
  validate({ body: staffAttendanceSchemas.shiftAction }),
  async (req, res, next) => {
    try {
      const { organizationId, staffMemberId, userId } = ctx(res);
      const data = await service.recordShiftAction(organizationId, staffMemberId, userId, req.body);
      res.json({ success: true, data });
    } catch (err) {
      next(wrapError('StaffPortal.shiftAction', err));
    }
  },
);

staffPortalRouter.post(
  '/attendance/leaves',
  validate({ body: staffAttendanceSchemas.createLeave }),
  async (req, res, next) => {
    try {
      const { organizationId, staffMemberId, userId } = ctx(res);
      const data = await service.applyLeave(organizationId, staffMemberId, userId, req.body);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(wrapError('StaffPortal.applyLeave', err));
    }
  },
);

staffPortalRouter.get('/payroll', async (req, res, next) => {
  try {
    const { organizationId, staffMemberId } = ctx(res);
    const month = typeof req.query.month === 'string' ? req.query.month : undefined;
    const data = await service.getPayroll(organizationId, staffMemberId, month);
    res.json({ success: true, data });
  } catch (err) {
    next(wrapError('StaffPortal.payroll', err));
  }
});

staffPortalRouter.get('/remarks', async (req, res, next) => {
  try {
    const { organizationId, staffMemberId } = ctx(res);
    const periodRaw = String(req.query.period || 'all');
    const period =
      periodRaw === 'day' || periodRaw === 'week' || periodRaw === 'month'
        ? periodRaw
        : 'all';
    const complaintService = Container.get(ComplaintService);
    const result = await complaintService.getStaffRemarks(
      organizationId,
      staffMemberId,
      period,
    );
    res.json({
      success: true,
      data: result.items,
      summary: result.summary,
      remarkRecycleDays: result.remarkRecycleDays ?? 10,
      pagination: result.pagination,
    });
  } catch (err) {
    next(wrapError('StaffPortal.remarks', err));
  }
});

staffPortalRouter.post(
  '/allowances',
  validate({ body: createAllowanceClaimSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, staffMemberId } = ctx(res);
      const data = await service.createAllowanceClaim(organizationId, staffMemberId, req.body);
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(wrapError('StaffPortal.createAllowance', err));
    }
  },
);

staffPortalRouter.get('/targets', async (req, res, next) => {
  try {
    const { organizationId, staffMemberId } = ctx(res);
    const month = typeof req.query.month === 'string' ? req.query.month : undefined;
    const data = await service.getTargets(organizationId, staffMemberId, month);
    res.json({ success: true, data });
  } catch (err) {
    next(wrapError('StaffPortal.targets', err));
  }
});

staffPortalRouter.post(
  '/change-password',
  validate({ body: changeOwnPasswordSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = ctx(res);
      const data = await service.changeOwnPassword(
        organizationId,
        userId,
        req.body.currentPassword,
        req.body.newPassword,
        (res.locals.user as JwtPayload).sessionId,
      );
      res.json({ success: true, data });
    } catch (err) {
      next(wrapError('StaffPortal.changePassword', err));
    }
  },
);

// --- Field Agent Only Endpoints ---

staffPortalRouter.get('/services', requireFieldAgent, async (req, res, next) => {
  try {
    const { organizationId, staffMemberId } = ctx(res);
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const month = typeof req.query.month === 'string' ? req.query.month : undefined;
    const date = typeof req.query.date === 'string' ? req.query.date : undefined;
    const data = await service.listAssignedServices(organizationId, staffMemberId, status, {
      month,
      date,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(wrapError('StaffPortal.services', err));
  }
});

staffPortalRouter.get('/services/:id', requireFieldAgent, async (req, res, next) => {
  try {
    const { organizationId, staffMemberId } = ctx(res);
    const data = await service.getAssignedServiceById(organizationId, staffMemberId, req.params.id);
    res.json({ success: true, data });
  } catch (err) {
    next(wrapError('StaffPortal.serviceDetail', err));
  }
});

const uploadServicePhoto = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: Math.floor(env.MEDIA_MAX_FILE_SIZE_MB * 1024 * 1024),
    files: MEDIA_MAX_FILES_PER_REQUEST,
    fields: 5,
    fieldSize: 1024,
  },
}).array('files', MEDIA_MAX_FILES_PER_REQUEST);

staffPortalRouter.post(
  '/services/:id/feedback',
  requireFieldAgent,
  validate({ body: submitServiceFeedbackSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, staffMemberId, userId } = ctx(res);
      const data = await service.submitServiceFeedback(
        organizationId,
        staffMemberId,
        userId,
        req.params.id,
        req.body,
      );
      res.json({ success: true, data });
    } catch (err) {
      next(wrapError('StaffPortal.serviceFeedback', err));
    }
  },
);

staffPortalRouter.post(
  '/services/:id/media',
  requireFieldAgent,
  (req, res, next) => {
    if (!req.is('multipart/form-data')) {
      next(new ApiError('StaffPortal.serviceMedia', 'Content-Type must be multipart/form-data.'));
      return;
    }
    uploadServicePhoto(req, res, (err: unknown) => {
      if (err) {
        next(new ApiError('StaffPortal.serviceMedia', err instanceof Error ? err.message : String(err)));
        return;
      }
      next();
    });
  },
  async (req, res, next) => {
    try {
      const { organizationId, staffMemberId, userId } = ctx(res);
      const entityType = req.body?.entityType;
      if (entityType !== 'service_request_start' && entityType !== 'service_request_complete') {
        throw new ApiError(
          'StaffPortal.serviceMedia',
          'entityType must be service_request_start or service_request_complete',
          400,
        );
      }
      const data = await service.uploadServiceMedia(
        organizationId,
        staffMemberId,
        userId,
        req.params.id,
        entityType,
        (req.files as Express.Multer.File[]) ?? [],
      );
      res.status(201).json({ success: true, data });
    } catch (err) {
      next(wrapError('StaffPortal.serviceMedia', err));
    }
  },
);

staffPortalRouter.post(
  '/services/:id/start',
  requireFieldAgent,
  validate({ body: startPortalServiceSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, staffMemberId, userId } = ctx(res);
      const data = await service.startAssignedService(
        organizationId,
        staffMemberId,
        userId,
        req.params.id,
        req.body,
      );
      res.json({ success: true, data });
    } catch (err) {
      next(wrapError('StaffPortal.startService', err));
    }
  },
);

staffPortalRouter.post(
  '/services/:id/complete',
  requireFieldAgent,
  validate({ body: completePortalServiceSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, staffMemberId, userId } = ctx(res);
      const data = await service.completeAssignedService(
        organizationId,
        staffMemberId,
        userId,
        req.params.id,
        req.body,
      );
      res.json({ success: true, data });
    } catch (err) {
      next(wrapError('StaffPortal.completeService', err));
    }
  },
);

staffPortalRouter.get('/spares', requireFieldAgent, async (_req, res, next) => {
  try {
    const { organizationId, staffMemberId } = ctx(res);
    const data = await service.getTrunkSpares(organizationId, staffMemberId);
    res.json({ success: true, data });
  } catch (err) {
    next(wrapError('StaffPortal.spares', err));
  }
});

staffPortalRouter.post(
  '/spares/return',
  requireFieldAgent,
  validate({ body: returnPortalSpareSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, staffMemberId, userId } = ctx(res);
      const data = await service.returnTrunkSpare(organizationId, staffMemberId, userId, req.body);
      res.json({ success: true, data });
    } catch (err) {
      next(wrapError('StaffPortal.returnSpare', err));
    }
  },
);

staffPortalRouter.get('/payments', requireFieldAgent, async (_req, res, next) => {
  try {
    const { organizationId, staffMemberId } = ctx(res);
    const data = await service.getPayments(organizationId, staffMemberId);
    res.json({ success: true, data });
  } catch (err) {
    next(wrapError('StaffPortal.payments', err));
  }
});

staffPortalRouter.post(
  '/payments/submit',
  requireFieldAgent,
  validate({ body: submitPortalPaymentSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, staffMemberId, userId } = ctx(res);
      const data = await service.submitPaymentHandover(
        organizationId,
        staffMemberId,
        userId,
        req.body,
      );
      res.json({ success: true, data });
    } catch (err) {
      next(wrapError('StaffPortal.submitPayment', err));
    }
  },
);

staffPortalRouter.get(
  '/services/:id/invoice',
  requireFieldAgent,
  async (req, res, next) => {
    try {
      const { organizationId, staffMemberId } = ctx(res);
      const data = await service.getServiceInvoiceData(
        organizationId,
        staffMemberId,
        req.params.id,
      );
      res.json({ success: true, data });
    } catch (err) {
      next(wrapError('StaffPortal.serviceInvoice', err));
    }
  },
);

staffPortalRouter.post(
  '/services/:id/invoice-pdf',
  requireFieldAgent,
  validate({ body: portalServiceInvoicePdfSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, staffMemberId } = ctx(res);
      const { buffer, cacheHit } = await service.generateServiceInvoicePdf(
        organizationId,
        staffMemberId,
        req.params.id,
        req.body,
      );
      const safeName = (
        req.body.filename || `Service-Invoice-${req.params.id}.pdf`
      ).replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.setHeader('X-PDF-Cache', cacheHit ? 'HIT' : 'MISS');
      res.send(buffer);
    } catch (err) {
      next(wrapError('StaffPortal.serviceInvoicePdf', err));
    }
  },
);

staffPortalRouter.post(
  '/services/:id/invoice-share',
  requireFieldAgent,
  validate({ body: portalServiceInvoiceShareSchema }),
  async (req, res, next) => {
    try {
      const { organizationId, staffMemberId, userId } = ctx(res);
      const created = await service.createServiceInvoiceShareLink(
        organizationId,
        staffMemberId,
        userId,
        req.params.id,
        req.body,
      );
      const proto = (req.get('x-forwarded-proto') || req.protocol).split(',')[0].trim();
      const baseUrl = `${proto}://${req.get('host')}`;
      const publicUrl = `${baseUrl}/api/public/documents/${created.token}`;
      const publicPdfUrl = publicUrl;
      res.status(201).json({
        success: true,
        data: {
          ...created,
          publicUrl,
          publicPdfUrl,
        },
      });
    } catch (err) {
      next(wrapError('StaffPortal.serviceInvoiceShare', err));
    }
  },
);

export default staffPortalRouter;
