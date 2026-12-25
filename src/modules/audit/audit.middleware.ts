import { NextFunction, Request, Response } from 'express';
import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
import { AuditService } from './audit.service';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TABLE_LOOKUP: Record<string, { table: string; pk: string }> = {
  expenses: { table: 'expenses', pk: 'expense_id' },
  invoices: { table: 'invoices', pk: 'invoice_id' },
  'sales-orders': { table: 'sales_orders', pk: 'sales_order_id' },
  'purchase-orders': { table: 'purchase_orders', pk: 'purchase_order_id' },
  'credit-notes': { table: 'credit_notes', pk: 'credit_note_id' },
  'customer-service-requests': { table: 'customer_service_requests', pk: 'service_request_id' },
  leads: { table: 'leads', pk: 'lead_id' },
  quotations: { table: 'quotations', pk: 'quotation_id' },
  customers: { table: 'customers', pk: 'customer_id' },
  users: { table: 'users', pk: 'user_id' },
  staff: { table: 'staff', pk: 'staff_id' },
  'follow-ups': { table: 'follow_ups', pk: 'follow_up_id' },
  referrals: { table: 'referrals', pk: 'referral_id' },
  complaints: { table: 'complaints', pk: 'complaint_id' },
};

function toCamel(key: string): string {
  return key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}

async function fetchPreviousSnapshot(
  fullPath: string,
  organizationId: string,
): Promise<Record<string, unknown> | null> {
  const parts = fullPath.replace(/^\/api\/?/, '').split('?')[0].split('/').filter(Boolean);
  const seg = parts[0];
  const cfg = seg ? TABLE_LOOKUP[seg] : undefined;
  if (!cfg) return null;

  const targetId = parts.find((p) => UUID_RE.test(p));
  if (!targetId) return null;

  try {
    const rows = (await dbConfig.query(
      `SELECT * FROM ${cfg.table} WHERE organization_id = $1 AND ${cfg.pk} = $2 LIMIT 1`,
      [organizationId, targetId],
    )) as Array<Record<string, unknown>>;
    const row = rows[0];
    if (!row) return null;
    const camel: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      if (k === 'password' || k === 'password_hash' || k === 'organization_id') continue;
      camel[toCamel(k)] = v;
    }
    return camel;
  } catch {
    return null;
  }
}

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

  const fullPath = req.originalUrl || `${req.baseUrl || ''}${req.path || ''}` || '';
  if (
    fullPath.includes('/heartbeat') ||
    fullPath.includes('/audit-logs') ||
    fullPath.includes('/push/') ||
    fullPath.includes('/media/attach')
  ) {
    return next();
  }

  const orgIdPre = (res.locals.user as { organizationId?: string } | undefined)?.organizationId;
  const oldValuePromise: Promise<Record<string, unknown> | null> =
    orgIdPre && (req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE')
      ? fetchPreviousSnapshot(fullPath, orgIdPre)
      : Promise.resolve(null);

  let responseBody: Record<string, unknown> | null = null;
  const origJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (body && typeof body === 'object') {
      responseBody = body as Record<string, unknown>;
    }
    return origJson(body);
  }) as Response['json'];

  res.on('finish', () => {
    void (async () => {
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

      const previousSnapshot = await oldValuePromise;
      const newPayload =
        req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0 && !fullPath.includes('/auth/')
          ? (req.body as Record<string, unknown>)
          : null;

      let filteredOld: Record<string, unknown> | null = null;
      if (previousSnapshot && newPayload) {
        filteredOld = {};
        for (const key of Object.keys(newPayload)) {
          if (key in previousSnapshot) {
            filteredOld[key] = previousSnapshot[key];
          }
        }
        if (Object.keys(filteredOld).length === 0) filteredOld = null;
      } else if (previousSnapshot && req.method === 'DELETE') {
        filteredOld = previousSnapshot;
      }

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
      await service.recordAuditLog({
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
        oldValue: filteredOld,
        newValue: newPayload,
        ipAddress: (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || null,
        userAgent: (req.headers['user-agent'] as string)?.slice(0, 255) || null,
      });
    })();
  });

  next();
}
