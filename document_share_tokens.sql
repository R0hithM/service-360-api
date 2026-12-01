CREATE TABLE IF NOT EXISTS document_share_tokens (
  token_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations (organization_id) ON DELETE CASCADE,
  document_type VARCHAR(32) NOT NULL CHECK (document_type IN ('sales_invoice', 'purchase_invoice', 'quotation')),
  document_id VARCHAR(120) NOT NULL,
  snapshot_id UUID NOT NULL REFERENCES document_snapshots (snapshot_id) ON DELETE CASCADE,
  token_hash VARCHAR(64) NOT NULL UNIQUE,
  expires_at BIGINT NOT NULL,
  revoked_at BIGINT,
  created_by UUID,
  created_date BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_document_share_tokens_doc
  ON document_share_tokens (organization_id, document_type, document_id, created_date DESC);
