import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPushNotificationsTables1734600000000 implements MigrationInterface {
  name = 'AddPushNotificationsTables1734600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
          subscription_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id                  UUID         NOT NULL,
          organization_id          UUID,
          principal_type           VARCHAR(20)  NOT NULL DEFAULT 'erp_user',
          subscription_endpoint    TEXT         NOT NULL,
          p256dh_key               TEXT         NOT NULL,
          auth_key                 TEXT         NOT NULL,
          device_type              VARCHAR(40),
          browser_name             VARCHAR(80),
          platform                 VARCHAR(80),
          installed_pwa            BOOLEAN      NOT NULL DEFAULT FALSE,
          notification_permission  VARCHAR(20)  NOT NULL DEFAULT 'granted',
          is_active                BOOLEAN      NOT NULL DEFAULT TRUE,
          last_successful_delivery BIGINT,
          last_error               TEXT,
          created_date             BIGINT       NOT NULL,
          updated_date             BIGINT       NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS uq_push_subscriptions_user_endpoint
          ON push_subscriptions (user_id, subscription_endpoint);

      CREATE INDEX IF NOT EXISTS idx_push_subscriptions_org_active
          ON push_subscriptions (organization_id, is_active);

      CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_active
          ON push_subscriptions (user_id, is_active);

      CREATE TABLE IF NOT EXISTS notification_preferences (
          preference_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id          UUID         NOT NULL,
          organization_id  UUID,
          push_enabled     BOOLEAN      NOT NULL DEFAULT TRUE,
          customer_alerts  BOOLEAN      NOT NULL DEFAULT TRUE,
          purchase_alerts  BOOLEAN      NOT NULL DEFAULT TRUE,
          sales_alerts     BOOLEAN      NOT NULL DEFAULT TRUE,
          payment_alerts   BOOLEAN      NOT NULL DEFAULT TRUE,
          inventory_alerts BOOLEAN      NOT NULL DEFAULT TRUE,
          service_alerts   BOOLEAN      NOT NULL DEFAULT TRUE,
          system_alerts    BOOLEAN      NOT NULL DEFAULT TRUE,
          created_date     BIGINT       NOT NULL,
          updated_date     BIGINT       NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_preferences_user
          ON notification_preferences (user_id);

      CREATE TABLE IF NOT EXISTS push_delivery_logs (
          delivery_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          subscription_id  UUID,
          user_id          UUID         NOT NULL,
          organization_id  UUID,
          event_category   VARCHAR(40)  NOT NULL,
          event_type       VARCHAR(60)  NOT NULL,
          status           VARCHAR(20)  NOT NULL,
          http_status      INT,
          error_message    TEXT,
          attempt_count    INT          NOT NULL DEFAULT 1,
          created_date     BIGINT       NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_push_delivery_logs_org_created
          ON push_delivery_logs (organization_id, created_date DESC);

      CREATE INDEX IF NOT EXISTS idx_push_delivery_logs_user_created
          ON push_delivery_logs (user_id, created_date DESC);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS push_delivery_logs;
      DROP TABLE IF EXISTS notification_preferences;
      DROP TABLE IF EXISTS push_subscriptions;
    `);
  }
}
