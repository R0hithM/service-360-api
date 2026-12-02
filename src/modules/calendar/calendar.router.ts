import { Request, Response, Router } from 'express';
import {
  CalendarEventSourceTypeSchema,
  CreateCalendarEventSchema,
  ListCalendarEventsQuerySchema,
  UpdateCalendarEventSchema,
} from './calendar.schema';
import { CalendarService } from './calendar.service';

const router = Router();

const isUuid = (val?: string | null): boolean =>
  Boolean(
    val &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val).trim()),
  );

function requireOrgId(res: Response, req: Request): string | null {
  const raw =
    res.locals.user?.organizationId || (req.headers['x-organization-id'] as string | undefined);
  if (!isUuid(raw)) {
    res.status(401).json({ success: false, message: 'Organization context is required' });
    return null;
  }
  return String(raw).trim();
}

function getUserId(res: Response): string | null {
  return res.locals.user?.userId || null;
}

router.get('/events', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    const parsed = ListCalendarEventsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid calendar query parameters',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const data = await CalendarService.listEvents(orgId, parsed.data);
    res.json({ success: true, data });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, message: msg });
  }
});

router.post('/events', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    const parsed = CreateCalendarEventSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid calendar event payload',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const created = await CalendarService.createEvent(orgId, getUserId(res), parsed.data);
    res.status(201).json({ success: true, data: created });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ success: false, message: msg });
  }
});

router.patch('/events/:sourceType/:id', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    const sourceParsed = CalendarEventSourceTypeSchema.safeParse(req.params.sourceType);
    if (!sourceParsed.success || !isUuid(req.params.id)) {
      res.status(400).json({ success: false, message: 'Invalid sourceType or event id' });
      return;
    }
    const parsed = UpdateCalendarEventSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Invalid calendar update payload',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const updated = await CalendarService.updateEvent(
      orgId,
      getUserId(res),
      sourceParsed.data,
      req.params.id,
      parsed.data,
    );
    res.json({ success: true, data: updated });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.includes('not found') ? 404 : 400;
    res.status(status).json({ success: false, message: msg });
  }
});

/**
 * DELETE /api/calendar/events/:sourceType/:id
 * - calendar_event -> soft-deletes row (`is_deleted = TRUE`)
 * - service_request | amc_visit | complaint -> sets status to `Cancelled`
 */
router.delete('/events/:sourceType/:id', async (req: Request, res: Response) => {
  try {
    const orgId = requireOrgId(res, req);
    if (!orgId) return;
    const sourceParsed = CalendarEventSourceTypeSchema.safeParse(req.params.sourceType);
    if (!sourceParsed.success || !isUuid(req.params.id)) {
      res.status(400).json({ success: false, message: 'Invalid sourceType or event id' });
      return;
    }
    await CalendarService.deleteEvent(orgId, getUserId(res), sourceParsed.data, req.params.id);
    res.json({ success: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.includes('not found') ? 404 : 500;
    res.status(status).json({ success: false, message: msg });
  }
});

export default router;
