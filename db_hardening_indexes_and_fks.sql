-- ===========================================================================
-- Low-Severity DB Hardening: Tenant Indexes & Composite FK
-- 1. P3: Add missing organization_id indexes on sales_return_items & notification_preferences
-- 2. P4: Upgrade product_categories.tax_id FK to composite (organization_id, tax_id)
-- ===========================================================================

CREATE INDEX IF NOT EXISTS idx_sales_return_items_org
  ON sales_return_items (organization_id);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'notification_preferences'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_notification_preferences_org
      ON notification_preferences (organization_id);
  END IF;
END $$;

DO $$
DECLARE
  r RECORD;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_taxes_org_id'
  ) THEN
    FOR r IN (
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON c.conrelid = t.oid
      JOIN pg_class rt ON c.confrelid = rt.oid
      WHERE t.relname = 'product_categories'
        AND rt.relname = 'taxes'
        AND c.contype = 'f'
        AND array_length(c.conkey, 1) = 1
    ) LOOP
      EXECUTE format('ALTER TABLE product_categories DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'fk_product_categories_org_tax'
    ) THEN
      ALTER TABLE product_categories
        ADD CONSTRAINT fk_product_categories_org_tax
        FOREIGN KEY (organization_id, tax_id)
        REFERENCES taxes (organization_id, tax_id)
        ON DELETE SET NULL (tax_id);
    END IF;
  END IF;
END $$;
