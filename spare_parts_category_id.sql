-- Add category_id to spare_parts (nullable for existing rows; required by API on new creates)
ALTER TABLE spare_parts
  ADD COLUMN IF NOT EXISTS category_id UUID NULL
  REFERENCES product_categories (product_category_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_spare_parts_category
  ON spare_parts (organization_id, category_id)
  WHERE category_id IS NOT NULL;
