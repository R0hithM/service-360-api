import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { dbConfig } from '../../config/db';
import type { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { unixSeconds } from '../../utils/unix-time';
import { optionalTenDigitPhoneSchema } from '../../utils/phone.utils';
import { SuperAdminNotificationService } from '../superadmin/notifications/superadmin-notifications.service';

type AuthenticatedUser = JwtPayload & { staffMemberId?: string; securityRoleId?: string };

const supportTicketsRouter = Router();

const createTicketSchema = z
  .object({
    portalSource: z.enum(['admin', 'staff']).optional(),
    category: z.enum([
      'Technical Issue',
      'Feature Request',
      'Billing & Account',
      'General Feedback',
      'Complaint',
    ]),
    moduleName: z.string().trim().min(1).max(80).default('General'),
    priority: z.enum(['Low', 'Medium', 'High', 'Critical']).default('Medium'),
    subject: z.string().trim().min(3, 'Subject must be at least 3 characters').max(255),
    description: z.string().trim().min(5, 'Please describe the issue or feedback').max(4000),
    phone: optionalTenDigitPhoneSchema('Contact phone'),
    imageUrl: z.string().trim().max(2000).optional().nullable(),
  })
  .strict();

supportTicketsRouter.get('/mine', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = res.locals.user as AuthenticatedUser | undefined;
    if (!user?.organizationId || !user?.userId) {
      throw new ApiError('Auth.unauthorized', 'Missing organization context', 401);
    }

    const roleRows = (await dbConfig.query(
      `
      SELECT sr.code AS "roleCode"
      FROM users u
      LEFT JOIN security_roles sr ON sr.security_role_id = u.security_role_id
      WHERE u.user_id = $1 AND u.organization_id = $2 AND u.is_active = TRUE
      LIMIT 1
      `,
      [user.userId, user.organizationId],
    )) as Array<{ roleCode: string | null }>;

    const isAdministrator = roleRows[0]?.roleCode === 'ADMINISTRATOR';
    const restrictToOwnTickets = !isAdministrator || req.query.portal === 'staff';

    const rows = (await dbConfig.query(
      `
      SELECT
        ticket_id AS id,
        ticket_number AS "ticketNumber",
        portal_source AS "portalSource",
        category,
        module_name AS "moduleName",
        priority,
        subject,
        description,
        image_url AS "imageUrl",
        status,
        superadmin_notes AS "superadminNotes",
        submitted_by_name AS "submittedByName",
        submitted_by_phone AS "submittedByPhone",
        resolved_at AS "resolvedAt",
        created_date AS "createdAt",
        updated_date AS "updatedAt"
      FROM support_tickets
      WHERE organization_id = $1
        AND ($2::boolean = FALSE OR submitted_by_user_id = $3)
      ORDER BY created_date DESC
      LIMIT 100
      `,
      [user.organizationId, restrictToOwnTickets, user.userId],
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

supportTicketsRouter.post(
  '/',
  validate({ body: createTicketSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = res.locals.user as AuthenticatedUser | undefined;
      if (!user?.organizationId || !user?.userId) {
        throw new ApiError('Auth.unauthorized', 'Missing authenticated user context', 401);
      }
      const body = req.body as z.infer<typeof createTicketSchema>;
      const now = unixSeconds();

      const [orgRows, userRows, countRows] = await Promise.all([
        dbConfig.query(
          `SELECT name FROM organizations WHERE organization_id = $1 LIMIT 1`,
          [user.organizationId],
        ) as Promise<Array<{ name?: string }>>,
        dbConfig.query(
          `SELECT full_name, email, mobile_number FROM users WHERE user_id = $1 LIMIT 1`,
          [user.userId],
        ) as Promise<Array<{ full_name?: string; email?: string; mobile_number?: string }>>,
        dbConfig.query(`SELECT COUNT(*)::int AS cnt FROM support_tickets`) as Promise<
          Array<{ cnt: number }>
        >,
      ]);

      const orgName = orgRows[0]?.name || 'Organization';
      const userName = userRows[0]?.full_name || user.email || 'Workspace User';
      const userEmail = userRows[0]?.email || user.email || null;
      const contactPhone = body.phone ?? userRows[0]?.mobile_number ?? null;
      const portalSource =
        body.portalSource || (user.staffMemberId && !user.securityRoleId ? 'staff' : 'admin');
      const seq = Number(countRows[0]?.cnt ?? 0) + 1001;
      const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
      const ticketNumber = `SUP-${seq}-${suffix}`;

      const rows = (await dbConfig.query(
        `
        INSERT INTO support_tickets (
          ticket_number, organization_id, organization_name,
          submitted_by_user_id, submitted_by_name, submitted_by_email, submitted_by_phone,
          portal_source, category, module_name, priority,
          subject, description, image_url, status, created_date, updated_date
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'Open', $15, $15
        )
        RETURNING
          ticket_id AS id,
          ticket_number AS "ticketNumber",
          portal_source AS "portalSource",
          category,
          module_name AS "moduleName",
          priority,
          subject,
          description,
          image_url AS "imageUrl",
          status,
          created_date AS "createdAt"
        `,
        [
          ticketNumber,
          user.organizationId,
          orgName,
          user.userId,
          userName,
          userEmail,
          contactPhone,
          portalSource,
          body.category,
          body.moduleName,
          body.priority,
          body.subject,
          body.description,
          body.imageUrl ?? null,
          now,
        ],
      )) as Array<Record<string, unknown>>;

      await SuperAdminNotificationService.create({
        eventType: 'support_ticket_created',
        title: `New ${body.category}: ${ticketNumber}`,
        message: `${orgName} (${userName}, ${portalSource}) raised "${body.subject}" [${body.priority}]`,
        organizationName: orgName,
        actorName: userName,
        referenceId: String(rows[0]?.id || ticketNumber),
        referenceRoute: '/superadmin/support',
      });

      res.status(201).json({
        success: true,
        data: {
          ...rows[0],
          createdAt: Number(rows[0]?.createdAt || now),
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

export default supportTicketsRouter;
