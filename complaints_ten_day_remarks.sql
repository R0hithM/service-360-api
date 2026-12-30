-- Safe, idempotent migration for 10-Day Remarks / Recall Tracking on complaints
ALTER TABLE complaints
  ADD COLUMN IF NOT EXISTS is_remark BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS previous_service_request_id UUID NULL
    REFERENCES customer_service_requests(service_request_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS previous_agent_id UUID NULL,
  ADD COLUMN IF NOT EXISTS previous_agent_name VARCHAR(150) NULL,
  ADD COLUMN IF NOT EXISTS days_since_last_service INTEGER NULL,
  ADD COLUMN IF NOT EXISTS remark_resolution_type VARCHAR(50) NULL,
  ADD COLUMN IF NOT EXISTS remark_closed_at BIGINT NULL,
  ADD COLUMN IF NOT EXISTS remark_closed_by VARCHAR(150) NULL,
  ADD COLUMN IF NOT EXISTS remark_notes TEXT NULL;

CREATE INDEX IF NOT EXISTS idx_complaints_is_remark
  ON complaints (organization_id, is_remark, created_date);
CREATE INDEX IF NOT EXISTS idx_complaints_prev_agent
  ON complaints (organization_id, previous_agent_id)
  WHERE is_remark = TRUE;
