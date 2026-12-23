import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { dbConfig } from '../../../config/db';
import { validate } from '../../../middlewares/validation';
import { ApiError } from '../../../models/api-error';
import { unixSeconds } from '../../../utils/unix-time';
import { requireSuperAdmin } from '../superadmin.middleware';
import { AdminNotificationService } from '../../notifications/notifications.service';

const superAdminSupportRouter = Router();

superAdminSupportRouter.use(requireSuperAdmin);

superAdminSupportRouter.get('/summary', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const [demoRows, contactRows, ticketCounts, recentDemos, recentTickets] = await Promise.all([
      dbConfig.query(
        `
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE COALESCE(status, 'New') = 'New')::int AS pending
        FROM public_enquiries
        WHERE enquiry_type = 'demo'
        `,
      ) as Promise<Array<{ total: number; pending: number }>>,
      dbConfig.query(
        `
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE COALESCE(status, 'New') = 'New')::int AS pending
        FROM public_enquiries
        WHERE enquiry_type = 'contact'
        `,
      ) as Promise<Array<{ total: number; pending: number }>>,
      dbConfig.query(
        `
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE status IN ('Open', 'In Review'))::int AS open_count
        FROM support_tickets
        `,
      ) as Promise<Array<{ total: number; open_count: number }>>,
      dbConfig.query(
        `
        SELECT
          enquiry_id AS id,
          enquiry_type AS "enquiryType",
          full_name AS "fullName",
          organization_name AS "organizationName",
          email,
          phone,
          industry,
          team_size AS "teamSize",
          COALESCE(status, 'New') AS status,
          created_date AS "createdAt"
        FROM public_enquiries
        WHERE enquiry_type = 'demo'
        ORDER BY created_date DESC
        LIMIT 6
        `,
      ) as Promise<Array<Record<string, unknown>>>,
      dbConfig.query(
        `
        SELECT
          ticket_id AS id,
          ticket_number AS "ticketNumber",
          organization_name AS "organizationName",
          submitted_by_name AS "submittedByName",
          portal_source AS "portalSource",
          category,
          priority,
          subject,
          status,
          created_date AS "createdAt"
        FROM support_tickets
        ORDER BY created_date DESC
        LIMIT 6
        `,
      ) as Promise<Array<Record<string, unknown>>>,
    ]);

    res.json({
      success: true,
      data: {
        demoRequestsTotal: Number(demoRows[0]?.total ?? 0),
        demoRequestsNew: Number(demoRows[0]?.pending ?? 0),
        contactEnquiriesTotal: Number(contactRows[0]?.total ?? 0),
        contactEnquiriesNew: Number(contactRows[0]?.pending ?? 0),
        supportTicketsTotal: Number(ticketCounts[0]?.total ?? 0),
        supportTicketsOpen: Number(ticketCounts[0]?.open_count ?? 0),
        recentDemos: recentDemos.map((r) => ({ ...r, createdAt: Number(r.createdAt || 0) })),
        recentTickets: recentTickets.map((r) => ({ ...r, createdAt: Number(r.createdAt || 0) })),
      },
    });
  } catch (err) {
    next(err);
  }
});

superAdminSupportRouter.get('/enquiries', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const type = req.query.type === 'demo' || req.query.type === 'contact' ? String(req.query.type) : null;
    const status = req.query.status && req.query.status !== 'all' ? String(req.query.status) : null;

    const rows = (await dbConfig.query(
      `
      SELECT
        enquiry_id AS id,
        enquiry_type AS "enquiryType",
        full_name AS "fullName",
        organization_name AS "organizationName",
        email,
        phone,
        industry,
        team_size AS "teamSize",
        subject,
        message,
        COALESCE(status, 'New') AS status,
        superadmin_notes AS "superadminNotes",
        created_date AS "createdAt"
      FROM public_enquiries
      WHERE ($1::text IS NULL OR enquiry_type = $1)
        AND ($2::text IS NULL OR COALESCE(status, 'New') = $2)
      ORDER BY created_date DESC
      LIMIT 200
      `,
      [type, status],
    )) as Array<Record<string, unknown>>;

    res.json({
      success: true,
      data: rows.map((r) => ({ ...r, createdAt: Number(r.createdAt || 0) })),
    });
  } catch (err) {
    next(err);
  }
});

const updateEnquirySchema = z.object({
  status: z.enum(['New', 'Contacted', 'Scheduled', 'Closed']),
  superadminNotes: z.string().trim().max(2000).optional().nullable(),
});

superAdminSupportRouter.patch(
  '/enquiries/:id',
  validate({ body: updateEnquirySchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status, superadminNotes } = req.body as z.infer<typeof updateEnquirySchema>;
      const enquiryId = String(req.params.id);
      const existing = (await dbConfig.query(
        `SELECT enquiry_id FROM public_enquiries WHERE enquiry_id = $1 LIMIT 1`,
        [enquiryId],
      )) as Array<{ enquiry_id: string }>;
      if (!existing[0]) {
        throw new ApiError('Support.NotFound', 'Enquiry not found', 404);
      }
      await dbConfig.query(
        `
        UPDATE public_enquiries
        SET status = $1,
            superadmin_notes = COALESCE($2, superadmin_notes)
        WHERE enquiry_id = $3
        `,
        [status, superadminNotes ?? null, enquiryId],
      );
      res.json({ success: true, data: { ok: true } });
    } catch (err) {
      next(err);
    }
  },
);

superAdminSupportRouter.get('/tickets', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const status = req.query.status && req.query.status !== 'all' ? String(req.query.status) : null;
    const portal = req.query.portal && req.query.portal !== 'all' ? String(req.query.portal) : null;

    const rows = (await dbConfig.query(
      `
      SELECT
        ticket_id AS id,
        ticket_number AS "ticketNumber",
        organization_id AS "organizationId",
        organization_name AS "organizationName",
        submitted_by_name AS "submittedByName",
        submitted_by_email AS "submittedByEmail",
        submitted_by_phone AS "submittedByPhone",
        portal_source AS "portalSource",
        category,
        module_name AS "moduleName",
        priority,
        subject,
        description,
        image_url AS "imageUrl",
        status,
        superadmin_notes AS "superadminNotes",
        resolved_at AS "resolvedAt",
        created_date AS "createdAt",
        updated_date AS "updatedAt"
      FROM support_tickets
      WHERE ($1::text IS NULL OR status = $1)
        AND ($2::text IS NULL OR portal_source = $2)
      ORDER BY created_date DESC
      LIMIT 200
      `,
      [status, portal],
    )) as Array<Record<string, unknown>>;

    res.json({
      success: true,
      data: rows.map((r) => ({
        ...r,
        createdAt: Number(r.createdAt || 0),
        updatedAt: Number(r.updatedAt || 0),
        resolvedAt: r.resolvedAt ? Number(r.resolvedAt) : null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

const updateTicketSchema = z.object({
  status: z.enum(['Open', 'In Review', 'Resolved', 'Closed']),
  superadminNotes: z.string().trim().max(2000).optional().nullable(),
});

superAdminSupportRouter.patch(
  '/tickets/:id',
  validate({ body: updateTicketSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status, superadminNotes } = req.body as z.infer<typeof updateTicketSchema>;
      const now = unixSeconds();
      const resolvedAt = status === 'Resolved' || status === 'Closed' ? now : null;
      const ticketId = String(req.params.id);
      await dbConfig.query(
        `
        UPDATE support_tickets
        SET status = $1::varchar,
            superadmin_notes = COALESCE($2::text, superadmin_notes),
            resolved_at = CASE
              WHEN $1::text IN ('Resolved', 'Closed') THEN COALESCE(resolved_at, $3::bigint)
              ELSE NULL
            END,
            updated_date = $4::bigint
        WHERE ticket_id = $5::uuid
        `,
        [status, superadminNotes ?? null, resolvedAt, now, ticketId],
      );

      const updatedRows = (await dbConfig.query(
        `
        SELECT
          ticket_id AS id,
          organization_id AS "organizationId",
          ticket_number AS "ticketNumber",
          subject,
          status
        FROM support_tickets
        WHERE ticket_id = $1
        LIMIT 1
        `,
        [ticketId],
      )) as Array<{
        id: string;
        organizationId: string;
        ticketNumber: string;
        subject: string;
        status: string;
      }>;

      const updated = updatedRows[0];
      if (!updated) {
        throw new ApiError('Support.NotFound', 'Support ticket not found', 404);
      }
      if (updated.organizationId) {
        const noteSnippet = superadminNotes?.trim()
          ? ` — "${superadminNotes.trim()}"`
          : '';
        await AdminNotificationService.create({
          organizationId: updated.organizationId,
          eventType: 'support_ticket_updated',
          title: `Support ${updated.ticketNumber}: ${updated.status}`,
          message: `Your support request "${updated.subject}" was updated to ${updated.status}${noteSnippet}.`,
          actorName: 'Super Admin Support',
          referenceId: updated.id,
          referenceRoute: '/support',
        });
      }

      res.json({ success: true, data: { ok: true } });
    } catch (err) {
      next(err);
    }
  },
);

export default superAdminSupportRouter;
