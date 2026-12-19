import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddActiveEndpointUniqueIndex1734620000000 implements MigrationInterface {
  name = 'AddActiveEndpointUniqueIndex1734620000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      WITH ranked AS (
        SELECT
          subscription_id,
          ROW_NUMBER() OVER (
            PARTITION BY subscription_endpoint
            ORDER BY updated_date DESC, created_date DESC
          ) AS rn
        FROM push_subscriptions
        WHERE is_active = TRUE
      )
      UPDATE push_subscriptions ps
      SET is_active = FALSE
      FROM ranked r
      WHERE ps.subscription_id = r.subscription_id AND r.rn > 1;

      CREATE UNIQUE INDEX IF NOT EXISTS uq_push_subscriptions_active_endpoint
          ON push_subscriptions (subscription_endpoint)
          WHERE is_active = TRUE;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS uq_push_subscriptions_active_endpoint;
    `);
  }
}
