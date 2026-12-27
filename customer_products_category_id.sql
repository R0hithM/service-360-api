-- Add nullable category_id column to customer_products for manually registered existing products
ALTER TABLE customer_products
  ADD COLUMN IF NOT EXISTS category_id UUID NULL;

-- Ensure FK constraint exists on both fresh and existing databases without duplicating it
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_customer_products_category'
      AND conrelid = 'customer_products'::regclass
  ) THEN
    ALTER TABLE customer_products
      ADD CONSTRAINT fk_customer_products_category
      FOREIGN KEY (category_id)
      REFERENCES product_categories (product_category_id)
      ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_customer_products_category
  ON customer_products (organization_id, category_id)
  WHERE category_id IS NOT NULL;
