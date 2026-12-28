-- Add additional_charges JSONB column to customer_service_requests
-- Stores dynamic extra charge items added during service completion / office closure:
-- [{ "label": "Extra Pipe Fitting", "amount": 300 }]
ALTER TABLE customer_service_requests
  ADD COLUMN IF NOT EXISTS additional_charges JSONB NOT NULL DEFAULT '[]'::jsonb;
