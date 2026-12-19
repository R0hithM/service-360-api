import { dbConfig } from '../../config/db';
import { unixSeconds } from '../../utils/unix-time';
import { WebPushService, type PushCategoryKey } from '../push/push.service';

export type AdminNotificationEventType =
  | 'staff_punch_in'
  | 'staff_punch_out'
  | 'service_completed'
  | 'support_ticket_updated'
  | 'due_payment_reminder';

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

      if (input.eventType !== 'due_payment_reminder') {
        const category: PushCategoryKey =
          input.eventType === 'service_completed' ||
          input.eventType === 'staff_punch_in' ||
          input.eventType === 'staff_punch_out'
            ? 'service_alerts'
            : 'system_alerts';

        void WebPushService.dispatchToOrgPermission(
          input.organizationId,
          ['notifications:view'],
          {
            title: input.title,
            body: input.message,
            category,
            eventType: input.eventType,
            url: input.referenceRoute || '/dashboard',
            tag: `${input.eventType}:${input.referenceId || now}`,
          },
        );
      }
    } catch (err) {
      console.warn('[AdminNotificationService.create] non-fatal error:', err);
    }
  }

  static async listForOrg(organizationId: string, limit = 30) {
    const safeLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);
    const [rows, countRows] = await Promise.all([
      dbConfig.query(
        `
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
        `,
        [organizationId, safeLimit],
      ) as Promise<Array<Record<string, unknown>>>,
      dbConfig.query(
        `
        SELECT COUNT(*)::int AS cnt
        FROM admin_notifications
        WHERE organization_id = $1 AND is_read = FALSE
        `,
        [organizationId],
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

  static async markRead(organizationId: string, notificationId: string) {
    await dbConfig.query(
      `
      UPDATE admin_notifications
      SET is_read = TRUE
      WHERE notification_id = $1 AND organization_id = $2
      `,
      [notificationId, organizationId],
    );
    return { ok: true };
  }

  static async markAllRead(organizationId: string) {
    await dbConfig.query(
      `
      UPDATE admin_notifications
      SET is_read = TRUE
      WHERE organization_id = $1 AND is_read = FALSE
      `,
      [organizationId],
    );
    return { ok: true };
  }
}
