import { Router } from 'express';
import { Container } from 'typedi';
import { requireSuperAdmin } from '../superadmin.middleware';
import { SuperAdminActivityLogsService } from './activity-logs.service';
import { OrganizationActivityService } from './org-activity.service';

const activityLogsRouter = Router();
const service = Container.get(SuperAdminActivityLogsService);
const orgActivityService = Container.get(OrganizationActivityService);

activityLogsRouter.get('/login-events', requireSuperAdmin, async (req, res, next) => {
  try {
    const data = await service.listLoginActivity({
      eventType: req.query.eventType ? String(req.query.eventType) : undefined,
      organizationId: req.query.organizationId ? String(req.query.organizationId) : undefined,
      result: req.query.result ? String(req.query.result) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      fromTs: req.query.fromTs ? Number(req.query.fromTs) : undefined,
      toTs: req.query.toTs ? Number(req.query.toTs) : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 25,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

activityLogsRouter.get('/audit-logs', requireSuperAdmin, async (req, res, next) => {
  try {
    const data = await service.listAuditLogs({
      action: req.query.action ? String(req.query.action) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 25,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

activityLogsRouter.get('/organization', requireSuperAdmin, async (req, res, next) => {
  try {
    const data = await orgActivityService.list({
      organizationId: req.query.organizationId ? String(req.query.organizationId) : undefined,
      userId: req.query.userId ? String(req.query.userId) : undefined,
      activityType: req.query.activityType ? String(req.query.activityType) : undefined,
      fromTs: req.query.fromTs ? Number(req.query.fromTs) : undefined,
      toTs: req.query.toTs ? Number(req.query.toTs) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 25,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

export default activityLogsRouter;
