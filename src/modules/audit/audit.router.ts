import { NextFunction, Request, Response, Router } from 'express';
import { Container } from 'typedi';
import { resolveUserPermissions } from '../../middlewares/permission';
import { ApiError } from '../../models/api-error';
import type { AuditListFilter } from './audit.schema';
import { AuditService } from './audit.service';

const router = Router();

// Enforce: only Administrators, or roles holding audit:view AND at least one *:edit permission
router.use(async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const user = res.locals.user;
    if (!user) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }
    const resolved = await resolveUserPermissions(res, user);
    if (!resolved) {
      res.status(403).json({ success: false, message: 'Forbidden: no active security role' });
      return;
    }
    if (resolved.roleCode === 'ADMINISTRATOR') {
      next();
      return;
    }
    const hasAudit = resolved.granted.has('audit:view');
    const hasAnyEdit = Array.from(resolved.granted).some((p) => p.endsWith(':edit'));
    if (!hasAudit || !hasAnyEdit) {
      res.status(403).json({
        success: false,
        message: 'Forbidden: Audit access requires audit:view and at least one Edit permission',
      });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
});

const isUuid = (val?: string | null): boolean =>
  Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val).trim()));

function requireOrgId(res: Response): string | null {
  const raw = res.locals.user?.organizationId;
  if (!isUuid(raw)) {
    res.status(401).json({ success: false, message: 'Organization context is required' });
    return null;
  }
  return String(raw).trim();
}

function parseFilter(query: Request['query']): AuditListFilter {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const num = (v: unknown) => {
    if (typeof v !== 'string' || !v.trim()) return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  return {
    page: num(query.page),
    limit: num(query.limit),
    search: str(query.search),
    module: str(query.module),
    action: str(query.action),
    actorUserId: str(query.actorUserId),
    staffId: str(query.staffId),
    severity: str(query.severity),
    status: str(query.status),
    entityType: str(query.entityType),
    entityId: str(query.entityId),
    fromDate: num(query.fromDate),
    toDate: num(query.toDate),
  };
}

router.get('/overview', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = requireOrgId(res);
    if (!orgId) return;
    const service = Container.get(AuditService);
    const data = await service.getOverview(orgId, parseFilter(req.query));
    res.json({ success: true, data });
  } catch (err: unknown) {
    if (err instanceof ApiError) return next(err);
    next(new ApiError('Audit.overview', err instanceof Error ? err.message : String(err)));
  }
});

router.get('/options', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = requireOrgId(res);
    if (!orgId) return;
    const service = Container.get(AuditService);
    const data = await service.getFilterOptions(orgId);
    res.json({ success: true, data });
  } catch (err: unknown) {
    if (err instanceof ApiError) return next(err);
    next(new ApiError('Audit.options', err instanceof Error ? err.message : String(err)));
  }
});

router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = requireOrgId(res);
    if (!orgId) return;
    const id = String(req.params.id || '').trim();
    if (!isUuid(id)) {
      res.status(400).json({ success: false, message: 'Invalid audit log id' });
      return;
    }
    const service = Container.get(AuditService);
    const data = await service.getById(orgId, id);
    if (!data) {
      res.status(404).json({ success: false, message: 'Audit log not found' });
      return;
    }
    res.json({ success: true, data });
  } catch (err: unknown) {
    if (err instanceof ApiError) return next(err);
    next(new ApiError('Audit.detail', err instanceof Error ? err.message : String(err)));
  }
});

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = requireOrgId(res);
    if (!orgId) return;
    const service = Container.get(AuditService);
    const data = await service.listAuditLogs(orgId, parseFilter(req.query));
    res.json({ success: true, data });
  } catch (err: unknown) {
    if (err instanceof ApiError) return next(err);
    next(new ApiError('Audit.list', err instanceof Error ? err.message : String(err)));
  }
});

export default router;
