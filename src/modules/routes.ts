import express from 'express';
import { requireMethodPermissions } from '../middlewares/permission';
import userRouter from './users/users.router';
import mastersRouter from './masters/masters.router';
import leadsRouter from './leads/leads.router';
import followUpsRouter from './follow-ups/follow-ups.router';
import calendarRouter from './calendar/calendar.router';
import referralsRouter from './referrals/referrals.router';
import customersRouter from './customers/customers.router';
import quotationsRouter from './quotations/quotations.router';
import rolesRouter from './roles/roles.router';
import geofencesRouter from './geofences/geofences.router';
import securityRolesRouter from './security-roles/security-roles.router';
import staffRouter from './staff/staff.router';
import staffPortalRouter from './staff-portal/staff-portal.router';
import purchaseOrdersRouter from './purchase-orders/purchase-orders.router';
import salesOrdersRouter from './sales-orders/sales-orders.router';
import inventoryRouter from './inventory/inventory.router';
import expenseRouter from './expenses/expense.router';
import orderRequestsRouter from './order-requests/order-request.router';
import customerProductsRouter from './customer-products/customer-product.router';
import customerSparesRouter from './customer-spares/customer-spares.router';
import customerWarrantiesRouter from './customer-warranties/customer-warranty.router';
import invoicesRouter from './invoices/invoices.router';
import duePaymentsRouter from './due-payments/due-payments.router';
import exchangeTransactionsRouter from './exchange-transactions/exchange-transactions.router';
import amcContractsRouter from './amc-contracts/amc-contract.router';
import customerServiceRequestsRouter from './customer-service-requests/customer-service-request.router';
import complaintRouter from './complaints/complaint.router';
import uploadsRouter from './uploads/uploads.router';
import staffSparesRouter from './staff-spares/staff-spares.router';
import paymentsRouter from './payments/payments.router';
import creditNotesRouter from './credit-notes/credit-notes.router';
import mediaRouter from './media/media.router';
import invoiceSettingsRouter from './invoice-settings/invoice-settings.router';
import documentPdfRouter from './document-pdf/document-pdf.router';
import documentShareRouter from './document-share/document-share.router';
import reportsRouter from './reports/reports.router';
import gstFilingRouter from './gst-filing/gst-filing.router';
import summaryRouter from './summary/summary.router';
import dashboardRouter from './dashboard/dashboard.router';
import notificationsRouter from './notifications/notifications.router';
import supportTicketsRouter from './support-tickets/support-tickets.router';
import globalSearchRouter from './global-search/global-search.router';
import pushRouter from './push/push.router';
import auditRouter from './audit/audit.router';
import migrationRouter from './imports/migration.router';
import { auditTrailMiddleware } from './audit/audit.middleware';

const mainRouter = express.Router();
mainRouter.use(auditTrailMiddleware);

// Admin & Security (granular per-route requirePermission inside each router)
mainRouter.use('/users', userRouter);
mainRouter.use('/security-roles', securityRolesRouter);
mainRouter.use('/staff-portal', staffPortalRouter);
mainRouter.use(
  '/audit-logs',
  requireMethodPermissions({
    GET: ['audit:view'],
  }),
  auditRouter,
);
mainRouter.use('/migration', migrationRouter);

// Overview
mainRouter.use('/dashboard', requireMethodPermissions({ GET: ['dashboard:view'] }), dashboardRouter);
mainRouter.use('/summary', requireMethodPermissions({ GET: ['summary:view'] }), summaryRouter);

// Sales & CRM
mainRouter.use(
  '/leads',
  requireMethodPermissions({
    GET: ['leads:view'],
    POST: ['leads:create'],
    PUT: ['leads:edit'],
    PATCH: ['leads:edit'],
    DELETE: ['leads:edit'],
    optionsPermissions: ['leads:view', 'leads:create', 'leads:edit', 'quotations:create', 'services:create'],
  }),
  leadsRouter,
);
mainRouter.use(
  '/follow-ups',
  requireMethodPermissions({
    GET: ['leads:view', 'leads:edit'],
    POST: ['leads:edit'],
    PUT: ['leads:edit'],
    PATCH: ['leads:edit'],
    DELETE: ['leads:edit'],
  }),
  followUpsRouter,
);
mainRouter.use(
  '/referrals',
  requireMethodPermissions({
    GET: ['referrals:view'],
    POST: ['referrals:create'],
    PUT: ['referrals:edit'],
    PATCH: ['referrals:edit'],
    DELETE: ['referrals:edit'],
    optionsPermissions: ['referrals:view', 'referrals:create', 'referrals:edit', 'leads:create', 'leads:edit', 'customers:create', 'customers:edit', 'sales:create', 'billing:create'],
  }),
  referralsRouter,
);
mainRouter.use(
  '/customers',
  requireMethodPermissions({
    GET: ['customers:view', 'services:view', 'amc:view', 'warranty:view', 'billing:view', 'complaints:view'],
    POST: ['customers:create', 'leads:convert'],
    PUT: ['customers:edit'],
    PATCH: ['customers:edit'],
    DELETE: ['customers:edit'],
    optionsPermissions: [
      'customers:view', 'customers:create', 'customers:edit',
      'leads:view', 'leads:create',
      'quotations:view', 'quotations:create',
      'sales:view', 'sales:create',
      'services:view', 'services:create',
      'amc:view', 'amc:create', 'amc:edit',
      'warranty:view',
      'billing:view', 'billing:create',
      'payments:view', 'payments:collect',
      'complaints:view', 'complaints:create', 'complaints:edit',
    ],
  }),
  customersRouter,
);
mainRouter.use(
  '/customer-products',
  requireMethodPermissions({
    GET: ['customers:view', 'services:view', 'amc:view', 'warranty:view', 'complaints:view'],
    POST: ['customers:create', 'customers:edit'],
    PUT: ['customers:edit'],
    PATCH: ['customers:edit'],
    DELETE: ['customers:edit'],
    optionsPermissions: [
      'customers:view',
      'services:view', 'services:create',
      'amc:view', 'amc:create', 'amc:edit',
      'warranty:view',
      'complaints:view', 'complaints:create', 'complaints:edit',
    ],
  }),
  customerProductsRouter,
);
mainRouter.use(
  '/customer-spares',
  requireMethodPermissions({
    GET: ['customers:view', 'services:view', 'warranty:view'],
    POST: ['customers:create', 'customers:edit', 'services:close'],
    PUT: ['customers:edit', 'services:close'],
    PATCH: ['customers:edit', 'services:close'],
    DELETE: ['customers:edit'],
  }),
  customerSparesRouter,
);
mainRouter.use(
  '/customer-warranties',
  requireMethodPermissions({
    GET: ['warranty:view', 'customers:view', 'services:view'],
    POST: ['customers:create', 'customers:edit'],
    PUT: ['customers:edit'],
    PATCH: ['customers:edit'],
    DELETE: ['customers:edit'],
  }),
  customerWarrantiesRouter,
);
mainRouter.use(
  '/quotations',
  requireMethodPermissions({
    GET: ['quotations:view'],
    POST: ['quotations:create'],
    PUT: ['quotations:edit'],
    PATCH: ['quotations:edit'],
    DELETE: ['quotations:edit'],
  }),
  quotationsRouter,
);
mainRouter.use(
  '/sales-orders',
  requireMethodPermissions({
    GET: ['sales:view'],
    POST: ['sales:create'],
    PUT: ['sales:edit'],
    PATCH: ['sales:edit'],
    DELETE: ['sales:edit'],
  }),
  salesOrdersRouter,
);

// Operations & Contracts
mainRouter.use(
  '/inventory',
  requireMethodPermissions({
    GET: ['inventory:view'],
    POST: ['inventory:create', 'inventory:edit'],
    PUT: ['inventory:edit'],
    PATCH: ['inventory:edit'],
    DELETE: ['inventory:edit'],
  }),
  inventoryRouter,
);
mainRouter.use(
  '/customer-service-requests',
  requireMethodPermissions({
    GET: ['services:view', 'services:close', 'services:approve'],
    POST: ['services:create', 'services:approve', 'services:assign', 'services:edit'],
    PUT: ['services:edit', 'services:assign', 'services:close', 'services:approve'],
    PATCH: ['services:edit', 'services:assign', 'services:close', 'services:approve'],
    DELETE: ['services:edit', 'services:assign'],
  }),
  customerServiceRequestsRouter,
);
mainRouter.use(
  '/calendar',
  requireMethodPermissions({
    GET: ['services:assign', 'services:view'],
    POST: ['services:assign'],
    PUT: ['services:assign'],
    PATCH: ['services:assign'],
    DELETE: ['services:assign'],
  }),
  calendarRouter,
);
mainRouter.use(
  '/amc-contracts',
  requireMethodPermissions({
    GET: ['amc:view'],
    POST: ['amc:create'],
    PUT: ['amc:edit'],
    PATCH: ['amc:edit'],
    DELETE: ['amc:edit'],
  }),
  amcContractsRouter,
);
mainRouter.use(
  '/complaints',
  requireMethodPermissions({
    GET: ['complaints:view', 'remarks:view'],
    POST: ['complaints:create', 'remarks:edit'],
    PUT: ['complaints:edit', 'remarks:edit'],
    PATCH: ['complaints:edit', 'remarks:edit'],
    DELETE: ['complaints:edit'],
  }),
  complaintRouter,
);

// Billing, Payments, Expenses & Purchasing
mainRouter.use(
  '/invoices',
  requireMethodPermissions({
    GET: ['billing:view', 'payments:view'],
    POST: ['billing:create'],
    PUT: ['billing:edit'],
    PATCH: ['billing:edit'],
    DELETE: ['billing:edit'],
  }),
  invoicesRouter,
);
mainRouter.use(
  '/credit-notes',
  requireMethodPermissions({
    GET: ['billing:view'],
    POST: ['billing:create'],
    PUT: ['billing:edit'],
    PATCH: ['billing:edit'],
    DELETE: ['billing:edit'],
  }),
  creditNotesRouter,
);
mainRouter.use(
  '/documents',
  requireMethodPermissions({
    GET: ['billing:view', 'quotations:view', 'sales:view', 'purchase:view'],
    POST: ['billing:create', 'quotations:create', 'sales:create', 'purchase:create'],
    PUT: ['billing:create', 'billing:edit'],
    DELETE: ['billing:edit'],
  }),
  documentPdfRouter,
);
mainRouter.use(
  '/documents',
  requireMethodPermissions({
    GET: ['billing:view', 'quotations:view', 'sales:view', 'purchase:view'],
    POST: ['billing:create', 'quotations:create', 'sales:create', 'purchase:create'],
    PUT: ['billing:create', 'billing:edit'],
    DELETE: ['billing:edit'],
  }),
  documentShareRouter,
);
mainRouter.use(
  '/payments',
  requireMethodPermissions({
    GET: ['payments:view'],
    POST: ['payments:collect', 'payments:refund'],
    PUT: ['payments:collect'],
    PATCH: ['payments:collect'],
    DELETE: ['payments:refund'],
  }),
  paymentsRouter,
);
mainRouter.use(
  '/due-payments',
  requireMethodPermissions({
    GET: ['payments:view'],
    POST: ['payments:collect'],
    PUT: ['payments:collect'],
    PATCH: ['payments:collect'],
    DELETE: ['payments:refund'],
  }),
  duePaymentsRouter,
);
mainRouter.use(
  '/exchange-transactions',
  requireMethodPermissions({
    GET: ['payments:view', 'billing:view'],
    POST: ['payments:collect', 'billing:create'],
    PUT: ['payments:collect'],
    PATCH: ['payments:collect'],
    DELETE: ['payments:refund'],
  }),
  exchangeTransactionsRouter,
);
mainRouter.use(
  '/expenses',
  requireMethodPermissions({
    GET: ['expenses:view'],
    POST: ['expenses:create'],
    PUT: ['expenses:edit'],
    PATCH: ['expenses:edit'],
    DELETE: ['expenses:approve'],
  }),
  expenseRouter,
);
mainRouter.use(
  '/purchase-orders',
  requireMethodPermissions({
    GET: ['purchase:view'],
    POST: ['purchase:create'],
    PUT: ['purchase:edit'],
    PATCH: ['purchase:edit'],
    DELETE: ['purchase:edit'],
  }),
  purchaseOrdersRouter,
);
mainRouter.use(
  '/order-requests',
  requireMethodPermissions({
    GET: ['purchase:view'],
    POST: ['purchase:create'],
    PUT: ['purchase:edit'],
    PATCH: ['purchase:edit'],
    DELETE: ['purchase:edit'],
  }),
  orderRequestsRouter,
);

// Staff, Masters, Reports & Settings
mainRouter.use(
  '/staff',
  requireMethodPermissions({
    GET: ['staff:view', 'staff:create', 'staff:edit', 'staff:change_password', 'staff_spares:manage'],
    POST: ['staff:create', 'staff:edit', 'staff:change_password'],
    PUT: ['staff:edit'],
    PATCH: ['staff:edit'],
    DELETE: ['staff:edit'],
    optionsPermissions: [
      'staff:view', 'staff:create', 'staff:edit', 'staff_spares:manage',
      'users:view', 'users:create', 'users:edit',
      'leads:create', 'leads:edit',
      'services:assign',
      'expenses:view',
    ],
  }),
  staffRouter,
);
mainRouter.use(
  '/staff-spares',
  requireMethodPermissions({
    GET: ['staff_spares:manage', 'staff:view', 'services:view', 'inventory:view'],
    POST: ['staff_spares:manage', 'staff:create', 'staff:edit', 'inventory:edit'],
    PUT: ['staff_spares:manage', 'staff:edit', 'inventory:edit'],
    PATCH: ['staff_spares:manage', 'staff:edit', 'inventory:edit'],
    DELETE: ['staff_spares:manage', 'staff:edit'],
  }),
  staffSparesRouter,
);
mainRouter.use(
  '/masters',
  requireMethodPermissions({
    GET: ['masters:view', 'inventory:view', 'purchase:view'],
    POST: ['masters:create', 'inventory:create', 'purchase:create'],
    PUT: ['masters:edit', 'inventory:edit', 'purchase:edit'],
    PATCH: ['masters:edit', 'inventory:edit', 'purchase:edit'],
    DELETE: ['masters:edit', 'inventory:edit', 'purchase:edit'],
    optionsPermissions: [
      'masters:view', 'masters:create', 'masters:edit',
      'leads:view', 'leads:create',
      'quotations:view', 'quotations:create',
      'sales:view', 'sales:create',
      'inventory:view', 'inventory:create', 'inventory:edit', 'staff_spares:manage',
      'services:view', 'services:create', 'services:close',
      'amc:view', 'warranty:view',
      'billing:view', 'billing:create',
      'purchase:view', 'purchase:create', 'purchase:edit',
      'expenses:view', 'expenses:create', 'expenses:edit', 'complaints:view',
    ],
  }),
  mastersRouter,
);
mainRouter.use(
  '/geofences',
  requireMethodPermissions({
    GET: ['masters:view', 'staff:view', 'staff:create', 'staff:edit'],
    POST: ['masters:create', 'masters:edit', 'staff:create', 'staff:edit'],
    PUT: ['masters:edit', 'staff:edit'],
    PATCH: ['masters:edit', 'staff:edit'],
    DELETE: ['masters:edit', 'staff:edit'],
    optionsPermissions: ['masters:view', 'staff:view', 'staff:create', 'staff:edit'],
  }),
  geofencesRouter,
);
mainRouter.use(
  '/roles',
  requireMethodPermissions({
    GET: ['masters:view'],
    POST: ['masters:create'],
    PUT: ['masters:edit'],
    PATCH: ['masters:edit'],
    DELETE: ['masters:edit'],
    optionsPermissions: ['masters:view', 'masters:create', 'masters:edit', 'staff:view', 'staff:create', 'staff:edit', 'users:view', 'users:create', 'users:edit'],
  }),
  rolesRouter,
);
mainRouter.use(
  '/reports',
  requireMethodPermissions({
    GET: ['reports:view'],
    POST: ['reports:view'],
  }),
  reportsRouter,
);
mainRouter.use(
  '/gst-filing',
  requireMethodPermissions({
    GET: ['reports:view'],
    POST: ['billing:create', 'billing:edit'],
    PUT: ['billing:edit'],
    DELETE: ['billing:edit'],
  }),
  gstFilingRouter,
);
mainRouter.use(
  '/settings',
  requireMethodPermissions({
    GET: ['settings:manage', 'billing:view'],
    POST: ['settings:manage'],
    PUT: ['settings:manage'],
    PATCH: ['settings:manage'],
    DELETE: ['settings:manage'],
  }),
  invoiceSettingsRouter,
);
mainRouter.use(
  '/media',
  requireMethodPermissions({
    GET: [
      'dashboard:view',
      'leads:view',
      'customers:view',
      'inventory:view',
      'services:view',
      'complaints:view',
      'expenses:view',
      'billing:view',
      'masters:view',
      'staff:view',
    ],
    POST: [
      'leads:create',
      'leads:edit',
      'customers:create',
      'customers:edit',
      'inventory:create',
      'inventory:edit',
      'services:create',
      'services:close',
      'complaints:create',
      'complaints:edit',
      'expenses:create',
      'expenses:edit',
      'billing:create',
      'billing:edit',
      'masters:create',
      'masters:edit',
      'staff:create',
      'staff:edit',
    ],
    PUT: [
      'leads:create',
      'leads:edit',
      'customers:edit',
      'inventory:edit',
      'services:create',
      'services:close',
      'complaints:edit',
      'expenses:edit',
      'billing:edit',
      'masters:edit',
      'staff:edit',
    ],
    DELETE: ['inventory:edit', 'masters:edit', 'settings:manage', 'staff:edit'],
  }),
  mediaRouter,
);
mainRouter.use(
  '/uploads',
  requireMethodPermissions({
    GET: ['dashboard:view', 'leads:view', 'customers:view', 'inventory:view', 'services:view', 'masters:view'],
    POST: ['leads:create', 'customers:create', 'customers:edit', 'inventory:create', 'inventory:edit', 'services:create', 'services:close', 'masters:create', 'masters:edit'],
  }),
  uploadsRouter,
);
mainRouter.use(
  '/notifications',
  requireMethodPermissions({
    GET: ['notifications:view', 'staff:view', 'staff:edit'],
    PATCH: ['notifications:view', 'staff:view', 'staff:edit'],
    POST: ['notifications:view', 'staff:view', 'staff:edit'],
  }),
  notificationsRouter,
);
mainRouter.use('/support-tickets', supportTicketsRouter);
mainRouter.use('/global-search', globalSearchRouter);
// Web Push device registration: any authenticated user manages their own devices
mainRouter.use('/push', pushRouter);

export default mainRouter;
