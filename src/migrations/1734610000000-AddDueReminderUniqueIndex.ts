import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDueReminderUniqueIndex1734610000000 implements MigrationInterface {
  name = 'AddDueReminderUniqueIndex1734610000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_notifications_due_reminder_daily
          ON admin_notifications (organization_id, reference_id)
          WHERE event_type = 'due_payment_reminder' AND reference_id IS NOT NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS uq_admin_notifications_due_reminder_daily;
    `);
  }
}
