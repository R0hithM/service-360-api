CREATE TABLE IF NOT EXISTS document_snapshots (
  snapshot_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations (organization_id) ON DELETE CASCADE,
  document_type VARCHAR(32) NOT NULL CHECK (document_type IN ('sales_invoice', 'purchase_invoice', 'quotation')),
  document_id VARCHAR(120) NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  template_name VARCHAR(64) NOT NULL,
  template_version VARCHAR(32) NOT NULL DEFAULT '1.0.0',
  branding_snapshot_json JSONB NOT NULL,
  document_data_json JSONB NOT NULL,
  created_date BIGINT NOT NULL,
  CONSTRAINT uq_document_snapshot_version UNIQUE (organization_id, document_type, document_id, version)
);

ALTER TABLE document_snapshots ALTER COLUMN document_id TYPE VARCHAR(120);

CREATE INDEX IF NOT EXISTS idx_document_snapshots_lookup
  ON document_snapshots (organization_id, document_type, document_id, version DESC);
