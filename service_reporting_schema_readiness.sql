-- ===========================================================================
-- Service Reporting & Spare Part Tax/Coverage Snapshot Schema Readiness
-- Enables fast SQL GROUP BY reporting across:
--   • Product-category-wise Service Calls & Payments (Existing + Guest)
--   • AMC vs Warranty vs Paid call counts & free worth given
--   • Covered vs chargeable spare parts & GST snapshots
-- ===========================================================================

-- 1. First-class product category on customer_service_requests (eliminates Guest regex parsing)
ALTER TABLE customer_service_requests
  ADD COLUMN IF NOT EXISTS product_category_id UUID NULL
    REFERENCES product_categories (product_category_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_csr_org_category_type_date
  ON customer_service_requests (organization_id, product_category_id, service_type, scheduled_date)
  WHERE is_deleted = FALSE;

-- 2. Structured coverage & tax snapshot on customer_spare_parts (eliminates free-text parsing)
ALTER TABLE customer_spare_parts
  ADD COLUMN IF NOT EXISTS is_covered BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS coverage_type VARCHAR(30) NULL,
  ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(20) NULL;

CREATE INDEX IF NOT EXISTS idx_csp_org_sr_covered
  ON customer_spare_parts (organization_id, service_request_id, is_covered)
  WHERE is_deleted = FALSE;
