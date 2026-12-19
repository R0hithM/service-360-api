import { Router } from 'express';
import superAdminAuthRouter from './auth/auth.router';
import dashboardRouter from './dashboard/dashboard.router';
import orgsRouter from './organizations/organizations.router';
import usersRouter from './users/users.router';
import sessionsRouter from './sessions/sessions.router';
import activityLogsRouter from './activity-logs/activity-logs.router';
import analyticsRouter from './analytics/analytics.router';
import reportsRouter from './reports/reports.router';
import settingsRouter from './settings/settings.router';
import superAdminSupportRouter from './support/support.router';
import superAdminNotificationsRouter from './notifications/superadmin-notifications.router';
import superAdminPushRouter from './push/superadmin-push.router';

const superAdminRouter = Router();

superAdminRouter.use('/auth', superAdminAuthRouter);
superAdminRouter.use('/dashboard', dashboardRouter);
superAdminRouter.use('/organizations', orgsRouter);
superAdminRouter.use('/users', usersRouter);
superAdminRouter.use('/sessions', sessionsRouter);
superAdminRouter.use('/activity-logs', activityLogsRouter);
superAdminRouter.use('/analytics', analyticsRouter);
superAdminRouter.use('/reports', reportsRouter);
superAdminRouter.use('/settings', settingsRouter);
superAdminRouter.use('/support', superAdminSupportRouter);
superAdminRouter.use('/notifications', superAdminNotificationsRouter);
superAdminRouter.use('/push', superAdminPushRouter);

export default superAdminRouter;
