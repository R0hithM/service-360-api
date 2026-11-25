-- ===========================================================================
-- Dedicated Due Payments Schema & Tracking Table (Option 2)
-- Module: Collections, Aging Buckets & Due Payment Auditing (Service 360 ERP)
-- Table: due_payments
-- Entity: src/models/entities/due-payment.ts
-- Router: src/modules/due-payments/due-payments.router.ts
-- Supported Categories:
--   - Product Sale
--   - Spare Part Sale
--   - Combined Sale (Products + Spares)
--   - AMC Subscription
--   - Warranty Service
--   - Service Booking / Service Charge
-- ===========================================================================

CREATE TABLE IF NOT EXISTS due_payments (
    due_payment_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id          UUID NOT NULL,
    invoice_id               UUID NOT NULL UNIQUE,          -- 1:1 foreign key to invoices
    customer_id              UUID,
    customer_name            VARCHAR(255) NOT NULL,
    customer_phone           VARCHAR(50),
    invoice_category         VARCHAR(50) NOT NULL,          -- 'Product Sale', 'AMC', 'Service Booking', etc.
    original_amount          NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    paid_amount              NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    outstanding_amount       NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    due_date                 BIGINT,                        -- Unix Epoch seconds
    status                   VARCHAR(50) NOT NULL DEFAULT 'Pending', -- 'Pending', 'Partially Paid', 'Overdue', 'Settled'
    reminder_count           INT NOT NULL DEFAULT 0,
    last_reminder_date       BIGINT,                        -- Unix Epoch seconds
    notes                    TEXT,
    is_deleted               BOOLEAN NOT NULL DEFAULT FALSE,
    created_date             BIGINT NOT NULL,               -- Unix Epoch seconds
    updated_date             BIGINT NOT NULL,               -- Unix Epoch seconds
    created_by               UUID,
    updated_by               UUID,

    CONSTRAINT fk_due_payments_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_due_payments_invoice FOREIGN KEY (invoice_id)
        REFERENCES invoices (invoice_id) ON DELETE CASCADE,
    CONSTRAINT fk_due_payments_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------------
-- Performance & Filter Indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_due_payments_org ON due_payments (organization_id);
CREATE INDEX IF NOT EXISTS idx_due_payments_cust ON due_payments (customer_id);
CREATE INDEX IF NOT EXISTS idx_due_payments_category ON due_payments (invoice_category);
CREATE INDEX IF NOT EXISTS idx_due_payments_status ON due_payments (status);
CREATE INDEX IF NOT EXISTS idx_due_payments_due_date ON due_payments (due_date);
CREATE INDEX IF NOT EXISTS idx_due_payments_out ON due_payments (outstanding_amount) WHERE outstanding_amount > 0 AND is_deleted = false;

ALTER TABLE due_payments ALTER COLUMN customer_id DROP NOT NULL;

-- ===========================================================================
-- Production SQL Queries for Due Payments Table
-- ===========================================================================

-- 1. Fetch all active due payments with aging analysis (Overdue vs Pending)
-- SELECT 
--     dp.due_payment_id,
--     dp.invoice_id,
--     dp.customer_name,
--     dp.customer_phone,
--     dp.invoice_category,
--     dp.original_amount,
--     dp.paid_amount,
--     dp.outstanding_amount,
--     to_timestamp(dp.due_date) AS due_date,
--     dp.status,
--     dp.reminder_count,
--     CASE 
--         WHEN dp.due_date IS NOT NULL AND dp.due_date < EXTRACT(EPOCH FROM NOW()) 
--         THEN 'Overdue' 
--         ELSE dp.status 
--     END AS calculated_status
-- FROM due_payments dp
-- WHERE dp.organization_id = 'd5cf175d-15c9-4156-880b-5e6650520a32'
--   AND dp.is_deleted = false
--   AND dp.outstanding_amount > 0
-- ORDER BY dp.due_date ASC NULLS LAST;

-- 2. Due payments breakdown by category (Product vs Spare Parts vs AMC vs Service Booking)
-- SELECT 
--     dp.invoice_category,
--     COUNT(*) AS pending_count,
--     SUM(dp.original_amount) AS total_original,
--     SUM(dp.paid_amount) AS total_recovered,
--     SUM(dp.outstanding_amount) AS total_pending
-- FROM due_payments dp
-- WHERE dp.organization_id = 'd5cf175d-15c9-4156-880b-5e6650520a32'
--   AND dp.is_deleted = false
--   AND dp.outstanding_amount > 0
-- GROUP BY dp.invoice_category
-- ORDER BY total_pending DESC;

-- 3. Record a collection payment & update outstanding amount
-- UPDATE due_payments
-- SET 
--     paid_amount = paid_amount + 1000.00,
--     outstanding_amount = GREATEST(0.00, original_amount - (paid_amount + 1000.00)),
--     status = CASE 
--         WHEN (original_amount - (paid_amount + 1000.00)) <= 0 THEN 'Settled' 
--         ELSE 'Partially Paid' 
--     END,
--     updated_date = EXTRACT(EPOCH FROM NOW())::BIGINT
-- WHERE due_payment_id = 'your-due-payment-uuid';

-- 4. Increment collection reminder count
-- UPDATE due_payments
-- SET 
--     reminder_count = reminder_count + 1,
--     last_reminder_date = EXTRACT(EPOCH FROM NOW())::BIGINT,
--     updated_date = EXTRACT(EPOCH FROM NOW())::BIGINT
-- WHERE due_payment_id = 'your-due-payment-uuid';

