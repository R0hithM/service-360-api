CREATE TABLE IF NOT EXISTS document_pdf_cache (
  cache_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations (organization_id) ON DELETE CASCADE,
  snapshot_id UUID REFERENCES document_snapshots (snapshot_id) ON DELETE SET NULL,
  document_type VARCHAR(32) NOT NULL CHECK (document_type IN ('sales_invoice', 'purchase_invoice', 'quotation')),
  document_id VARCHAR(120) NOT NULL,
  document_version INTEGER NOT NULL DEFAULT 1,
  template_name VARCHAR(64) NOT NULL,
  template_version VARCHAR(32) NOT NULL DEFAULT '1.0.0',
  content_hash VARCHAR(64) NOT NULL,
  storage_key VARCHAR(255) NOT NULL,
  expires_at BIGINT NOT NULL,
  created_date BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_document_pdf_cache_lookup
  ON document_pdf_cache (organization_id, document_type, document_id, template_name, template_version, content_hash);

CREATE INDEX IF NOT EXISTS idx_document_pdf_cache_expires
  ON document_pdf_cache (expires_at);
