import webpush from 'web-push';
import { dbConfig } from '../../config/db';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { unixSeconds } from '../../utils/unix-time';

/** What the service worker (`public/sw.js` in the UI) receives and renders. */
export interface PushPayload {
  title: string;
  body: string;
  /** Same-origin UI route opened when the notification is clicked. */
  url?: string | null;
  /** Notifications with the same tag replace each other instead of stacking. */
  tag?: string | null;
  eventType?: string | null;
  referenceId?: string | null;
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

interface SubscriptionRow {
  subscriptionId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Push services reject payloads over ~4 KB; stay well under after encryption overhead. */
export const MAX_PAYLOAD_BYTES = 3000;
/** Drop a subscription after this many consecutive non-410 failures. */
export const MAX_FAILURES = 5;
/** Undelivered pushes (device offline / browser closed) expire after this. */
export const DEFAULT_TTL_SECONDS = 60 * 60;
const SEND_CONCURRENCY = 10;
const SEND_TIMEOUT_MS = 10_000;

/** Admin-side recipients for staff events: mirrors the admin bell's filter in notifications.router.ts. */
export const ADMIN_EVENT_PERMISSIONS = ['staff:view', 'staff:manage', 'notifications:view'];

let vapid: VapidConfig | null = null;
let configuredFromEnv = false;

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

/** Only relative in-app routes are allowed as click targets. */
function safeRoute(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') return null;
  if (!url.startsWith('/') || url.startsWith('//')) return null;
  return truncate(url, 500);
}

/** Serializes a payload, shortening the body (then the title) until it fits the size budget. */
export function buildPayload(input: PushPayload): string {
  const base = {
    title: truncate(String(input.title || 'Notification'), 120),
    body: truncate(String(input.body || ''), 1000),
    url: safeRoute(input.url) ?? '/',
    tag: input.tag ? truncate(String(input.tag), 120) : null,
    eventType: input.eventType ? truncate(String(input.eventType), 50) : null,
    referenceId: input.referenceId ? truncate(String(input.referenceId), 120) : null,
  };
  let json = JSON.stringify(base);
  while (Buffer.byteLength(json, 'utf8') > MAX_PAYLOAD_BYTES && base.body.length > 0) {
    base.body = truncate(base.body, Math.floor(base.body.length / 2));
    json = JSON.stringify(base);
  }
  return json;
}

function statusOf(err: unknown): number | undefined {
  const code = (err as { statusCode?: unknown })?.statusCode;
  return typeof code === 'number' ? code : undefined;
}

async function runWithConcurrency<T>(items: T[], limit: number, worker: (item: T) => Promise<void>) {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.all(runners);
}

export class PushService {
  /**
   * Sets VAPID details. Called lazily from env; tests pass explicit keys (or null to disable).
   * Returns false (push disabled) when the keys are missing or rejected by web-push.
   */
  static configure(config?: VapidConfig | null): boolean {
    if (config === undefined) {
      configuredFromEnv = true;
      config =
        env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT
          ? {
              publicKey: env.VAPID_PUBLIC_KEY,
              privateKey: env.VAPID_PRIVATE_KEY,
              subject: env.VAPID_SUBJECT,
            }
          : null;
    } else {
      configuredFromEnv = true;
    }
    if (!config) {
      vapid = null;
      return false;
    }
    try {
      webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
      vapid = config;
      return true;
    } catch (err) {
      logger.warn('Push: invalid VAPID configuration, push disabled', err instanceof Error ? err.message : err);
      vapid = null;
      return false;
    }
  }

  static isEnabled(): boolean {
    if (!configuredFromEnv) this.configure();
    return vapid !== null;
  }

  static getPublicKey(): string | null {
    return this.isEnabled() ? vapid!.publicKey : null;
  }

  /**
   * Stores (or re-assigns) a device subscription. The endpoint is unique per browser profile,
   * so a shared device moves to whoever subscribed last and the previous user stops receiving.
   */
  static async upsertSubscription(
    organizationId: string,
    userId: string,
    sub: PushSubscriptionInput,
    userAgent?: string | null,
  ): Promise<void> {
    const now = unixSeconds();
    await dbConfig.query(
      `
      INSERT INTO push_subscriptions (
        organization_id, user_id, endpoint, p256dh, auth, user_agent,
        failure_count, created_date, updated_date
      ) VALUES ($1, $2, $3, $4, $5, $6, 0, $7, $7)
      ON CONFLICT (endpoint) DO UPDATE SET
        organization_id = EXCLUDED.organization_id,
        user_id = EXCLUDED.user_id,
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        user_agent = EXCLUDED.user_agent,
        failure_count = 0,
        updated_date = EXCLUDED.updated_date
      `,
      [
        organizationId,
        userId,
        sub.endpoint,
        sub.keys.p256dh,
        sub.keys.auth,
        userAgent ? truncate(userAgent, 255) : null,
        now,
      ],
    );
  }

  /** Removes a device subscription, but only if it belongs to this user. */
  static async removeSubscription(userId: string, endpoint: string): Promise<void> {
    await dbConfig.query(`DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2`, [
      userId,
      endpoint,
    ]);
  }

  static async countForUser(organizationId: string, userId: string): Promise<number> {
    const rows = (await dbConfig.query(
      `SELECT COUNT(*)::int AS cnt FROM push_subscriptions WHERE organization_id = $1 AND user_id = $2`,
      [organizationId, userId],
    )) as Array<{ cnt: number }>;
    return Number(rows[0]?.cnt ?? 0);
  }

  /**
   * Users who should hear about staff events (punch in/out): ADMINISTRATOR, or a role holding
   * one of ADMIN_EVENT_PERMISSIONS. Inactive users, roles and organizations are excluded.
   */
  static async resolveAdminRecipientUserIds(
    organizationId: string,
    excludeUserId?: string | null,
  ): Promise<string[]> {
    const rows = (await dbConfig.query(
      `
      SELECT DISTINCT u.user_id AS "userId"
      FROM users u
      JOIN organizations o ON o.organization_id = u.organization_id
      JOIN security_roles sr ON sr.security_role_id = u.security_role_id
      LEFT JOIN security_role_permissions srp ON srp.security_role_id = sr.security_role_id
      LEFT JOIN permissions p ON p.permission_id = srp.permission_id
      WHERE u.organization_id = $1
        AND u.is_active = TRUE
        AND o.is_active = TRUE
        AND COALESCE(o.status, 'active') = 'active'
        AND sr.is_active = TRUE
        AND (sr.code = 'ADMINISTRATOR' OR p.code = ANY($2::text[]))
      `,
      [organizationId, ADMIN_EVENT_PERMISSIONS],
    )) as Array<{ userId: string }>;
    return rows.map((r) => r.userId).filter((id) => id && id !== excludeUserId);
  }

  /** Active login(s) linked to a staff member. Empty when the staff has no portal account. */
  static async resolveStaffUserIds(organizationId: string, staffMemberId: string): Promise<string[]> {
    const rows = (await dbConfig.query(
      `
      SELECT u.user_id AS "userId"
      FROM users u
      WHERE u.organization_id = $1 AND u.staff_member_id = $2 AND u.is_active = TRUE
      `,
      [organizationId, staffMemberId],
    )) as Array<{ userId: string }>;
    return rows.map((r) => r.userId);
  }

  /**
   * Sends a push to every registered device of the given users. Never throws: a push problem
   * must never fail the business action that triggered it.
   * Returns how many devices accepted the message.
   */
  static async sendToUsers(
    organizationId: string,
    userIds: string[],
    payload: PushPayload,
    options: { ttlSeconds?: number } = {},
  ): Promise<number> {
    try {
      if (!this.isEnabled()) return 0;
      const ids = Array.from(new Set(userIds.filter(Boolean)));
      if (ids.length === 0) return 0;

      const subs = (await dbConfig.query(
        `
        SELECT
          ps.subscription_id AS "subscriptionId",
          ps.endpoint,
          ps.p256dh,
          ps.auth
        FROM push_subscriptions ps
        JOIN users u ON u.user_id = ps.user_id AND u.organization_id = ps.organization_id
        WHERE ps.organization_id = $1
          AND ps.user_id = ANY($2::uuid[])
          AND u.is_active = TRUE
        `,
        [organizationId, ids],
      )) as SubscriptionRow[];
      if (subs.length === 0) return 0;

      const body = buildPayload(payload);
      let delivered = 0;
      await runWithConcurrency(subs, SEND_CONCURRENCY, async (sub) => {
        const ok = await this.deliver(sub, body, options.ttlSeconds ?? DEFAULT_TTL_SECONDS);
        if (ok) delivered += 1;
      });
      return delivered;
    } catch (err) {
      logger.warn('Push: sendToUsers failed', err instanceof Error ? err.message : err);
      return 0;
    }
  }

  /** Staff event → admins (excluding the actor, so nobody is notified about themselves). */
  static async notifyAdmins(
    organizationId: string,
    payload: PushPayload,
    excludeUserId?: string | null,
  ): Promise<number> {
    try {
      if (!this.isEnabled()) return 0;
      const userIds = await this.resolveAdminRecipientUserIds(organizationId, excludeUserId);
      return await this.sendToUsers(organizationId, userIds, payload);
    } catch (err) {
      logger.warn('Push: notifyAdmins failed', err instanceof Error ? err.message : err);
      return 0;
    }
  }

  private static async deliver(sub: SubscriptionRow, body: string, ttl: number): Promise<boolean> {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        body,
        { TTL: ttl, urgency: 'high', timeout: SEND_TIMEOUT_MS },
      );
      await dbConfig
        .query(
          `UPDATE push_subscriptions SET failure_count = 0, last_success_date = $2 WHERE subscription_id = $1`,
          [sub.subscriptionId, unixSeconds()],
        )
        .catch(() => undefined);
      return true;
    } catch (err) {
      const status = statusOf(err);
      if (status === 404 || status === 410) {
        // Subscription expired or the user revoked permission: it will never work again.
        await dbConfig
          .query(`DELETE FROM push_subscriptions WHERE subscription_id = $1`, [sub.subscriptionId])
          .catch(() => undefined);
      } else {
        // Transient (5xx, 429, network/timeout) or bad keys (400/403): count, and drop when it keeps failing.
        try {
          const bumped = (await dbConfig.query(
            `UPDATE push_subscriptions SET failure_count = failure_count + 1
             WHERE subscription_id = $1 RETURNING failure_count AS "failureCount"`,
            [sub.subscriptionId],
          )) as unknown;
          const rows = Array.isArray(bumped) && Array.isArray(bumped[0]) ? bumped[0] : bumped;
          const count = Number((rows as Array<{ failureCount?: number }>)?.[0]?.failureCount ?? 0);
          if (count >= MAX_FAILURES) {
            await dbConfig.query(`DELETE FROM push_subscriptions WHERE subscription_id = $1`, [
              sub.subscriptionId,
            ]);
          }
        } catch {
          // bookkeeping only
        }
        logger.warn('Push: delivery failed', { status, message: err instanceof Error ? err.message : String(err) });
      }
      return false;
    }
  }
}
