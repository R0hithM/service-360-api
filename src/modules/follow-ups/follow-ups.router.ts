import { NextFunction, Request, Response, Router } from 'express';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import {
  CreateFollowUpSchema,
  ListFollowUpsQuerySchema,
  LogFollowUpOutcomeSchema,
} from './follow-ups.schema';
import { FollowUpsService } from './follow-ups.service';

const router = Router();

const isUuid = (val?: string | null): boolean =>
  Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val).trim()));

function requireOrgId(res: Response, req: Request): string | null {
  const raw =
    res.locals.user?.organizationId ||
    (req.headers['x-organization-id'] as string | undefined);
  if (!isUuid(raw)) {
    res.status(401).json({ success: false, message: 'Organization context is required' });
    return null;
  }
  return String(raw).trim();
}

function getUserId(res: Response): string | null {
  return res.locals.user?.userId || null;
}

router.get('/overview', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    const rows = (await dbConfig.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status = 'Scheduled')::int AS scheduled,
         COUNT(*) FILTER (WHERE status = 'Missed')::int AS missed,
         COUNT(*) FILTER (WHERE status = 'Completed')::int AS completed,
         COUNT(*) FILTER (WHERE status = 'Pending')::int AS pending
       FROM follow_ups
       WHERE organization_id = $1 AND is_deleted = FALSE`,
      [orgId],
    )) as Array<{ total: number; scheduled: number; missed: number; completed: number; pending: number }>;
    const row = rows[0] ?? { total: 0, scheduled: 0, missed: 0, completed: 0, pending: 0 };
    res.json({
      success: true,
      data: {
        total: Number(row.total || 0),
        scheduled: Number(row.scheduled || 0),
        missed: Number(row.missed || 0),
        completed: Number(row.completed || 0),
        pending: Number(row.pending || 0),
      },
    });
  } catch (err: unknown) {
    if (err instanceof ApiError) return next(err);
    next(new ApiError('FollowUps.overview', err instanceof Error ? err.message : String(err)));
  }
});

router.get('/', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    const parsed = ListFollowUpsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid follow-ups query parameters',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const result = await FollowUpsService.list(orgId, parsed.data);
    res.json({ success: true, ...result });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

router.post('/', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    const parsed = CreateFollowUpSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid follow-up payload',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const created = await FollowUpsService.create(
      orgId,
      getUserId(res),
      parsed.data,
    );
    res.status(201).json({ success: true, data: created });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.includes('not found') ? 404 : 400;
    res.status(status).json({ success: false, message: msg });
  }
});

router.patch('/:followUpId/outcome', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    const { followUpId } = req.params;
    if (!isUuid(followUpId)) {
      res.status(400).json({ success: false, message: 'Invalid followUpId' });
      return;
    }
    const parsed = LogFollowUpOutcomeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid outcome payload',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const updated = await FollowUpsService.logOutcome(
      orgId,
      getUserId(res),
      followUpId,
      parsed.data,
    );
    res.json({ success: true, data: updated });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.includes('not found') ? 404 : 400;
    res.status(status).json({ success: false, message: msg });
  }
});

router.post('/:followUpId/convert-to-lead', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    const { followUpId } = req.params;
    if (!isUuid(followUpId)) {
      res.status(400).json({ success: false, message: 'Invalid followUpId' });
      return;
    }
    const result = await FollowUpsService.convertToLead(
      orgId,
      getUserId(res),
      followUpId,
    );
    res.json({ success: true, data: result });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.includes('not found') ? 404 : 400;
    res.status(status).json({ success: false, message: msg });
  }
});

router.delete('/:followUpId', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    const { followUpId } = req.params;
    if (!isUuid(followUpId)) {
      res.status(400).json({ success: false, message: 'Invalid followUpId' });
      return;
    }
    await FollowUpsService.softDelete(orgId, getUserId(res), followUpId);
    res.json({ success: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.includes('not found') ? 404 : 500;
    res.status(status).json({ success: false, message: msg });
  }
});

export default router;
