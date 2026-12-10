ALTER TABLE organization_invoice_settings
  ADD COLUMN IF NOT EXISTS gst_start_date BIGINT;

CREATE TABLE IF NOT EXISTS gst_filing_bundles (
  bundle_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
  bundle_code VARCHAR(60) NOT NULL,
  title VARCHAR(180) NOT NULL,
  segment VARCHAR(20) NOT NULL DEFAULT 'B2C',
  return_period VARCHAR(10) NOT NULL,
  filing_status VARCHAR(20) NOT NULL DEFAULT 'Filed',
  filing_date BIGINT,
  arn_reference VARCHAR(120),
  notes TEXT,
  invoice_count INT NOT NULL DEFAULT 0,
  taxable_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  cgst_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  sgst_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  igst_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  grand_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  created_date BIGINT NOT NULL,
  updated_date BIGINT NOT NULL,
  created_by UUID,
  updated_by UUID,
  CONSTRAINT uq_gst_filing_bundles_org_code UNIQUE (organization_id, bundle_code)
);

CREATE INDEX IF NOT EXISTS idx_gst_filing_bundles_org_period
  ON gst_filing_bundles (organization_id, return_period);

CREATE INDEX IF NOT EXISTS idx_gst_filing_bundles_org_status
  ON gst_filing_bundles (organization_id, filing_status);

CREATE TABLE IF NOT EXISTS gst_filing_bundle_items (
  bundle_item_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
  bundle_id UUID NOT NULL REFERENCES gst_filing_bundles(bundle_id) ON DELETE CASCADE,
  sales_order_id UUID NOT NULL REFERENCES sales_orders(sales_order_id) ON DELETE CASCADE,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  created_date BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gst_bundle_items_bundle
  ON gst_filing_bundle_items (organization_id, bundle_id);

CREATE INDEX IF NOT EXISTS idx_gst_bundle_items_order
  ON gst_filing_bundle_items (organization_id, sales_order_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_gst_bundle_items_active_order
  ON gst_filing_bundle_items (organization_id, sales_order_id)
  WHERE is_deleted = FALSE;
