-- ===========================================================================
-- Centralized Invoices & Due Payments Tracking Schema
-- Module: Unified Billing, Due Payments & Customer Ledger (Service 360 ERP)
-- Tables: invoices, invoice_payments
-- Entities: src/models/entities/invoice.ts, src/models/entities/invoice-payment.ts
-- Router: src/modules/invoices/invoices.router.ts
-- Supported Categories:
--   - Product Sale
--   - Spare Part Sale
--   - Combined Sale (Products + Spares)
--   - AMC Subscription
--   - Warranty Service
--   - Service Booking / Service Charge
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. Invoices Table (Centralized for all ERP Billing Categories)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoices (
    invoice_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id         UUID NOT NULL,
    invoice_number          VARCHAR(100) NOT NULL,
    customer_id             UUID,
    customer_name           VARCHAR(255) NOT NULL,
    customer_phone          VARCHAR(50),
    customer_email          VARCHAR(255),
    customer_address        TEXT,
    invoice_category        VARCHAR(50) NOT NULL DEFAULT 'Product Sale', 
                            -- 'Product Sale', 'Spare Part Sale', 'Combined Sale', 
                            -- 'AMC Subscription', 'Warranty Service', 'Service Booking', 'Service Charge'
    source_type             VARCHAR(50) NOT NULL DEFAULT 'sales_order',  
                            -- 'sales_order', 'service_call', 'amc_subscription'
    source_id               VARCHAR(100),                                        
                            -- References sales_order_id, service_call_id, or amc_plan_id
    invoice_date            BIGINT NOT NULL,                             -- Unix Epoch seconds
    due_date                BIGINT,                                      -- Unix Epoch seconds
    subtotal                NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    tax_amount              NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    discount_amount         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    exchange_amount         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    grand_total             NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    amount_paid             NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    balance_due             NUMERIC(12, 2) NOT NULL DEFAULT 0.00,        -- Computed: grand_total - amount_paid
    status                  VARCHAR(50) NOT NULL DEFAULT 'Pending',      -- 'Paid', 'Partially Paid', 'Pending', 'Overdue', 'Cancelled'
    payment_terms           VARCHAR(100),                                -- e.g. 'Net 15', 'Due on Receipt', 'Net 30'
    notes                   TEXT,
    sales_source_type       VARCHAR(20),
    sales_lead_source_id    UUID,
    sales_referral_id       UUID,
    sales_source_name       VARCHAR(255),
    is_deleted              BOOLEAN NOT NULL DEFAULT FALSE,
    created_by              UUID,
    updated_by              UUID,
    created_date            BIGINT NOT NULL,                             -- Unix Epoch seconds
    updated_date            BIGINT NOT NULL,                             -- Unix Epoch seconds

    CONSTRAINT fk_invoices_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_invoices_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT uq_invoices_org_invoice_number UNIQUE (organization_id, invoice_number)
);

-- ---------------------------------------------------------------------------
-- 2. Invoice Payments Table (Audit trail of partial & full settlements)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoice_payments (
    payment_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id         UUID NOT NULL,
    invoice_id              UUID NOT NULL,
    customer_id             UUID,
    payment_mode            VARCHAR(50) NOT NULL DEFAULT 'Cash',         -- 'Cash', 'UPI', 'Bank Transfer', 'Credit Card', 'Cheque'
    amount                  NUMERIC(12, 2) NOT NULL,
    payment_date            BIGINT NOT NULL,                             -- Unix Epoch seconds
    reference_no            VARCHAR(100),                                -- Bank UTR, UPI Txn ID, Cheque #
    payment_transaction_id  UUID,
    receipt_number          VARCHAR(50),
    payment_source          VARCHAR(40),
    is_reversed             BOOLEAN NOT NULL DEFAULT FALSE,
    notes                   TEXT,
    created_date            BIGINT NOT NULL,
    updated_date            BIGINT NOT NULL,
    created_by              UUID,
    updated_by              UUID,

    CONSTRAINT fk_invoice_payments_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_invoice_payments_invoice FOREIGN KEY (invoice_id)
        REFERENCES invoices (invoice_id) ON DELETE CASCADE,
    CONSTRAINT fk_invoice_payments_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------------
-- Performance Indexes for Due Payments & Invoice Lookups
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_invoices_org_id ON invoices (organization_id);
CREATE INDEX IF NOT EXISTS idx_invoices_customer_id ON invoices (customer_id);
CREATE INDEX IF NOT EXISTS idx_invoices_category ON invoices (invoice_category);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices (status);
CREATE INDEX IF NOT EXISTS idx_invoices_balance_due ON invoices (balance_due) WHERE balance_due > 0 AND is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_invoices_due_date ON invoices (due_date);
CREATE INDEX IF NOT EXISTS idx_invoices_created_date ON invoices (created_date DESC);

CREATE INDEX IF NOT EXISTS idx_invoice_payments_org ON invoice_payments (organization_id);
CREATE INDEX IF NOT EXISTS idx_invoice_payments_inv ON invoice_payments (invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoice_payments_customer ON invoice_payments (customer_id);
CREATE INDEX IF NOT EXISTS idx_invoice_payments_date ON invoice_payments (payment_date DESC);

-- ---------------------------------------------------------------------------
-- Migration snippet for existing tables (idempotent ALTERs)
-- ---------------------------------------------------------------------------
ALTER TABLE invoices ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS exchange_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sales_source_type VARCHAR(20);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sales_lead_source_id UUID;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sales_referral_id UUID;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sales_source_name VARCHAR(255);
ALTER TABLE due_payments ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE payment_transactions ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE invoice_payments ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS customer_id UUID;
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS reference_no VARCHAR(100);
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS payment_transaction_id UUID;
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS receipt_number VARCHAR(50);
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS payment_source VARCHAR(40);
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS is_reversed BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_invoice_payments_tx ON invoice_payments (payment_transaction_id);

-- ---------------------------------------------------------------------------
-- 3. Payment Transactions & Multi-Invoice Allocations (REC-XXXXX Receipts)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_transactions (
    payment_transaction_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id          UUID NOT NULL,
    receipt_number           VARCHAR(50) NOT NULL,
    customer_id              UUID,
    customer_name            VARCHAR(255) NOT NULL,
    customer_phone           VARCHAR(50),
    payment_date             BIGINT NOT NULL,
    payment_mode             VARCHAR(50) NOT NULL DEFAULT 'Cash',
    transaction_reference    VARCHAR(100),
    total_amount             NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    allocated_amount         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    unallocated_amount       NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    next_promised_date       BIGINT,
    collected_by             UUID,
    collected_by_name        VARCHAR(255),
    cash_handed_over         NUMERIC(12, 2),
    office_verified_cash     NUMERIC(12, 2),
    cash_shortfall           NUMERIC(12, 2),
    shortfall_reason         VARCHAR(255),
    notes                    TEXT,
    status                   VARCHAR(50) NOT NULL DEFAULT 'Completed',
    reversal_reason          TEXT,
    reversal_date            BIGINT,
    reversed_by              UUID,
    is_deleted               BOOLEAN NOT NULL DEFAULT FALSE,
    created_by               UUID,
    updated_by               UUID,
    created_date             BIGINT NOT NULL,
    updated_date             BIGINT NOT NULL,

    CONSTRAINT fk_payment_transactions_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_payment_transactions_cust FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT uq_payment_transactions_receipt UNIQUE (organization_id, receipt_number),
    CONSTRAINT chk_pt_total_positive CHECK (total_amount > 0),
    CONSTRAINT chk_pt_allocated_non_negative CHECK (allocated_amount >= 0),
    CONSTRAINT chk_pt_unallocated_non_negative CHECK (unallocated_amount >= 0),
    CONSTRAINT chk_pt_status_valid CHECK (status IN ('Completed', 'Reversed', 'Cancelled'))
);

CREATE INDEX IF NOT EXISTS idx_payment_transactions_org ON payment_transactions (organization_id);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_cust ON payment_transactions (customer_id);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_date ON payment_transactions (payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_org_date ON payment_transactions (organization_id, payment_date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_payment_transactions_receipt ON payment_transactions (receipt_number);
CREATE INDEX IF NOT EXISTS idx_invoice_payments_org_date ON invoice_payments (organization_id, payment_date DESC) WHERE is_reversed = FALSE;

CREATE TABLE IF NOT EXISTS payment_allocations (
    allocation_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id          UUID NOT NULL,
    payment_transaction_id   UUID NOT NULL,
    invoice_id               UUID NOT NULL,
    allocated_amount         NUMERIC(12, 2) NOT NULL,
    previous_balance_due     NUMERIC(12, 2) NOT NULL,
    new_balance_due          NUMERIC(12, 2) NOT NULL,
    notes                    TEXT,
    created_date             BIGINT NOT NULL,

    CONSTRAINT fk_allocations_payment FOREIGN KEY (payment_transaction_id)
        REFERENCES payment_transactions (payment_transaction_id) ON DELETE CASCADE,
    CONSTRAINT fk_allocations_invoice FOREIGN KEY (invoice_id)
        REFERENCES invoices (invoice_id) ON DELETE RESTRICT,
    CONSTRAINT uq_allocations_tx_invoice UNIQUE (payment_transaction_id, invoice_id),
    CONSTRAINT chk_pa_allocated_positive CHECK (allocated_amount > 0),
    CONSTRAINT chk_pa_prev_balance_non_neg CHECK (previous_balance_due >= 0),
    CONSTRAINT chk_pa_new_balance_non_neg CHECK (new_balance_due >= 0)
);

CREATE INDEX IF NOT EXISTS idx_allocations_payment ON payment_allocations (payment_transaction_id);
CREATE INDEX IF NOT EXISTS idx_allocations_invoice ON payment_allocations (invoice_id);
CREATE INDEX IF NOT EXISTS idx_allocations_org ON payment_allocations (organization_id);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_invoice_payments_tx') THEN
        ALTER TABLE invoice_payments
            ADD CONSTRAINT fk_invoice_payments_tx FOREIGN KEY (payment_transaction_id)
            REFERENCES payment_transactions (payment_transaction_id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pt_total_positive') THEN
        ALTER TABLE payment_transactions ADD CONSTRAINT chk_pt_total_positive CHECK (total_amount > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pt_allocated_non_negative') THEN
        ALTER TABLE payment_transactions ADD CONSTRAINT chk_pt_allocated_non_negative CHECK (allocated_amount >= 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pt_unallocated_non_negative') THEN
        ALTER TABLE payment_transactions ADD CONSTRAINT chk_pt_unallocated_non_negative CHECK (unallocated_amount >= 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pt_status_valid') THEN
        ALTER TABLE payment_transactions ADD CONSTRAINT chk_pt_status_valid CHECK (status IN ('Completed', 'Reversed', 'Cancelled'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_allocations_tx_invoice') THEN
        ALTER TABLE payment_allocations ADD CONSTRAINT uq_allocations_tx_invoice UNIQUE (payment_transaction_id, invoice_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pa_allocated_positive') THEN
        ALTER TABLE payment_allocations ADD CONSTRAINT chk_pa_allocated_positive CHECK (allocated_amount > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pa_prev_balance_non_neg') THEN
        ALTER TABLE payment_allocations ADD CONSTRAINT chk_pa_prev_balance_non_neg CHECK (previous_balance_due >= 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pa_new_balance_non_neg') THEN
        ALTER TABLE payment_allocations ADD CONSTRAINT chk_pa_new_balance_non_neg CHECK (new_balance_due >= 0);
    END IF;
END $$;


-- ===========================================================================
-- Production SQL Queries for Invoices & Due Payments Module
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- QUERY 1: Fetch all outstanding Due Payments across all categories
-- ---------------------------------------------------------------------------
-- SELECT 
--     inv.invoice_id,
--     inv.invoice_number,
--     inv.customer_id,
--     inv.customer_name,
--     inv.customer_phone,
--     inv.invoice_category,
--     inv.grand_total,
--     inv.amount_paid,
--     inv.balance_due,
--     inv.status,
--     to_timestamp(inv.invoice_date) AS invoice_date,
--     to_timestamp(inv.due_date) AS due_date,
--     CASE 
--         WHEN inv.due_date IS NOT NULL AND inv.due_date < EXTRACT(EPOCH FROM NOW()) 
--         THEN 'Overdue' 
--         ELSE inv.status 
--     END AS computed_urgency
-- FROM invoices inv
-- WHERE inv.organization_id = 'd5cf175d-15c9-4156-880b-5e6650520a32'
--   AND inv.is_deleted = false
--   AND inv.balance_due > 0
-- ORDER BY inv.due_date ASC NULLS LAST;

-- ---------------------------------------------------------------------------
-- QUERY 2: Due Payments breakdown by category (KPI Dashboard)
-- ---------------------------------------------------------------------------
-- SELECT 
--     inv.invoice_category,
--     COUNT(*) AS pending_invoice_count,
--     SUM(inv.grand_total) AS total_billed,
--     SUM(inv.amount_paid) AS total_collected,
--     SUM(inv.balance_due) AS total_outstanding
-- FROM invoices inv
-- WHERE inv.organization_id = 'd5cf175d-15c9-4156-880b-5e6650520a32'
--   AND inv.is_deleted = false
--   AND inv.balance_due > 0
-- GROUP BY inv.invoice_category
-- ORDER BY total_outstanding DESC;

-- ---------------------------------------------------------------------------
-- QUERY 3: Customer Account Statement / Ledger (Chronological)
-- ---------------------------------------------------------------------------
-- SELECT 
--     'INVOICE' AS entry_type,
--     inv.invoice_number AS reference,
--     inv.invoice_category AS description,
--     inv.grand_total AS debit_amount,
--     0.00 AS credit_amount,
--     inv.balance_due AS remaining_due,
--     to_timestamp(inv.invoice_date) AS timestamp
-- FROM invoices inv
-- WHERE inv.customer_id = '560af0c2-4c0d-4881-b3b8-63db3e7a44c7' AND inv.is_deleted = false
-- UNION ALL
-- SELECT 
--     'PAYMENT' AS entry_type,
--     p.payment_mode AS reference,
--     COALESCE(p.transaction_reference, 'Payment Settled') AS description,
--     0.00 AS debit_amount,
--     p.amount AS credit_amount,
--     0.00 AS remaining_due,
--     to_timestamp(p.payment_date) AS timestamp
-- FROM invoice_payments p
-- JOIN invoices inv ON p.invoice_id = inv.invoice_id
-- WHERE inv.customer_id = '560af0c2-4c0d-4881-b3b8-63db3e7a44c7'
-- ORDER BY timestamp DESC;

-- ---------------------------------------------------------------------------
-- QUERY 4: Record a partial / full settlement against a due invoice
-- ---------------------------------------------------------------------------
-- BEGIN;
-- -- 1. Insert payment record
-- INSERT INTO invoice_payments (
--     organization_id, invoice_id, customer_id, amount, payment_date, payment_mode, 
--     reference_no, notes, created_date, updated_date
-- ) VALUES (
--     'd5cf175d-15c9-4156-880b-5e6650520a32',
--     '6ea3afac-6d6b-4a3b-bfef-f64b05c1e44d',
--     '560af0c2-4c0d-4881-b3b8-63db3e7a44c7',
--     1500.00,
--     EXTRACT(EPOCH FROM NOW())::BIGINT,
--     'UPI',
--     'UPI-TXN-9847231',
--     'Partial payment received via GPay',
--     EXTRACT(EPOCH FROM NOW())::BIGINT,
--     EXTRACT(EPOCH FROM NOW())::BIGINT
-- );
--
-- -- 2. Update invoice balance and status
-- UPDATE invoices
-- SET 
--     amount_paid = amount_paid + 1500.00,
--     balance_due = GREATEST(0.00, grand_total - (amount_paid + 1500.00)),
--     status = CASE 
--         WHEN (grand_total - (amount_paid + 1500.00)) <= 0 THEN 'Paid' 
--         ELSE 'Partially Paid' 
--     END,
--     updated_date = EXTRACT(EPOCH FROM NOW())::BIGINT
-- WHERE invoice_id = '6ea3afac-6d6b-4a3b-bfef-f64b05c1e44d';
-- COMMIT;

