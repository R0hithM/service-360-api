import { dbConfig } from '../../config/db';
import { logger } from '../../utils/logger';
import { unixSeconds } from '../../utils/unix-time';
import { PushService } from '../push/push.service';

export type StaffNotificationEventType = 'service_assigned';

/** Minimal service-call details used to word an assignment notification. */
export interface AssignedServiceSummary {
  serviceRequestId: string;
  requestNumber: string;
  customerName?: string | null;
  productName?: string | null;
  scheduledDate?: string | null;
  timeSlot?: string | null;
}

export interface NotifyAssignedInput {
  organizationId: string;
  technicianId: string;
  services: AssignedServiceSummary[];
  /** The user who made the assignment; used to skip notifying someone about their own action. */
  actorUserId?: string | null;
}

function describe(sr: AssignedServiceSummary): string {
  const parts = [sr.customerName || 'Customer'];
  if (sr.productName) parts.push(sr.productName);
  const when = [sr.scheduledDate, sr.timeSlot].filter(Boolean).join(' ');
  if (when) parts.push(when);
  return parts.join(' · ');
}

export class StaffNotificationService {
  /**
   * Records inbox rows and pushes "service assigned" to a technician.
   * Call only AFTER the assigning transaction has committed. Never throws.
   *
   * - One inbox row per service call (a repeat assign while unread is de-duplicated by
   *   the partial unique index).
   * - One push per call: several services (bulk assign) are summarised in a single push.
   * - No push when the technician has no active login, or assigned the work to themselves.
   */
  static async notifyAssigned(input: NotifyAssignedInput): Promise<void> {
    const { organizationId, technicianId, actorUserId } = input;
    const services = input.services.filter((s) => s?.serviceRequestId);
    if (!technicianId || services.length === 0) return;

    try {
      const now = unixSeconds();
      for (const sr of services) {
        await dbConfig.query(
          `
          INSERT INTO staff_notifications (
            organization_id, staff_member_id, event_type, title, message,
            reference_id, reference_route, is_read, created_date
          ) VALUES ($1, $2, 'service_assigned', $3, $4, $5, $6, FALSE, $7)
          ON CONFLICT DO NOTHING
          `,
          [
            organizationId,
            technicianId,
            `New Service Assigned: ${sr.requestNumber}`,
            describe(sr),
            sr.serviceRequestId,
            `/staff-portal/services/${sr.serviceRequestId}`,
            now,
          ],
        );
      }

      const userIds = await PushService.resolveStaffUserIds(organizationId, technicianId);
      const recipients = userIds.filter((id) => id !== actorUserId);
      if (recipients.length === 0) return;

      const single = services.length === 1 ? services[0] : null;
      await PushService.sendToUsers(organizationId, recipients, {
        title: single
          ? `New Service Assigned: ${single.requestNumber}`
          : `${services.length} new service calls assigned`,
        body: single
          ? describe(single)
          : services
              .slice(0, 5)
              .map((s) => s.requestNumber)
              .join(', ') + (services.length > 5 ? ` and ${services.length - 5} more` : ''),
        url: single ? `/staff-portal/services/${single.serviceRequestId}` : '/staff-portal/services',
        tag: single ? `assign-${single.serviceRequestId}` : `assign-bulk-${now}`,
        eventType: 'service_assigned',
        referenceId: single?.serviceRequestId ?? null,
      });
    } catch (err) {
      logger.warn('StaffNotification: notifyAssigned failed', err instanceof Error ? err.message : err);
    }
  }

  /** Loads display details for the given service calls (customer + product names). */
  static async loadSummaries(
    organizationId: string,
    serviceRequestIds: string[],
  ): Promise<AssignedServiceSummary[]> {
    if (serviceRequestIds.length === 0) return [];
    const rows = (await dbConfig.query(
      `
      SELECT
        csr.service_request_id AS "serviceRequestId",
        csr.request_number AS "requestNumber",
        c.name AS "customerName",
        cp.product_name AS "productName",
        csr.scheduled_date AS "scheduledDate",
        csr.time_slot AS "timeSlot"
      FROM customer_service_requests csr
      LEFT JOIN customers c ON c.customer_id = csr.customer_id AND c.organization_id = csr.organization_id
      LEFT JOIN customer_products cp ON cp.customer_product_id = csr.customer_product_id
      WHERE csr.organization_id = $1 AND csr.service_request_id = ANY($2::uuid[])
      ORDER BY csr.scheduled_date ASC NULLS LAST
      `,
      [organizationId, serviceRequestIds],
    )) as AssignedServiceSummary[];
    return rows;
  }

  static async list(organizationId: string, staffMemberId: string, limit = 30) {
    const safeLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);
    const [rows, countRows] = await Promise.all([
      dbConfig.query(
        `
        SELECT
          notification_id AS id,
          event_type AS "eventType",
          title,
          message,
          reference_id AS "referenceId",
          reference_route AS "referenceRoute",
          is_read AS "isRead",
          created_date AS "createdAt"
        FROM staff_notifications
        WHERE organization_id = $1 AND staff_member_id = $2
        ORDER BY created_date DESC
        LIMIT $3
        `,
        [organizationId, staffMemberId, safeLimit],
      ) as Promise<Array<Record<string, unknown>>>,
      dbConfig.query(
        `
        SELECT COUNT(*)::int AS cnt FROM staff_notifications
        WHERE organization_id = $1 AND staff_member_id = $2 AND is_read = FALSE
        `,
        [organizationId, staffMemberId],
      ) as Promise<Array<{ cnt: number }>>,
    ]);
    return {
      items: rows.map((r) => ({ ...r, createdAt: Number(r.createdAt || 0) })),
      unreadCount: Number(countRows[0]?.cnt ?? 0),
    };
  }

  static async markRead(organizationId: string, staffMemberId: string, notificationId: string) {
    await dbConfig.query(
      `
      UPDATE staff_notifications SET is_read = TRUE
      WHERE notification_id = $1 AND organization_id = $2 AND staff_member_id = $3
      `,
      [notificationId, organizationId, staffMemberId],
    );
    return { ok: true };
  }

  static async markAllRead(organizationId: string, staffMemberId: string) {
    await dbConfig.query(
      `
      UPDATE staff_notifications SET is_read = TRUE
      WHERE organization_id = $1 AND staff_member_id = $2 AND is_read = FALSE
      `,
      [organizationId, staffMemberId],
    );
    return { ok: true };
  }
}
