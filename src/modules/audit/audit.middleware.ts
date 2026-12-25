import { NextFunction, Request, Response } from 'express';
import { Container } from 'typedi';
import { AuditService } from './audit.service';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function inferModule(path: string): { module: string; entityType: string } {
  const seg = path.replace(/^\/api\/?/, '').split('?')[0].split('/')[0] || 'system';
  const map: Record<string, { module: string; entityType: string }> = {
    auth: { module: 'Auth', entityType: 'auth' },
    invoices: { module: 'Billing', entityType: 'invoice' },
    'sales-orders': { module: 'Billing', entityType: 'sales_order' },
    'purchase-orders': { module: 'Purchases', entityType: 'purchase_order' },
    'credit-notes': { module: 'Credit Notes', entityType: 'credit_note' },
    'customer-service-requests': { module: 'Services', entityType: 'service_invoice' },
    payments: { module: 'Payments', entityType: 'payment' },
    'due-payments': { module: 'Payments', entityType: 'due_payment' },
    expenses: { module: 'Expenses', entityType: 'expense' },
    'order-requests': { module: 'Request Orders', entityType: 'order_request' },
    leads: { module: 'Leads', entityType: 'lead' },
    quotations: { module: 'Quotations', entityType: 'quotation' },
    customers: { module: 'Customers', entityType: 'customer' },
    'customer-products': { module: 'Customers', entityType: 'customer_product' },
    'customer-warranties': { module: 'Warranty', entityType: 'warranty' },
    'amc-contracts': { module: 'AMC', entityType: 'amc_contract' },
    complaints: { module: 'Complaints', entityType: 'complaint' },
    'follow-ups': { module: 'Follow-ups', entityType: 'follow_up' },
    referrals: { module: 'Referrals', entityType: 'referral' },
    staff: { module: 'Staff', entityType: 'staff' },
    'staff-portal': { module: 'Attendance', entityType: 'attendance' },
    users: { module: 'Users', entityType: 'user' },
    'security-roles': { module: 'Roles', entityType: 'security_role' },
    masters: { module: 'Masters', entityType: 'master' },
    inventory: { module: 'Inventory', entityType: 'inventory' },
  };
  return map[seg] ?? { module: seg, entityType: seg };
}

function inferAction(method: string, path: string): string {
  const lower = path.toLowerCase();
  if (lower.includes('/login')) return 'Logged In';
  if (lower.includes('/logout')) return 'Logged Out';
  if (lower.includes('/approve')) return 'Approved';
  if (lower.includes('/closure') || lower.includes('/close')) return 'Closed';
  if (lower.includes('/punch-in') || lower.includes('/clock-in')) return 'Punched In';
  if (lower.includes('/punch-out') || lower.includes('/clock-out')) return 'Punched Out';
  if (lower.includes('/collect')) return 'Collected';
  if (lower.includes('/convert')) return 'Converted';
  if (lower.includes('/refund')) return 'Refunded';
  if (method === 'POST') return 'Created';
  if (method === 'DELETE') return 'Deleted';
  return 'Updated';
}

export function auditTrailMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (!MUTATING_METHODS.has(req.method)) return next();

  const fullPath = `${req.baseUrl || ''}${req.path || ''}` || req.originalUrl || '';
  if (
    fullPath.includes('/heartbeat') ||
    fullPath.includes('/audit-logs') ||
    fullPath.includes('/push/') ||
    fullPath.includes('/media/attach')
  ) {
    return next();
  }

  let responseBody: Record<string, unknown> | null = null;
  const origJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (body && typeof body === 'object') {
      responseBody = body as Record<string, unknown>;
    }
    return origJson(body);
  }) as Response['json'];

  res.on('finish', () => {
    const user = res.locals.user as
      | {
          organizationId?: string;
          userId?: string;
          fullName?: string;
          name?: string;
          email?: string;
          roleName?: string;
          role?: string;
          staffMemberId?: string;
        }
      | undefined;

    const orgId = user?.organizationId || (responseBody?.data as Record<string, unknown> | undefined)?.organizationId;
    if (!orgId || typeof orgId !== 'string') return;

    const { module, entityType } = inferModule(fullPath);
    const action = inferAction(req.method, fullPath);
    const isSuccess = res.statusCode < 400;
    const dataObj = (responseBody?.data as Record<string, unknown> | undefined) ?? responseBody ?? {};

    const entityId =
      (typeof dataObj.code === 'string' && dataObj.code) ||
      (typeof dataObj.invoiceNumber === 'string' && dataObj.invoiceNumber) ||
      (typeof dataObj.manualBillNumber === 'string' && dataObj.manualBillNumber) ||
      (typeof dataObj.receiptNumber === 'string' && dataObj.receiptNumber) ||
      (typeof dataObj.requestNumber === 'string' && dataObj.requestNumber) ||
      (typeof dataObj.id === 'string' && dataObj.id) ||
      (fullPath.split('/').filter(Boolean).pop() ?? null);

    const safeAction = !isSuccess && action === 'Logged In' ? 'Failed Login' : action;
    const severity = !isSuccess
      ? 'destructive'
      : safeAction === 'Deleted'
        ? 'warning'
        : safeAction === 'Created' || safeAction === 'Approved' || safeAction === 'Collected'
          ? 'success'
          : 'info';

    const actorName = user?.fullName || user?.name || user?.email || 'System';
    const actorRole = user?.roleName || user?.role || null;

    const service = Container.get(AuditService);
    void service.recordAuditLog({
      organizationId: orgId,
      actorUserId: user?.userId ?? null,
      actorName,
      actorRole,
      staffId: user?.staffMemberId ?? null,
      module,
      action: safeAction,
      entityType,
      entityId: entityId ? String(entityId) : null,
      entityLabel: entityId ? String(entityId) : null,
      description: `${safeAction} ${module}${entityId ? ` (${entityId})` : ''}`,
      severity,
      status: isSuccess ? 'Success' : 'Failed',
      oldValue: null,
      newValue:
        req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0 && !fullPath.includes('/auth/')
          ? (req.body as Record<string, unknown>)
          : null,
      ipAddress: (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || null,
      userAgent: (req.headers['user-agent'] as string)?.slice(0, 255) || null,
    });
  });

  next();
}
