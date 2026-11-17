-- ===========================================================================
-- Exchange Transactions Schema (Trade-in Assets & Customer Product Exchange)
-- Module: Customer Profile, Invoicing & Inventory Trade-In (Service 360 ERP)
-- Table: exchange_transactions
-- Entity: src/models/entities/exchange-transaction.ts
-- Router: src/modules/exchange-transactions/exchange-transactions.router.ts
-- ===========================================================================

CREATE TABLE IF NOT EXISTS exchange_transactions (
    exchange_transaction_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id             UUID NOT NULL,
    customer_id                 UUID NOT NULL,
    invoice_id                  UUID,
    invoice_number              VARCHAR(100),
    new_product_id              UUID,
    exchange_product_name       VARCHAR(255) NOT NULL,
    offer_price                 NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    exchange_image_url          TEXT,
    status                      VARCHAR(50) NOT NULL DEFAULT 'Received', -- 'Received', 'Inspection Pending', 'Refurbished', 'Scrapped'
    brand                       VARCHAR(100),
    model_number                VARCHAR(100),
    serial_number               VARCHAR(100),
    product_condition           VARCHAR(100),
    notes                       TEXT,
    is_deleted                  BOOLEAN NOT NULL DEFAULT FALSE,
    created_by                  UUID,
    updated_by                  UUID,
    created_date                BIGINT NOT NULL,
    updated_date                BIGINT NOT NULL,

    CONSTRAINT fk_exchange_transactions_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_exchange_transactions_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE CASCADE,
    CONSTRAINT fk_exchange_transactions_invoice FOREIGN KEY (invoice_id)
        REFERENCES invoices (invoice_id) ON DELETE SET NULL,
    CONSTRAINT fk_exchange_transactions_product FOREIGN KEY (new_product_id)
        REFERENCES products (product_id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------------
-- Performance & Multi-Tenant Query Indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_exchange_transactions_org ON exchange_transactions (organization_id);
CREATE INDEX IF NOT EXISTS idx_exchange_transactions_customer ON exchange_transactions (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_exchange_transactions_invoice ON exchange_transactions (organization_id, invoice_id);
CREATE INDEX IF NOT EXISTS idx_exchange_transactions_status ON exchange_transactions (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_exchange_transactions_date ON exchange_transactions (organization_id, created_date DESC);

-- ---------------------------------------------------------------------------
-- Synchronous migration for invoices table to record exchange deductions
-- ---------------------------------------------------------------------------
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS exchange_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00;
