-- Extend existing staff_spare_transfers ledger with return condition & idempotency key
ALTER TABLE staff_spare_transfers
  ADD COLUMN IF NOT EXISTS condition VARCHAR(20) DEFAULT 'Good';

ALTER TABLE staff_spare_transfers
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(120);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'staff_spare_transfers'::regclass
      AND conname = 'chk_sst_condition'
  ) THEN
    ALTER TABLE staff_spare_transfers
      ADD CONSTRAINT chk_sst_condition
      CHECK (condition IS NULL OR condition IN ('Good', 'Damaged', 'Defective', 'Scrap'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_sst_org_idempotency
  ON staff_spare_transfers (organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
