CREATE TABLE IF NOT EXISTS organization_invoice_settings (
  setting_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL UNIQUE REFERENCES organizations (organization_id) ON DELETE CASCADE,
  selected_template_name VARCHAR(64) NOT NULL DEFAULT 'professional-corporate',
  selected_template_version VARCHAR(32) NOT NULL DEFAULT '1.0.0',
  sales_template_name VARCHAR(64) NOT NULL DEFAULT 'professional-corporate',
  quotation_template_name VARCHAR(64) NOT NULL DEFAULT 'professional-corporate',
  purchase_template_name VARCHAR(64) NOT NULL DEFAULT 'professional-corporate',
  service_template_name VARCHAR(64) NOT NULL DEFAULT 'service-classic',
  invoice_prefix VARCHAR(32) NOT NULL DEFAULT 'INV-',
  default_gst_rate VARCHAR(16) NOT NULL DEFAULT '',
  state_code VARCHAR(16),
  gst_start_date BIGINT,
  company_tagline VARCHAR(255),
  logo_url TEXT,
  show_logo_on_invoice BOOLEAN NOT NULL DEFAULT TRUE,
  logo_height INTEGER NOT NULL DEFAULT 44,
  show_bank_details_on_invoice BOOLEAN NOT NULL DEFAULT TRUE,
  payment_display_mode VARCHAR(32) NOT NULL DEFAULT 'both',
  upi_qr_source_type VARCHAR(32) NOT NULL DEFAULT 'auto_generated',
  custom_upi_qr_url TEXT,
  upi_id VARCHAR(120),
  upi_payee_name VARCHAR(160),
  bank_name VARCHAR(160),
  account_number VARCHAR(64),
  ifsc_code VARCHAR(32),
  branch_name VARCHAR(160),
  account_type VARCHAR(32) NOT NULL DEFAULT '',
  signature_url TEXT,
  signatory_name VARCHAR(160),
  signatory_designation VARCHAR(160),
  show_signature_on_invoice BOOLEAN NOT NULL DEFAULT TRUE,
  stamp_url TEXT,
  show_stamp_on_invoice BOOLEAN NOT NULL DEFAULT TRUE,
  signature_alignment VARCHAR(16) NOT NULL DEFAULT 'right',
  invoice_notes TEXT,
  terms_and_conditions TEXT,
  footer_text TEXT,
  jurisdiction VARCHAR(255),
  invoice_copy_type VARCHAR(120),
  created_date BIGINT NOT NULL,
  updated_date BIGINT NOT NULL
);

ALTER TABLE organization_invoice_settings ADD COLUMN IF NOT EXISTS sales_template_name VARCHAR(64) NOT NULL DEFAULT 'professional-corporate';
ALTER TABLE organization_invoice_settings ADD COLUMN IF NOT EXISTS quotation_template_name VARCHAR(64) NOT NULL DEFAULT 'professional-corporate';
ALTER TABLE organization_invoice_settings ADD COLUMN IF NOT EXISTS purchase_template_name VARCHAR(64) NOT NULL DEFAULT 'professional-corporate';
ALTER TABLE organization_invoice_settings ADD COLUMN IF NOT EXISTS service_template_name VARCHAR(64) NOT NULL DEFAULT 'service-classic';
ALTER TABLE organization_invoice_settings ADD COLUMN IF NOT EXISTS gst_start_date BIGINT;
