import { MigrationInterface, QueryRunner } from 'typeorm';

export class SeedWarrantyTypesAndStockAdjustmentReasons1734700000000 implements MigrationInterface {
  name = 'SeedWarrantyTypesAndStockAdjustmentReasons1734700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO warranty_types (
        organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date
      )
      SELECT
        o.organization_id,
        v.code,
        v.name,
        v.description,
        v.color,
        v.display_order,
        v.is_default,
        TRUE,
        EXTRACT(EPOCH FROM NOW())::BIGINT,
        EXTRACT(EPOCH FROM NOW())::BIGINT
      FROM organizations o
      CROSS JOIN (
        VALUES
          ('WTY001', 'Internal Warranty', 'Company / service center warranty', '#3B82F6', 10, TRUE),
          ('WTY002', 'Manufacturer Warranty', 'OEM / brand warranty', '#10B981', 20, FALSE)
      ) AS v(code, name, description, color, display_order, is_default)
      ON CONFLICT DO NOTHING;
    `);

    await queryRunner.query(`
      INSERT INTO stock_adjustment_reasons (
        organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date
      )
      SELECT
        o.organization_id,
        v.code,
        v.name,
        v.description,
        v.color,
        v.display_order,
        v.is_default,
        TRUE,
        EXTRACT(EPOCH FROM NOW())::BIGINT,
        EXTRACT(EPOCH FROM NOW())::BIGINT
      FROM organizations o
      CROSS JOIN (
        VALUES
          ('SAR001', 'Broken', 'Damaged or broken item', '#EF4444', 10, TRUE),
          ('SAR002', 'Expired', 'Shelf life or validity expired', '#F59E0B', 20, FALSE)
      ) AS v(code, name, description, color, display_order, is_default)
      ON CONFLICT DO NOTHING;
    `);
  }

  public async down(_queryRunner: QueryRunner): Promise<void> {
    // Seeded master defaults are preserved on rollback to avoid breaking referencing records.
  }
}
