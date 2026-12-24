-- ===========================================================================
-- Customer AMC Contracts & AMC Service Visits Schema
-- Module: Annual Maintenance Contracts (AMC) Lifecycle (Service 360 ERP)
-- Tables: customer_amc_contracts, amc_service_visits
-- Entities: src/models/entities/customer-amc-contract.ts, amc-service-visit.ts
-- Router: src/modules/amc-contracts/amc-contract.router.ts
-- ===========================================================================

-- 1. Customer AMC Contracts Table
CREATE TABLE IF NOT EXISTS customer_amc_contracts (
    amc_contract_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL,
    contract_number     VARCHAR(50) NOT NULL, -- e.g. 'AMC-2026-001'
    customer_id         UUID NOT NULL,
    customer_product_id UUID NOT NULL,
    amc_plan_id         UUID NOT NULL,
    invoice_id          UUID,
    start_date          VARCHAR(30) NOT NULL, -- YYYY-MM-DD
    end_date            VARCHAR(30) NOT NULL, -- YYYY-MM-DD
    base_price          NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    tax_amount          NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    discount_amount     NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    grand_total         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    amount_paid         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    balance_due         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    total_visits        INT NOT NULL DEFAULT 4,
    completed_visits    INT NOT NULL DEFAULT 0,
    status              VARCHAR(30) NOT NULL DEFAULT 'Active', -- 'Active', 'Scheduled', 'Expiring', 'Expired', 'Cancelled'
    payment_method      VARCHAR(255),
    due_date            VARCHAR(30), -- YYYY-MM-DD
    next_service_date   VARCHAR(30), -- YYYY-MM-DD
    notes               TEXT,
    is_deleted          BOOLEAN NOT NULL DEFAULT FALSE,
    created_by          UUID,
    updated_by          UUID,
    created_date        BIGINT NOT NULL,
    updated_date        BIGINT NOT NULL,

    CONSTRAINT fk_cust_amc_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_cust_amc_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE CASCADE,
    CONSTRAINT fk_cust_amc_product FOREIGN KEY (customer_product_id)
        REFERENCES customer_products (customer_product_id) ON DELETE CASCADE,
    CONSTRAINT fk_cust_amc_plan FOREIGN KEY (amc_plan_id)
        REFERENCES amc_plans (amc_plan_id) ON DELETE RESTRICT,
    CONSTRAINT fk_cust_amc_invoice FOREIGN KEY (invoice_id)
        REFERENCES invoices (invoice_id) ON DELETE SET NULL
);

-- Indexes for customer_amc_contracts
CREATE INDEX IF NOT EXISTS idx_amc_contract_org ON customer_amc_contracts (organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_amc_contract_org_no ON customer_amc_contracts (organization_id, contract_number);
CREATE INDEX IF NOT EXISTS idx_amc_contract_customer ON customer_amc_contracts (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_amc_contract_product ON customer_amc_contracts (organization_id, customer_product_id);
CREATE INDEX IF NOT EXISTS idx_amc_contract_status ON customer_amc_contracts (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_amc_contract_dates ON customer_amc_contracts (organization_id, start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_amc_contract_created ON customer_amc_contracts (created_date DESC);

-- 2. AMC Service Visits Table (Scheduled Preventive Service Visits)
CREATE TABLE IF NOT EXISTS amc_service_visits (
    amc_service_visit_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID NOT NULL,
    amc_contract_id      UUID NOT NULL,
    customer_id          UUID NOT NULL,
    customer_product_id  UUID NOT NULL,
    visit_number         VARCHAR(30) NOT NULL, -- e.g. 'AMC-01', 'AMC-02'
    sequence_number      INT NOT NULL,
    service_type         VARCHAR(50) NOT NULL DEFAULT 'AMC Routine Service',
    coverage             VARCHAR(50) NOT NULL DEFAULT 'Under AMC',
    scheduled_date       VARCHAR(30) NOT NULL, -- YYYY-MM-DD
    technician_id        UUID,
    technician_name      VARCHAR(150),
    status               VARCHAR(30) NOT NULL DEFAULT 'Upcoming', -- 'Upcoming', 'Assigned', 'In Progress', 'Completed', 'Cancelled'
    started_date         VARCHAR(30),
    completed_date       VARCHAR(30),
    completed_by         VARCHAR(150),
    completion_notes     TEXT,
    cancellation_reason  TEXT,
    is_deleted           BOOLEAN NOT NULL DEFAULT FALSE,
    created_by           UUID,
    updated_by           UUID,
    created_date         BIGINT NOT NULL,
    updated_date         BIGINT NOT NULL,

    CONSTRAINT fk_amc_visit_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_amc_visit_contract FOREIGN KEY (amc_contract_id)
        REFERENCES customer_amc_contracts (amc_contract_id) ON DELETE CASCADE,
    CONSTRAINT fk_amc_visit_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE CASCADE,
    CONSTRAINT fk_amc_visit_product FOREIGN KEY (customer_product_id)
        REFERENCES customer_products (customer_product_id) ON DELETE CASCADE,
    CONSTRAINT fk_amc_visit_tech FOREIGN KEY (technician_id)
        REFERENCES staff_members (staff_member_id) ON DELETE SET NULL
);

-- Indexes for amc_service_visits
CREATE INDEX IF NOT EXISTS idx_amc_visits_org ON amc_service_visits (organization_id);
CREATE INDEX IF NOT EXISTS idx_amc_visits_contract ON amc_service_visits (organization_id, amc_contract_id);
CREATE INDEX IF NOT EXISTS idx_amc_visits_customer ON amc_service_visits (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_amc_visits_prod ON amc_service_visits (organization_id, customer_product_id);
CREATE INDEX IF NOT EXISTS idx_amc_visits_scheduled ON amc_service_visits (organization_id, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_amc_visits_status ON amc_service_visits (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_amc_visits_tech ON amc_service_visits (technician_id);
CREATE INDEX IF NOT EXISTS idx_amc_visits_created ON amc_service_visits (created_date DESC);

ALTER TABLE customer_amc_contracts ADD COLUMN IF NOT EXISTS next_service_date VARCHAR(30);
ALTER TABLE customer_amc_contracts ALTER COLUMN payment_method TYPE VARCHAR(255);

ALTER TABLE amc_service_visits ADD COLUMN IF NOT EXISTS service_request_id UUID;
ALTER TABLE amc_service_visits ADD COLUMN IF NOT EXISTS invoice_id UUID;
ALTER TABLE amc_service_visits ADD COLUMN IF NOT EXISTS invoice_number VARCHAR(100);
