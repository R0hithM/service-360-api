-- Migration: Multi-installment Credit Note deposit payments + invoices.advance_applied_amount
-- Idempotent and safe to re-run on existing environments.

CREATE TABLE IF NOT EXISTS credit_note_payments (
  payment_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  credit_note_id UUID NOT NULL REFERENCES credit_notes(credit_note_id) ON DELETE CASCADE,
  receipt_number VARCHAR(50) NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  payment_mode_id UUID NULL,
  payment_mode VARCHAR(50) NOT NULL,
  reference_no VARCHAR(100) NULL,
  payment_date BIGINT NOT NULL,
  notes TEXT NULL,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID NULL,
  created_date BIGINT NOT NULL,
  updated_by UUID NULL,
  updated_date BIGINT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cnp_org_receipt
  ON credit_note_payments (organization_id, receipt_number);

CREATE INDEX IF NOT EXISTS idx_cnp_org_cn
  ON credit_note_payments (organization_id, credit_note_id)
  WHERE is_deleted = FALSE;

CREATE INDEX IF NOT EXISTS idx_cnp_org_date
  ON credit_note_payments (organization_id, payment_date DESC)
  WHERE is_deleted = FALSE;

-- One-time backfill for existing non-draft, non-cancelled credit notes with credit_amount > 0
-- so legacy records seamlessly appear with their initial deposit row.
-- Isolated in an exception block so backfill anomalies can never roll back DDL above.
DO $$
BEGIN
  INSERT INTO credit_note_payments (
    organization_id,
    credit_note_id,
    receipt_number,
    amount,
    payment_mode_id,
    payment_mode,
    reference_no,
    payment_date,
    notes,
    is_deleted,
    created_by,
    created_date,
    updated_by,
    updated_date
  )
  SELECT
    cn.organization_id,
    cn.credit_note_id,
    'CNP-' || cn.code,
    cn.credit_amount,
    cn.payment_mode_id,
    COALESCE(NULLIF(BTRIM(cn.payment_mode), ''), 'Cash'),
    cn.reference_no,
    CASE
      WHEN cn.issue_date IS NOT NULL AND (cn.issue_date % 86400) <> 0 THEN cn.issue_date
      ELSE COALESCE(cn.created_date, cn.issue_date, EXTRACT(EPOCH FROM NOW())::BIGINT)
    END,
    COALESCE(cn.notes, cn.reason, 'Initial deposit'),
    FALSE,
    cn.created_by,
    COALESCE(cn.created_date, EXTRACT(EPOCH FROM NOW())::BIGINT),
    cn.updated_by,
    COALESCE(cn.updated_date, cn.created_date, EXTRACT(EPOCH FROM NOW())::BIGINT)
  FROM credit_notes cn
  WHERE cn.is_deleted = FALSE
    AND cn.status NOT IN ('Draft', 'Cancelled')
    AND cn.credit_amount > 0
    AND NOT EXISTS (
      SELECT 1
      FROM credit_note_payments cnp
      WHERE cnp.organization_id = cn.organization_id
        AND cnp.credit_note_id = cn.credit_note_id
        AND cnp.is_deleted = FALSE
    )
  ON CONFLICT (organization_id, receipt_number) DO NOTHING;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'credit_note_payments backfill skipped: %', SQLERRM;
END $$;

-- Track customer advance / credit note amount applied directly on invoices
-- so balance_due excludes applied advance (no false due payment).
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS advance_applied_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
