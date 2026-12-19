import webpush from 'web-push';
import { dbConfig } from '../../config/db';
import { env, isTest } from '../../config/env';
import { unixSeconds } from '../../utils/unix-time';

export type PushCategoryKey =
  | 'customer_alerts'
  | 'purchase_alerts'
  | 'sales_alerts'
  | 'payment_alerts'
  | 'inventory_alerts'
  | 'service_alerts'
  | 'system_alerts';

export interface PushNotificationPayload {
  title: string;
  body: string;
  category: PushCategoryKey;
  eventType: string;
  url: string;
  tag?: string;
}

export interface UpsertSubscriptionInput {
  userId: string;
  organizationId: string | null;
  principalType: 'erp_user' | 'super_admin';
  endpoint: string;
  p256dh: string;
  auth: string;
  deviceType?: string | null;
  browserName?: string | null;
  platform?: string | null;
  installedPwa?: boolean;
  notificationPermission?: string;
}

export interface NotificationPreferencesDto {
  pushEnabled: boolean;
  customerAlerts: boolean;
  purchaseAlerts: boolean;
  salesAlerts: boolean;
  paymentAlerts: boolean;
  inventoryAlerts: boolean;
  serviceAlerts: boolean;
  systemAlerts: boolean;
}

const DEFAULT_PREFS: NotificationPreferencesDto = {
  pushEnabled: true,
  customerAlerts: true,
  purchaseAlerts: true,
  salesAlerts: true,
  paymentAlerts: true,
  inventoryAlerts: true,
  serviceAlerts: true,
  systemAlerts: true,
};

const CATEGORY_TO_FIELD: Record<PushCategoryKey, keyof NotificationPreferencesDto> = {
  customer_alerts: 'customerAlerts',
  purchase_alerts: 'purchaseAlerts',
  sales_alerts: 'salesAlerts',
  payment_alerts: 'paymentAlerts',
  inventory_alerts: 'inventoryAlerts',
  service_alerts: 'serviceAlerts',
  system_alerts: 'systemAlerts',
};

let vapidConfigured = false;

function ensureVapidConfigured(): boolean {
  if (vapidConfigured) return true;
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return false;
  }
  try {
    webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    vapidConfigured = true;
    return true;
  } catch (err) {
    console.warn('[WebPushService] Invalid VAPID configuration:', err instanceof Error ? err.message : err);
    return false;
  }
}

export function resetVapidConfigurationForTest(): void {
  vapidConfigured = false;
}

const MAX_RETRIES = 3;
const BASE_RETRY_MS = 1500;

export class WebPushService {
  static transportSend: typeof webpush.sendNotification = (sub, payload, options) =>
    webpush.sendNotification(sub, payload, options);

  static isConfigured(): boolean {
    return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
  }

  static getVapidPublicKey(): string | null {
    return env.VAPID_PUBLIC_KEY ?? null;
  }

  static async upsertSubscription(input: UpsertSubscriptionInput): Promise<{ subscriptionId: string }> {
    const now = unixSeconds();
    return dbConfig.transaction(async (manager) => {
      // Prevent cross-user leakage atomically under uq_push_subscriptions_active_endpoint
      await manager.query(
        `
        UPDATE push_subscriptions
        SET is_active = FALSE, updated_date = $1
        WHERE subscription_endpoint = $2 AND user_id <> $3 AND is_active = TRUE
        `,
        [now, input.endpoint, input.userId],
      );

      const rows = (await manager.query(
        `
        INSERT INTO push_subscriptions (
          user_id, organization_id, principal_type, subscription_endpoint,
          p256dh_key, auth_key, device_type, browser_name, platform,
          installed_pwa, notification_permission, is_active, created_date, updated_date
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, TRUE, $12, $12
        )
        ON CONFLICT (user_id, subscription_endpoint) DO UPDATE SET
          organization_id = EXCLUDED.organization_id,
          principal_type = EXCLUDED.principal_type,
          p256dh_key = EXCLUDED.p256dh_key,
          auth_key = EXCLUDED.auth_key,
          device_type = EXCLUDED.device_type,
          browser_name = EXCLUDED.browser_name,
          platform = EXCLUDED.platform,
          installed_pwa = EXCLUDED.installed_pwa,
          notification_permission = EXCLUDED.notification_permission,
          is_active = TRUE,
          last_error = NULL,
          updated_date = EXCLUDED.updated_date
        RETURNING subscription_id AS "subscriptionId"
        `,
        [
          input.userId,
          input.organizationId,
          input.principalType,
          input.endpoint,
          input.p256dh,
          input.auth,
          input.deviceType ?? null,
          input.browserName ?? null,
          input.platform ?? null,
          Boolean(input.installedPwa),
          input.notificationPermission ?? 'granted',
          now,
        ],
      )) as Array<{ subscriptionId: string }>;

      const flat = Array.isArray(rows[0])
        ? (rows[0] as unknown as Array<{ subscriptionId: string }>)
        : rows;
      return { subscriptionId: String(flat[0]?.subscriptionId || '') };
    });
  }

  static async unsubscribeDevice(userId: string, endpoint?: string | null): Promise<void> {
    const now = unixSeconds();
    if (endpoint) {
      await dbConfig.query(
        `
        UPDATE push_subscriptions
        SET is_active = FALSE, updated_date = $1
        WHERE user_id = $2 AND subscription_endpoint = $3
        `,
        [now, userId, endpoint],
      );
      return;
    }
    await dbConfig.query(
      `
      UPDATE push_subscriptions
      SET is_active = FALSE, updated_date = $1
      WHERE user_id = $2
      `,
      [now, userId],
    );
  }

  static async getPreferences(userId: string): Promise<NotificationPreferencesDto> {
    const rows = (await dbConfig.query(
      `
      SELECT
        push_enabled AS "pushEnabled",
        customer_alerts AS "customerAlerts",
        purchase_alerts AS "purchaseAlerts",
        sales_alerts AS "salesAlerts",
        payment_alerts AS "paymentAlerts",
        inventory_alerts AS "inventoryAlerts",
        service_alerts AS "serviceAlerts",
        system_alerts AS "systemAlerts"
      FROM notification_preferences
      WHERE user_id = $1
      LIMIT 1
      `,
      [userId],
    )) as Array<NotificationPreferencesDto>;
    return rows[0] ?? { ...DEFAULT_PREFS };
  }

  static async updatePreferences(
    userId: string,
    organizationId: string | null,
    patch: Partial<NotificationPreferencesDto>,
  ): Promise<NotificationPreferencesDto> {
    const existing = await this.getPreferences(userId);
    const merged: NotificationPreferencesDto = {
      pushEnabled: patch.pushEnabled ?? existing.pushEnabled,
      customerAlerts: patch.customerAlerts ?? existing.customerAlerts,
      purchaseAlerts: patch.purchaseAlerts ?? existing.purchaseAlerts,
      salesAlerts: patch.salesAlerts ?? existing.salesAlerts,
      paymentAlerts: patch.paymentAlerts ?? existing.paymentAlerts,
      inventoryAlerts: patch.inventoryAlerts ?? existing.inventoryAlerts,
      serviceAlerts: patch.serviceAlerts ?? existing.serviceAlerts,
      systemAlerts: patch.systemAlerts ?? existing.systemAlerts,
    };
    const now = unixSeconds();

    await dbConfig.query(
      `
      INSERT INTO notification_preferences (
        user_id, organization_id, push_enabled,
        customer_alerts, purchase_alerts, sales_alerts,
        payment_alerts, inventory_alerts, service_alerts, system_alerts,
        created_date, updated_date
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
      ON CONFLICT (user_id) DO UPDATE SET
        organization_id = COALESCE(EXCLUDED.organization_id, notification_preferences.organization_id),
        push_enabled = EXCLUDED.push_enabled,
        customer_alerts = EXCLUDED.customer_alerts,
        purchase_alerts = EXCLUDED.purchase_alerts,
        sales_alerts = EXCLUDED.sales_alerts,
        payment_alerts = EXCLUDED.payment_alerts,
        inventory_alerts = EXCLUDED.inventory_alerts,
        service_alerts = EXCLUDED.service_alerts,
        system_alerts = EXCLUDED.system_alerts,
        updated_date = EXCLUDED.updated_date
      `,
      [
        userId,
        organizationId,
        merged.pushEnabled,
        merged.customerAlerts,
        merged.purchaseAlerts,
        merged.salesAlerts,
        merged.paymentAlerts,
        merged.inventoryAlerts,
        merged.serviceAlerts,
        merged.systemAlerts,
        now,
      ],
    );

    return merged;
  }

  static async getStatus(userId: string) {
    const [devices, preferences] = await Promise.all([
      dbConfig.query(
        `
        SELECT
          subscription_id AS id,
          subscription_endpoint AS endpoint,
          device_type AS "deviceType",
          browser_name AS "browserName",
          platform,
          installed_pwa AS "installedPwa",
          last_successful_delivery AS "lastSuccessfulDelivery",
          updated_date AS "updatedAt"
        FROM push_subscriptions
        WHERE user_id = $1 AND is_active = TRUE
        ORDER BY updated_date DESC
        `,
        [userId],
      ) as Promise<Array<Record<string, unknown>>>,
      this.getPreferences(userId),
    ]);

    return {
      configured: this.isConfigured(),
      vapidPublicKey: this.getVapidPublicKey(),
      activeDeviceCount: devices.length,
      devices: devices.map((d) => ({
        ...d,
        lastSuccessfulDelivery: d.lastSuccessfulDelivery ? Number(d.lastSuccessfulDelivery) : null,
        updatedAt: Number(d.updatedAt || 0),
      })),
      preferences,
    };
  }

  /**
   * Non-blocking enqueue to deliver background Web Push notifications to specific users.
   */
  static async dispatchToUsers(
    userIds: string[],
    organizationId: string | null,
    payload: PushNotificationPayload,
  ): Promise<void> {
    if (!dbConfig.isInitialized || userIds.length === 0) return;
    if (!ensureVapidConfigured()) return;

    const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
    if (uniqueIds.length === 0) return;

    try {
      const subs = (await dbConfig.query(
        `
        SELECT
          ps.subscription_id AS "subscriptionId",
          ps.user_id AS "userId",
          ps.organization_id AS "organizationId",
          ps.subscription_endpoint AS endpoint,
          ps.p256dh_key AS p256dh,
          ps.auth_key AS auth,
          COALESCE(np.push_enabled, TRUE) AS "pushEnabled",
          COALESCE(np.customer_alerts, TRUE) AS "customerAlerts",
          COALESCE(np.purchase_alerts, TRUE) AS "purchaseAlerts",
          COALESCE(np.sales_alerts, TRUE) AS "salesAlerts",
          COALESCE(np.payment_alerts, TRUE) AS "paymentAlerts",
          COALESCE(np.inventory_alerts, TRUE) AS "inventoryAlerts",
          COALESCE(np.service_alerts, TRUE) AS "serviceAlerts",
          COALESCE(np.system_alerts, TRUE) AS "systemAlerts"
        FROM push_subscriptions ps
        LEFT JOIN notification_preferences np ON np.user_id = ps.user_id
        WHERE ps.user_id = ANY($1::uuid[])
          AND ps.is_active = TRUE
          AND ($2::uuid IS NULL OR ps.organization_id = $2)
        `,
        [uniqueIds, organizationId],
      )) as Array<
        {
          subscriptionId: string;
          userId: string;
          organizationId: string | null;
          endpoint: string;
          p256dh: string;
          auth: string;
        } & NotificationPreferencesDto
      >;

      const prefKey = CATEGORY_TO_FIELD[payload.category];
      const eligible = subs.filter((s) => s.pushEnabled && s[prefKey]);
      if (eligible.length === 0) return;

      const serializedPayload = JSON.stringify({
        title: payload.title,
        body: payload.body,
        category: payload.category,
        eventType: payload.eventType,
        url: payload.url,
        tag: payload.tag || `${payload.eventType}:${Date.now()}`,
      });

      if (isTest() || Boolean(process.env.NODE_TEST_CONTEXT)) {
        await Promise.all(eligible.map((sub) => this.deliverWithRetry(sub, serializedPayload, payload)));
        return;
      }

      // Dispatch asynchronously so business transactions never block on push network I/O
      setImmediate(() => {
        void Promise.all(eligible.map((sub) => this.deliverWithRetry(sub, serializedPayload, payload)));
      });
    } catch (err) {
      console.warn('[WebPushService.dispatchToUsers] non-fatal error:', err);
    }
  }

  /**
   * Dispatches to all active users in an organization holding any of `permissionCodes`
   * (or the permanent `ADMINISTRATOR` role).
   */
  static async dispatchToOrgPermission(
    organizationId: string,
    permissionCodes: string[],
    payload: PushNotificationPayload,
  ): Promise<void> {
    if (!dbConfig.isInitialized || !organizationId) return;
    try {
      const rows = (await dbConfig.query(
        `
        SELECT DISTINCT u.user_id AS "userId"
        FROM users u
        JOIN security_roles sr ON sr.security_role_id = u.security_role_id
        LEFT JOIN security_role_permissions srp ON srp.security_role_id = sr.security_role_id
        LEFT JOIN permissions p ON p.permission_id = srp.permission_id
        WHERE u.organization_id = $1
          AND u.is_active = TRUE
          AND sr.is_active = TRUE
          AND (
            sr.code = 'ADMINISTRATOR'
            OR p.code = ANY($2::text[])
          )
        `,
        [organizationId, permissionCodes],
      )) as Array<{ userId: string }>;

      const userIds = rows.map((r) => r.userId);
      await this.dispatchToUsers(userIds, organizationId, payload);
    } catch (err) {
      console.warn('[WebPushService.dispatchToOrgPermission] non-fatal error:', err);
    }
  }

  /**
   * Dispatches directly to the user account linked to a Field Staff / Technician.
   */
  static async dispatchToStaffMember(
    organizationId: string,
    staffMemberId: string,
    payload: PushNotificationPayload,
  ): Promise<void> {
    if (!dbConfig.isInitialized || !organizationId || !staffMemberId) return;
    try {
      const rows = (await dbConfig.query(
        `
        SELECT user_id AS "userId"
        FROM users
        WHERE organization_id = $1
          AND staff_member_id = $2
          AND is_active = TRUE
        LIMIT 5
        `,
        [organizationId, staffMemberId],
      )) as Array<{ userId: string }>;

      const userIds = rows.map((r) => r.userId);
      await this.dispatchToUsers(userIds, organizationId, payload);
    } catch (err) {
      console.warn('[WebPushService.dispatchToStaffMember] non-fatal error:', err);
    }
  }

  /**
   * Dispatches to all active Super Admin devices.
   */
  static async dispatchToSuperAdmins(payload: PushNotificationPayload): Promise<void> {
    if (!dbConfig.isInitialized) return;
    try {
      const rows = (await dbConfig.query(
        `
        SELECT DISTINCT user_id AS "userId"
        FROM push_subscriptions
        WHERE principal_type = 'super_admin' AND is_active = TRUE
        `,
      )) as Array<{ userId: string }>;

      const userIds = rows.map((r) => r.userId);
      await this.dispatchToUsers(userIds, null, payload);
    } catch (err) {
      console.warn('[WebPushService.dispatchToSuperAdmins] non-fatal error:', err);
    }
  }

  private static async deliverWithRetry(
    sub: {
      subscriptionId: string;
      userId: string;
      organizationId: string | null;
      endpoint: string;
      p256dh: string;
      auth: string;
    },
    serializedPayload: string,
    meta: PushNotificationPayload,
  ): Promise<void> {
    let attempt = 0;
    let lastStatus: number | null = null;
    let lastError: string | null = null;

    while (attempt < MAX_RETRIES) {
      attempt += 1;
      try {
        await WebPushService.transportSend(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          serializedPayload,
          { TTL: 86_400 },
        );

        // Transport succeeded — never retry transportSend if post-delivery bookkeeping fails
        const now = unixSeconds();
        try {
          await Promise.all([
            dbConfig.query(
              `UPDATE push_subscriptions SET last_successful_delivery = $1, last_error = NULL, updated_date = $1 WHERE subscription_id = $2`,
              [now, sub.subscriptionId],
            ),
            dbConfig.query(
              `
              INSERT INTO push_delivery_logs (
                subscription_id, user_id, organization_id, event_category,
                event_type, status, http_status, attempt_count, created_date
              ) VALUES ($1, $2, $3, $4, $5, 'sent', 201, $6, $7)
              `,
              [
                sub.subscriptionId,
                sub.userId,
                sub.organizationId,
                meta.category,
                meta.eventType,
                attempt,
                now,
              ],
            ),
          ]);
        } catch (bookkeepingErr) {
          console.warn(
            '[WebPushService.deliverWithRetry] post-delivery bookkeeping failed:',
            bookkeepingErr instanceof Error ? bookkeepingErr.message : bookkeepingErr,
          );
        }
        return;
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : null;
        lastStatus = Number.isFinite(statusCode) ? statusCode : null;
        lastError = err instanceof Error ? err.message : String(err);

        // 404 or 410 means the browser subscription has expired or been revoked — deactivate immediately
        if (lastStatus === 404 || lastStatus === 410) {
          const now = unixSeconds();
          try {
            await Promise.all([
              dbConfig.query(
                `UPDATE push_subscriptions SET is_active = FALSE, last_error = $1, updated_date = $2 WHERE subscription_id = $3`,
                [`Endpoint expired (${lastStatus})`, now, sub.subscriptionId],
              ),
              dbConfig.query(
                `
                INSERT INTO push_delivery_logs (
                  subscription_id, user_id, organization_id, event_category,
                  event_type, status, http_status, error_message, attempt_count, created_date
                ) VALUES ($1, $2, $3, $4, $5, 'expired', $6, $7, $8, $9)
                `,
                [
                  sub.subscriptionId,
                  sub.userId,
                  sub.organizationId,
                  meta.category,
                  meta.eventType,
                  lastStatus,
                  lastError,
                  attempt,
                  now,
                ],
              ),
            ]);
          } catch (bookkeepingErr) {
            console.warn(
              '[WebPushService.deliverWithRetry] expired-endpoint bookkeeping failed:',
              bookkeepingErr instanceof Error ? bookkeepingErr.message : bookkeepingErr,
            );
          }
          return;
        }

        if (attempt < MAX_RETRIES) {
          await new Promise((resolve) => setTimeout(resolve, BASE_RETRY_MS * attempt));
        }
      }
    }

    const now = unixSeconds();
    try {
      await Promise.all([
        dbConfig.query(
          `UPDATE push_subscriptions SET last_error = $1, updated_date = $2 WHERE subscription_id = $3`,
          [lastError, now, sub.subscriptionId],
        ),
        dbConfig.query(
          `
          INSERT INTO push_delivery_logs (
            subscription_id, user_id, organization_id, event_category,
            event_type, status, http_status, error_message, attempt_count, created_date
          ) VALUES ($1, $2, $3, $4, $5, 'failed', $6, $7, $8, $9)
          `,
          [
            sub.subscriptionId,
            sub.userId,
            sub.organizationId,
            meta.category,
            meta.eventType,
            lastStatus,
            lastError,
            attempt,
            now,
          ],
        ),
      ]);
    } catch (bookkeepingErr) {
      console.warn(
        '[WebPushService.deliverWithRetry] failed-delivery bookkeeping failed:',
        bookkeepingErr instanceof Error ? bookkeepingErr.message : bookkeepingErr,
      );
    }
  }
}
