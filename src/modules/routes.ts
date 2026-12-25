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
    POST: ['referrals:manage'],
    PUT: ['referrals:manage'],
    PATCH: ['referrals:manage'],
    DELETE: ['referrals:manage'],
    optionsPermissions: ['referrals:view', 'referrals:manage', 'leads:create', 'leads:edit', 'customers:manage', 'sales:create', 'billing:create'],
  }),
  referralsRouter,
);
mainRouter.use(
  '/customers',
  requireMethodPermissions({
    GET: ['customers:view', 'services:view', 'amc:view', 'warranty:view', 'billing:view', 'complaints:view'],
    POST: ['customers:manage', 'leads:convert'],
    PUT: ['customers:manage'],
    PATCH: ['customers:manage'],
    DELETE: ['customers:manage'],
    optionsPermissions: [
      'customers:view', 'customers:manage',
      'leads:view', 'leads:create',
      'quotations:view', 'quotations:create',
      'sales:view', 'sales:create',
      'services:view', 'services:create',
      'amc:view', 'amc:manage',
      'warranty:view',
      'billing:view', 'billing:create',
      'payments:view', 'payments:collect',
      'complaints:view', 'complaints:manage',
    ],
  }),
  customersRouter,
);
mainRouter.use(
  '/customer-products',
  requireMethodPermissions({
    GET: ['customers:view', 'services:view', 'amc:view', 'warranty:view', 'complaints:view'],
    POST: ['customers:manage'],
    PUT: ['customers:manage'],
    PATCH: ['customers:manage'],
    DELETE: ['customers:manage'],
    optionsPermissions: [
      'customers:view',
      'services:view', 'services:create',
      'amc:view', 'amc:manage',
      'warranty:view',
      'complaints:view', 'complaints:manage',
    ],
  }),
  customerProductsRouter,
);
mainRouter.use(
  '/customer-spares',
  requireMethodPermissions({
    GET: ['customers:view', 'services:view', 'warranty:view'],
    POST: ['customers:manage', 'services:close'],
    PUT: ['customers:manage', 'services:close'],
    PATCH: ['customers:manage', 'services:close'],
    DELETE: ['customers:manage'],
  }),
  customerSparesRouter,
);
mainRouter.use(
  '/customer-warranties',
  requireMethodPermissions({
    GET: ['warranty:view', 'customers:view', 'services:view'],
    POST: ['customers:manage'],
    PUT: ['customers:manage'],
    PATCH: ['customers:manage'],
    DELETE: ['customers:manage'],
  }),
  customerWarrantiesRouter,
);
mainRouter.use(
  '/quotations',
  requireMethodPermissions({
    GET: ['quotations:view'],
    POST: ['quotations:create'],
    PUT: ['quotations:create'],
    PATCH: ['quotations:create'],
    DELETE: ['quotations:create'],
  }),
  quotationsRouter,
);
mainRouter.use(
  '/sales-orders',
  requireMethodPermissions({
    GET: ['sales:view'],
    POST: ['sales:create'],
    PUT: ['sales:create'],
    PATCH: ['sales:create'],
    DELETE: ['sales:create'],
  }),
  salesOrdersRouter,
);

// Operations & Contracts
mainRouter.use(
  '/inventory',
  requireMethodPermissions({
    GET: ['inventory:view'],
    POST: ['inventory:adjust'],
    PUT: ['inventory:adjust'],
    PATCH: ['inventory:adjust'],
    DELETE: ['inventory:adjust'],
  }),
  inventoryRouter,
);
mainRouter.use(
  '/customer-service-requests',
  requireMethodPermissions({
    GET: ['services:view', 'services:close'],
    POST: ['services:create'],
    PUT: ['services:assign', 'services:close'],
    PATCH: ['services:assign', 'services:close'],
    DELETE: ['services:assign'],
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
    POST: ['amc:manage'],
    PUT: ['amc:manage'],
    PATCH: ['amc:manage'],
    DELETE: ['amc:manage'],
  }),
  amcContractsRouter,
);
mainRouter.use(
  '/complaints',
  requireMethodPermissions({
    GET: ['complaints:view'],
    POST: ['complaints:manage'],
    PUT: ['complaints:manage'],
    PATCH: ['complaints:manage'],
    DELETE: ['complaints:manage'],
  }),
  complaintRouter,
);

// Billing, Payments, Expenses & Purchasing
mainRouter.use(
  '/invoices',
  requireMethodPermissions({
    GET: ['billing:view', 'payments:view'],
    POST: ['billing:create'],
    PUT: ['billing:create'],
    PATCH: ['billing:create'],
    DELETE: ['billing:create'],
  }),
  invoicesRouter,
);
mainRouter.use(
  '/credit-notes',
  requireMethodPermissions({
    GET: ['billing:view'],
    POST: ['billing:create'],
    PUT: ['billing:create'],
    PATCH: ['billing:create'],
    DELETE: ['billing:create'],
  }),
  creditNotesRouter,
);
mainRouter.use(
  '/documents',
  requireMethodPermissions({
    GET: ['billing:view', 'quotations:view', 'sales:view', 'purchase:view'],
    POST: ['billing:create', 'quotations:create', 'sales:create', 'purchase:manage'],
    PUT: ['billing:create'],
    DELETE: ['billing:create'],
  }),
  documentPdfRouter,
);
mainRouter.use(
  '/documents',
  requireMethodPermissions({
    GET: ['billing:view', 'quotations:view', 'sales:view', 'purchase:view'],
    POST: ['billing:create', 'quotations:create', 'sales:create', 'purchase:manage'],
    PUT: ['billing:create'],
    DELETE: ['billing:create'],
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
    POST: ['expenses:view'],
    PUT: ['expenses:approve', 'expenses:view'],
    PATCH: ['expenses:approve', 'expenses:view'],
    DELETE: ['expenses:approve'],
  }),
  expenseRouter,
);
mainRouter.use(
  '/purchase-orders',
  requireMethodPermissions({
    GET: ['purchase:view'],
    POST: ['purchase:manage'],
    PUT: ['purchase:manage'],
    PATCH: ['purchase:manage'],
    DELETE: ['purchase:manage'],
  }),
  purchaseOrdersRouter,
);
mainRouter.use(
  '/order-requests',
  requireMethodPermissions({
    GET: ['purchase:view'],
    POST: ['purchase:manage'],
    PUT: ['purchase:manage'],
    PATCH: ['purchase:manage'],
    DELETE: ['purchase:manage'],
  }),
  orderRequestsRouter,
);

// Staff, Masters, Reports & Settings
mainRouter.use(
  '/staff',
  requireMethodPermissions({
    GET: ['staff:view'],
    POST: ['staff:manage'],
    PUT: ['staff:manage'],
    PATCH: ['staff:manage'],
    DELETE: ['staff:manage'],
    optionsPermissions: [
      'staff:view', 'staff:manage',
      'users:view', 'users:manage',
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
    GET: ['staff:view', 'services:view', 'inventory:view'],
    POST: ['staff:manage', 'inventory:adjust'],
    PUT: ['staff:manage', 'inventory:adjust'],
    PATCH: ['staff:manage', 'inventory:adjust'],
    DELETE: ['staff:manage'],
  }),
  staffSparesRouter,
);
mainRouter.use(
  '/masters',
  requireMethodPermissions({
    GET: ['masters:view'],
    POST: ['masters:manage'],
    PUT: ['masters:manage'],
    PATCH: ['masters:manage'],
    DELETE: ['masters:manage'],
    optionsPermissions: [
      'masters:view', 'masters:manage',
      'leads:view', 'leads:create',
      'quotations:view', 'quotations:create',
      'sales:view', 'sales:create',
      'inventory:view', 'inventory:adjust',
      'services:view', 'services:create', 'services:close',
      'amc:view', 'warranty:view',
      'billing:view', 'billing:create',
      'purchase:view', 'purchase:manage',
      'expenses:view', 'complaints:view',
    ],
  }),
  mastersRouter,
);
mainRouter.use(
  '/roles',
  requireMethodPermissions({
    GET: ['masters:view'],
    POST: ['masters:manage'],
    PUT: ['masters:manage'],
    PATCH: ['masters:manage'],
    DELETE: ['masters:manage'],
    optionsPermissions: ['masters:view', 'masters:manage', 'staff:view', 'staff:manage', 'users:view', 'users:manage'],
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
    POST: ['reports:view'],
    PUT: ['reports:view'],
    DELETE: ['reports:view'],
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
      'customers:manage',
      'inventory:adjust',
      'services:create',
      'services:close',
      'complaints:manage',
      'expenses:view',
      'billing:create',
      'masters:manage',
      'staff:manage',
    ],
    PUT: [
      'leads:create',
      'leads:edit',
      'customers:manage',
      'inventory:adjust',
      'services:create',
      'services:close',
      'complaints:manage',
      'expenses:view',
      'billing:create',
      'masters:manage',
      'staff:manage',
    ],
    DELETE: ['inventory:adjust', 'masters:manage', 'settings:manage', 'staff:manage'],
  }),
  mediaRouter,
);
mainRouter.use(
  '/uploads',
  requireMethodPermissions({
    GET: ['dashboard:view', 'leads:view', 'customers:view', 'inventory:view', 'services:view', 'masters:view'],
    POST: ['leads:create', 'customers:manage', 'inventory:adjust', 'services:create', 'services:close', 'masters:manage'],
  }),
  uploadsRouter,
);
mainRouter.use(
  '/notifications',
  requireMethodPermissions({
    GET: ['notifications:view', 'staff:view', 'staff:manage'],
    PATCH: ['notifications:view', 'staff:view', 'staff:manage'],
    POST: ['notifications:view', 'staff:view', 'staff:manage'],
  }),
  notificationsRouter,
);
mainRouter.use('/support-tickets', supportTicketsRouter);
mainRouter.use('/global-search', globalSearchRouter);
// Web Push device registration: any authenticated user manages their own devices
mainRouter.use('/push', pushRouter);

export default mainRouter;
