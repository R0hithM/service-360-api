-- Safe, idempotent migration for Credit Note & Advance Payment Invoice Trace
-- 1. Link direct refunds & later advance handover payouts back to the originating invoice
ALTER TABLE customer_refunds
  ADD COLUMN IF NOT EXISTS source_invoice_id UUID NULL
  REFERENCES invoices(invoice_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_customer_refunds_source_invoice
  ON customer_refunds (organization_id, source_invoice_id)
  WHERE source_invoice_id IS NOT NULL AND is_deleted = FALSE;

-- 2. Separate non-cash advance wallet credit applied during Billing / Add Product checkout
ALTER TABLE sales_orders
  ADD COLUMN IF NOT EXISTS advance_applied_amount NUMERIC(12,2) NOT NULL DEFAULT 0;
