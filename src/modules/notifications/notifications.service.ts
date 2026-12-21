import { dbConfig } from '../../config/db';
import { unixSeconds } from '../../utils/unix-time';
import { PushService } from '../push/push.service';

export type AdminNotificationEventType =
  | 'staff_punch_in'
  | 'staff_punch_out'
  | 'staff_leave_applied'
  | 'service_completed'
  | 'support_ticket_updated';

export interface CreateAdminNotificationInput {
  organizationId: string;
  eventType: AdminNotificationEventType;
  title: string;
  message: string;
  actorName?: string | null;
  referenceId?: string | null;
  referenceRoute?: string | null;
}

export class AdminNotificationService {
  /**
   * Non-blocking helper so attendance or service completion never fails if notification logging errors.
   */
  static async create(input: CreateAdminNotificationInput): Promise<void> {
    try {
      const now = unixSeconds();
      await dbConfig.query(
        `
        INSERT INTO admin_notifications (
          organization_id, event_type, title, message,
          actor_name, reference_id, reference_route, is_read, created_date
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE, $8)
        `,
        [
          input.organizationId,
          input.eventType,
          input.title,
          input.message,
          input.actorName ?? null,
          input.referenceId ?? null,
          input.referenceRoute ?? null,
          now,
        ],
      );
    } catch (err) {
      console.warn('[AdminNotificationService.create] non-fatal error:', err);
    }
  }

  /**
   * Records the in-app (bell) notification and sends a Web Push to every admin-side recipient,
   * so they are alerted even when the app is closed. Call only after the triggering
   * transaction has committed. Never throws.
   */
  static async createAndPush(
    input: CreateAdminNotificationInput,
    options: { actorUserId?: string | null; url?: string | null; tag?: string | null } = {},
  ): Promise<void> {
    await this.create(input);
    await PushService.notifyAdmins(
      input.organizationId,
      {
        title: input.title,
        body: input.message,
        url: options.url ?? input.referenceRoute ?? '/',
        tag: options.tag ?? null,
        eventType: input.eventType,
        referenceId: input.referenceId ?? null,
      },
      options.actorUserId ?? null,
    );
  }

  static async listForOrg(
    organizationId: string,
    limit = 30,
    allowedEventTypes?: AdminNotificationEventType[],
  ) {
    if (Array.isArray(allowedEventTypes) && allowedEventTypes.length === 0) {
      return { items: [], unreadCount: 0 };
    }
    const safeLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);
    const hasFilter = Array.isArray(allowedEventTypes) && allowedEventTypes.length > 0;
    const listSql = hasFilter
      ? `
        SELECT
          notification_id AS id,
          event_type AS "eventType",
          title,
          message,
          actor_name AS "actorName",
          reference_id AS "referenceId",
          reference_route AS "referenceRoute",
          is_read AS "isRead",
          created_date AS "createdAt"
        FROM admin_notifications
        WHERE organization_id = $1 AND event_type = ANY($2::text[])
        ORDER BY created_date DESC
        LIMIT $3
        `
      : `
        SELECT
          notification_id AS id,
          event_type AS "eventType",
          title,
          message,
          actor_name AS "actorName",
          reference_id AS "referenceId",
          reference_route AS "referenceRoute",
          is_read AS "isRead",
          created_date AS "createdAt"
        FROM admin_notifications
        WHERE organization_id = $1
        ORDER BY created_date DESC
        LIMIT $2
        `;
    const countSql = hasFilter
      ? `
        SELECT COUNT(*)::int AS cnt
        FROM admin_notifications
        WHERE organization_id = $1 AND is_read = FALSE AND event_type = ANY($2::text[])
        `
      : `
        SELECT COUNT(*)::int AS cnt
        FROM admin_notifications
        WHERE organization_id = $1 AND is_read = FALSE
        `;

    const [rows, countRows] = await Promise.all([
      dbConfig.query(
        listSql,
        hasFilter ? [organizationId, allowedEventTypes, safeLimit] : [organizationId, safeLimit],
      ) as Promise<Array<Record<string, unknown>>>,
      dbConfig.query(
        countSql,
        hasFilter ? [organizationId, allowedEventTypes] : [organizationId],
      ) as Promise<Array<{ cnt: number }>>,
    ]);

    return {
      items: rows.map((r) => ({
        ...r,
        createdAt: Number(r.createdAt || 0),
      })),
      unreadCount: Number(countRows[0]?.cnt ?? 0),
    };
  }

  static async markRead(
    organizationId: string,
    notificationId: string,
    allowedEventTypes?: AdminNotificationEventType[],
  ) {
    if (Array.isArray(allowedEventTypes) && allowedEventTypes.length === 0) {
      return { ok: true };
    }
    const hasFilter = Array.isArray(allowedEventTypes) && allowedEventTypes.length > 0;
    await dbConfig.query(
      hasFilter
        ? `
          UPDATE admin_notifications
          SET is_read = TRUE
          WHERE notification_id = $1 AND organization_id = $2 AND event_type = ANY($3::text[])
          `
        : `
          UPDATE admin_notifications
          SET is_read = TRUE
          WHERE notification_id = $1 AND organization_id = $2
          `,
      hasFilter ? [notificationId, organizationId, allowedEventTypes] : [notificationId, organizationId],
    );
    return { ok: true };
  }

  static async markAllRead(
    organizationId: string,
    allowedEventTypes?: AdminNotificationEventType[],
  ) {
    if (Array.isArray(allowedEventTypes) && allowedEventTypes.length === 0) {
      return { ok: true };
    }
    const hasFilter = Array.isArray(allowedEventTypes) && allowedEventTypes.length > 0;
    await dbConfig.query(
      hasFilter
        ? `
          UPDATE admin_notifications
          SET is_read = TRUE
          WHERE organization_id = $1 AND is_read = FALSE AND event_type = ANY($2::text[])
          `
        : `
          UPDATE admin_notifications
          SET is_read = TRUE
          WHERE organization_id = $1 AND is_read = FALSE
          `,
      hasFilter ? [organizationId, allowedEventTypes] : [organizationId],
    );
    return { ok: true };
  }
}
