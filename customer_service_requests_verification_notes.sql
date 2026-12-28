-- Persist office approval verification notes on customer_service_requests
-- so they display in Work Completed details even when there is no cash shortfall.
ALTER TABLE customer_service_requests
  ADD COLUMN IF NOT EXISTS verification_notes TEXT;
