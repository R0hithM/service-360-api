-- Add optional default GST (tax_id) reference to product_categories
-- Mirrors hsn so selecting a category in Inventory Products or Spare Parts
-- auto-fills both HSN and GST (user can still override before saving).
ALTER TABLE product_categories
  ADD COLUMN IF NOT EXISTS tax_id UUID NULL
    REFERENCES taxes (tax_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_product_categories_tax
  ON product_categories (organization_id, tax_id);
