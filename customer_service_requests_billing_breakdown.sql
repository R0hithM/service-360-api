-- Persist exact itemized billing breakdown on customer_service_requests
-- Eliminates subtraction guessing across Invoices, Edit Closure, Office Approval, and Staff Portal.
ALTER TABLE customer_service_requests
  ADD COLUMN IF NOT EXISTS labour_fee NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_mode VARCHAR(20) NOT NULL DEFAULT 'included',
  ADD COLUMN IF NOT EXISTS is_full_coverage BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS coverage_waiver_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
