ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS remark_recycle_days INTEGER NOT NULL DEFAULT 10;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_organizations_remark_recycle_days'
  ) THEN
    ALTER TABLE organizations
      ADD CONSTRAINT chk_organizations_remark_recycle_days
      CHECK (remark_recycle_days BETWEEN 1 AND 365);
  END IF;
END $$;
