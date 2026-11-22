import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateStaffSparePartsTables1732274400000 implements MigrationInterface {
  name = 'CreateStaffSparePartsTables1732274400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS staff_spare_parts (
        staff_spare_part_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id     UUID NOT NULL,
        staff_member_id     UUID NOT NULL,
        spare_part_id       UUID NOT NULL,
        quantity            INTEGER NOT NULL DEFAULT 0,
        created_date        BIGINT NOT NULL,
        updated_date        BIGINT NOT NULL,
        created_by          UUID,
        updated_by          UUID,

        CONSTRAINT chk_ssp_quantity_non_negative CHECK (quantity >= 0),
        CONSTRAINT fk_ssp_organization FOREIGN KEY (organization_id)
            REFERENCES organizations (organization_id) ON DELETE CASCADE,
        CONSTRAINT fk_ssp_staff_member FOREIGN KEY (staff_member_id)
            REFERENCES staff_members (staff_member_id) ON DELETE CASCADE,
        CONSTRAINT fk_ssp_spare_part FOREIGN KEY (spare_part_id)
            REFERENCES spare_parts (spare_part_id) ON DELETE RESTRICT,
        CONSTRAINT uq_ssp_org_staff_spare UNIQUE (organization_id, staff_member_id, spare_part_id)
      );

      CREATE INDEX IF NOT EXISTS idx_ssp_org_staff ON staff_spare_parts (organization_id, staff_member_id);
      CREATE INDEX IF NOT EXISTS idx_ssp_org_spare ON staff_spare_parts (organization_id, spare_part_id);

      CREATE TABLE IF NOT EXISTS staff_spare_transfers (
        transfer_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL,
        staff_member_id UUID NOT NULL,
        spare_part_id   UUID NOT NULL,
        transfer_type   VARCHAR(30) NOT NULL,
        quantity        INTEGER NOT NULL,
        source_balance  INTEGER NOT NULL,
        target_balance  INTEGER NOT NULL,
        reference_id    UUID,
        notes           TEXT,
        transfer_date   BIGINT NOT NULL,
        created_by      UUID,

        CONSTRAINT chk_sst_quantity_positive CHECK (quantity > 0),
        CONSTRAINT chk_sst_transfer_type CHECK (transfer_type IN ('ISSUE', 'RETURN', 'CONSUME')),
        CONSTRAINT fk_sst_organization FOREIGN KEY (organization_id)
            REFERENCES organizations (organization_id) ON DELETE CASCADE,
        CONSTRAINT fk_sst_staff_member FOREIGN KEY (staff_member_id)
            REFERENCES staff_members (staff_member_id) ON DELETE CASCADE,
        CONSTRAINT fk_sst_spare_part FOREIGN KEY (spare_part_id)
            REFERENCES spare_parts (spare_part_id) ON DELETE RESTRICT
      );

      CREATE INDEX IF NOT EXISTS idx_sst_staff_date ON staff_spare_transfers (organization_id, staff_member_id, transfer_date DESC);
      CREATE INDEX IF NOT EXISTS idx_sst_spare_date ON staff_spare_transfers (organization_id, spare_part_id, transfer_date DESC);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS staff_spare_transfers;
      DROP TABLE IF EXISTS staff_spare_parts;
    `);
  }
}
