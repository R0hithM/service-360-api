-- ===========================================================================
-- Product Category, Revenue Stream & Day-Wise Reporting Schema Readiness
-- (Option A + Safe Independent Historical Backfill)
--
-- Canonical revenue_stream values:
--   'service' | 'product_sale' | 'spare_part' | 'amc' | 'warranty' | 'mixed'
-- ===========================================================================

-- 1. Line-level category snapshot on sales_order_items (handles mixed multi-category sales)
ALTER TABLE sales_order_items
  ADD COLUMN IF NOT EXISTS product_category_id UUID NULL
    REFERENCES product_categories (product_category_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_soi_org_category_type
  ON sales_order_items (organization_id, product_category_id, item_type);

-- 2. Stream, category & service_type snapshot on invoices (fast 1-join day-wise & stream reports)
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS revenue_stream VARCHAR(30) NULL,
  ADD COLUMN IF NOT EXISTS product_category_id UUID NULL
    REFERENCES product_categories (product_category_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS service_type VARCHAR(30) NULL;

CREATE INDEX IF NOT EXISTS idx_invoices_org_stream_cat_date
  ON invoices (organization_id, revenue_stream, product_category_id, invoice_date DESC)
  WHERE is_deleted = FALSE;

-- 3. Stream & category snapshot on due_payments (instant category-wise due counts & aging)
ALTER TABLE due_payments
  ADD COLUMN IF NOT EXISTS revenue_stream VARCHAR(30) NULL,
  ADD COLUMN IF NOT EXISTS product_category_id UUID NULL
    REFERENCES product_categories (product_category_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_due_payments_org_cat_status_due
  ON due_payments (organization_id, product_category_id, status, due_date)
  WHERE is_deleted = FALSE;

-- ===========================================================================
-- Safe Idempotent Historical Backfill
-- Each step is isolated so a backfill error never rolls back the ALTER TABLEs above.
-- ===========================================================================
DO $$
BEGIN
  -- A. Backfill sales_order_items.product_category_id from products / spare_parts
  BEGIN
    UPDATE sales_order_items soi
    SET product_category_id = p.category_id
    FROM products p
    WHERE soi.product_category_id IS NULL
      AND soi.product_id IS NOT NULL
      AND p.product_id = soi.product_id
      AND p.organization_id = soi.organization_id
      AND p.category_id IS NOT NULL;

    UPDATE sales_order_items soi
    SET product_category_id = sp.category_id
    FROM spare_parts sp
    WHERE soi.product_category_id IS NULL
      AND soi.spare_part_id IS NOT NULL
      AND sp.spare_part_id = soi.spare_part_id
      AND sp.organization_id = soi.organization_id
      AND sp.category_id IS NOT NULL;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Backfill A (sales_order_items.product_category_id) skipped: %', SQLERRM;
  END;

  -- B. Backfill customer_service_requests.product_category_id from customer_products / products
  BEGIN
    UPDATE customer_service_requests csr
    SET product_category_id = COALESCE(cp.category_id, p.category_id)
    FROM customer_products cp
    LEFT JOIN products p ON p.product_id = cp.product_id AND p.organization_id = cp.organization_id
    WHERE csr.product_category_id IS NULL
      AND csr.customer_product_id IS NOT NULL
      AND cp.customer_product_id = csr.customer_product_id
      AND cp.organization_id = csr.organization_id
      AND COALESCE(cp.category_id, p.category_id) IS NOT NULL;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Backfill B (customer_service_requests.product_category_id) skipped: %', SQLERRM;
  END;

  -- C. Backfill service invoices (revenue_stream, product_category_id, service_type)
  BEGIN
    UPDATE invoices inv
    SET revenue_stream = 'service',
        product_category_id = COALESCE(inv.product_category_id, csr.product_category_id),
        service_type = COALESCE(inv.service_type, csr.service_type)
    FROM customer_service_requests csr
    WHERE inv.source_type IN ('service_booking', 'service_closure', 'service_request')
      AND inv.source_id = csr.service_request_id::text
      AND inv.organization_id = csr.organization_id
      AND (inv.revenue_stream IS NULL OR inv.service_type IS NULL OR inv.product_category_id IS NULL);
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Backfill C (service invoices) skipped: %', SQLERRM;
  END;

  -- D. Backfill sales_order invoices using Option A (mixed if >1 item type or >1 category)
  BEGIN
    WITH so_rollup AS (
      SELECT
        soi.organization_id,
        soi.sales_order_id,
        COUNT(DISTINCT soi.item_type) AS type_count,
        MIN(soi.item_type) AS single_type,
        COUNT(DISTINCT soi.product_category_id) FILTER (WHERE soi.product_category_id IS NOT NULL) AS cat_count,
        MIN(soi.product_category_id::text) FILTER (WHERE soi.product_category_id IS NOT NULL)::uuid AS single_cat
      FROM sales_order_items soi
      GROUP BY soi.organization_id, soi.sales_order_id
    )
    UPDATE invoices inv
    SET revenue_stream = CASE
          WHEN r.cat_count > 1 OR r.type_count > 1 THEN 'mixed'
          WHEN r.single_type = 'product' THEN 'product_sale'
          WHEN r.single_type = 'spare_part' THEN 'spare_part'
          WHEN r.single_type = 'service' THEN 'service'
          ELSE 'mixed'
        END,
        product_category_id = CASE
          WHEN r.cat_count = 1 THEN r.single_cat
          ELSE NULL
        END
    FROM sales_orders so
    JOIN so_rollup r
      ON r.organization_id = so.organization_id
     AND r.sales_order_id = so.sales_order_id
    WHERE inv.revenue_stream IS NULL
      AND inv.organization_id = so.organization_id
      AND inv.source_type IN ('sales_order', 'sales_billing', 'direct_sale')
      AND (inv.source_id = so.sales_order_id::text OR inv.invoice_number = so.code);
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Backfill D (sales_order invoices) skipped: %', SQLERRM;
  END;

  -- E. Backfill remaining AMC / Warranty / Service invoices by invoice_category
  BEGIN
    UPDATE invoices
    SET revenue_stream = CASE
          WHEN LOWER(COALESCE(invoice_category, '')) LIKE '%amc%' THEN 'amc'
          WHEN LOWER(COALESCE(invoice_category, '')) LIKE '%warranty%' THEN 'warranty'
          WHEN LOWER(COALESCE(invoice_category, '')) LIKE '%service%' THEN 'service'
          WHEN LOWER(COALESCE(invoice_category, '')) LIKE '%spare%' THEN 'spare_part'
          ELSE 'product_sale'
        END
    WHERE revenue_stream IS NULL;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Backfill E (remaining invoices) skipped: %', SQLERRM;
  END;

  -- F. Backfill due_payments from their linked invoices
  BEGIN
    UPDATE due_payments dp
    SET revenue_stream = COALESCE(dp.revenue_stream, inv.revenue_stream),
        product_category_id = COALESCE(dp.product_category_id, inv.product_category_id)
    FROM invoices inv
    WHERE dp.invoice_id = inv.invoice_id
      AND dp.organization_id = inv.organization_id
      AND (dp.revenue_stream IS NULL OR (dp.product_category_id IS NULL AND inv.product_category_id IS NOT NULL));
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Backfill F (due_payments) skipped: %', SQLERRM;
  END;
END $$;
