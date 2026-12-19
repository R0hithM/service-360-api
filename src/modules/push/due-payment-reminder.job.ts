import { dbConfig } from '../../config/db';
import { isTest } from '../../config/env';
import { logger } from '../../utils/logger';
import { unixSeconds } from '../../utils/unix-time';
import { WebPushService } from './push.service';

const CHECK_INTERVAL_MS = 60_000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function getIstDateInfo(nowMs = Date.now()): {
  dateKey: string;
  hour: number;
  startOfDaySec: number;
  endOfDaySec: number;
} {
  const istDate = new Date(nowMs + IST_OFFSET_MS);
  const year = istDate.getUTCFullYear();
  const month = istDate.getUTCMonth();
  const day = istDate.getUTCDate();
  const hour = istDate.getUTCHours();

  const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const startOfDayUtcMs = Date.UTC(year, month, day, 0, 0, 0, 0) - IST_OFFSET_MS;
  const endOfDayUtcMs = Date.UTC(year, month, day, 23, 59, 59, 999) - IST_OFFSET_MS;

  return {
    dateKey,
    hour,
    startOfDaySec: Math.floor(startOfDayUtcMs / 1000),
    endOfDaySec: Math.floor(endOfDayUtcMs / 1000),
  };
}

/**
 * Runs once daily at 10:00 AM IST to notify Administrators, Branch Managers,
 * and users with `payments:view` access about due payments whose due_date is today.
 */
export async function runDailyDuePaymentReminderCheck(force = false): Promise<number> {
  if (!dbConfig.isInitialized) return 0;

  const { dateKey, hour, startOfDaySec, endOfDaySec } = getIstDateInfo();
  // Fire during the 10:00 AM IST hour unless forced
  if (!force && hour !== 10) return 0;

  const refId = `due-reminder-${dateKey}`;

  const dueOrgRows = (await dbConfig.query(
    `
    SELECT
      dp.organization_id AS "organizationId",
      COUNT(*)::int AS "dueCount"
    FROM due_payments dp
    WHERE dp.is_deleted = FALSE
      AND dp.status IN ('Pending', 'Partially Paid', 'Overdue')
      AND dp.outstanding_amount > 0
      AND dp.due_date IS NOT NULL
      AND dp.due_date >= $1
      AND dp.due_date <= $2
      AND NOT EXISTS (
        SELECT 1
        FROM admin_notifications an
        WHERE an.organization_id = dp.organization_id
          AND an.event_type = 'due_payment_reminder'
          AND an.reference_id = $3
      )
    GROUP BY dp.organization_id
    `,
    [startOfDaySec, endOfDaySec, refId],
  )) as Array<{ organizationId: string; dueCount: number }>;

  let sentOrgs = 0;
  for (const org of dueOrgRows) {
    const count = Number(org.dueCount || 0);
    if (count <= 0) continue;

    const title = 'Due Payment Reminder (10:00 AM)';
    const message = `${count} customer payment${count === 1 ? ' is' : 's are'} due today. Open Due Payments to follow up.`;
    const now = unixSeconds();

    // Atomic multi-instance lock via uq_admin_notifications_due_reminder_daily
    const inserted = (await dbConfig.query(
      `
      INSERT INTO admin_notifications (
        organization_id, event_type, title, message,
        actor_name, reference_id, reference_route, is_read, created_date
      ) VALUES ($1, 'due_payment_reminder', $2, $3, 'Payment Scheduler', $4, '/due-payments', FALSE, $5)
      ON CONFLICT (organization_id, reference_id)
        WHERE event_type = 'due_payment_reminder' AND reference_id IS NOT NULL
        DO NOTHING
      RETURNING notification_id AS "notificationId"
      `,
      [org.organizationId, title, message, refId, now],
    )) as Array<{ notificationId: string }>;

    const flat = Array.isArray(inserted[0])
      ? (inserted[0] as unknown as Array<{ notificationId: string }>)
      : inserted;
    if (!flat[0]?.notificationId) {
      continue;
    }

    sentOrgs += 1;
    await WebPushService.dispatchToOrgPermission(
      org.organizationId,
      ['payments:view'],
      {
        title,
        body: message,
        category: 'payment_alerts',
        eventType: 'due_payment_reminder',
        url: '/due-payments',
        tag: `${refId}:${org.organizationId}`,
      },
    );
  }

  return sentOrgs;
}

export function startDuePaymentReminderScheduler(): void {
  if (isTest()) return;
  const tick = async () => {
    try {
      const notifiedOrgs = await runDailyDuePaymentReminderCheck(false);
      if (notifiedOrgs > 0) {
        logger.info(`DuePaymentReminder: dispatched 10:00 AM reminders to ${notifiedOrgs} organization(s)`);
      }
    } catch (err) {
      logger.warn('DuePaymentReminder: check failed', err instanceof Error ? err.message : err);
    }
  };
  void tick();
  setInterval(tick, CHECK_INTERVAL_MS).unref();
}
