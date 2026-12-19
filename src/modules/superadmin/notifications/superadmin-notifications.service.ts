import { dbConfig } from '../../../config/db';
import { unixSeconds } from '../../../utils/unix-time';
import { WebPushService } from '../../push/push.service';

export type SuperAdminNotificationEventType =
  | 'support_ticket_created'
  | 'demo_enquiry_created'
  | 'contact_enquiry_created'
  | 'organization_status_changed';

export interface CreateSuperAdminNotificationInput {
  eventType: SuperAdminNotificationEventType;
  title: string;
  message: string;
  organizationName?: string | null;
  actorName?: string | null;
  referenceId?: string | null;
  referenceRoute?: string | null;
}

export class SuperAdminNotificationService {
  static async create(input: CreateSuperAdminNotificationInput): Promise<void> {
    if (!dbConfig.isInitialized) return;
    const now = unixSeconds();
    try {
      await dbConfig.query(
        `
        INSERT INTO superadmin_notifications (
          event_type, title, message, organization_name, actor_name,
          reference_id, reference_route, is_read, created_date
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE, $8)
        `,
        [
          input.eventType,
          input.title,
          input.message,
          input.organizationName ?? null,
          input.actorName ?? null,
          input.referenceId ?? null,
          input.referenceRoute ?? null,
          now,
        ],
      );

      void WebPushService.dispatchToSuperAdmins({
        title: input.title,
        body: input.message,
        category: 'system_alerts',
        eventType: input.eventType,
        url: input.referenceRoute || '/superadmin/notifications',
        tag: `sa:${input.eventType}:${input.referenceId || now}`,
      });
    } catch (err) {
      console.warn('[SuperAdminNotificationService.create] non-blocking insert warning:', err);
    }
  }

  static async list(limit = 40): Promise<{
    items: Array<{
      id: string;
      eventType: string;
      title: string;
      message: string;
      organizationName: string | null;
      actorName: string | null;
      referenceId: string | null;
      referenceRoute: string | null;
      isRead: boolean;
      createdAt: number;
    }>;
    unreadCount: number;
  }> {
    const safeLimit = Math.min(Math.max(Number(limit) || 40, 1), 100);
    const [rows, countRows] = await Promise.all([
      dbConfig.query(
        `
        SELECT
          notification_id AS id,
          event_type AS "eventType",
          title,
          message,
          organization_name AS "organizationName",
          actor_name AS "actorName",
          reference_id AS "referenceId",
          reference_route AS "referenceRoute",
          is_read AS "isRead",
          created_date AS "createdAt"
        FROM superadmin_notifications
        ORDER BY created_date DESC
        LIMIT $1
        `,
        [safeLimit],
      ) as Promise<Array<Record<string, unknown>>>,
      dbConfig.query(
        `
        SELECT COUNT(*)::int AS cnt
        FROM superadmin_notifications
        WHERE is_read = FALSE
        `,
      ) as Promise<Array<{ cnt: number }>>,
    ]);

    return {
      items: rows.map((r) => ({
        id: String(r.id),
        eventType: String(r.eventType),
        title: String(r.title),
        message: String(r.message),
        organizationName: r.organizationName ? String(r.organizationName) : null,
        actorName: r.actorName ? String(r.actorName) : null,
        referenceId: r.referenceId ? String(r.referenceId) : null,
        referenceRoute: r.referenceRoute ? String(r.referenceRoute) : null,
        isRead: Boolean(r.isRead),
        createdAt: Number(r.createdAt || 0),
      })),
      unreadCount: Number(countRows[0]?.cnt ?? 0),
    };
  }

  static async markRead(notificationId: string): Promise<{ ok: boolean }> {
    await dbConfig.query(
      `UPDATE superadmin_notifications SET is_read = TRUE WHERE notification_id = $1`,
      [notificationId],
    );
    return { ok: true };
  }

  static async markAllRead(): Promise<{ ok: boolean }> {
    await dbConfig.query(
      `UPDATE superadmin_notifications SET is_read = TRUE WHERE is_read = FALSE`,
    );
    return { ok: true };
  }
}
