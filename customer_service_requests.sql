-- ===========================================================================
-- Customer Service Requests Schema & Lifecycle Tracking
-- Module: Customer Support, Field Service Scheduling & Ticketing (Service 360 ERP)
-- Table: customer_service_requests
-- Entity: src/models/entities/customer-service-request.ts
-- Router: src/modules/customer-service-requests/customer-service-request.router.ts
-- ===========================================================================

CREATE TABLE IF NOT EXISTS customer_service_requests (
    service_request_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID NOT NULL,
    request_number       VARCHAR(50) NOT NULL, -- e.g. 'SR-10201'
    customer_id          UUID NOT NULL,
    customer_product_id  UUID,
    service_category     VARCHAR(100) NOT NULL, -- Configured service type from masters / service-types
    service_type         VARCHAR(50) NOT NULL,  -- 'Warranty' | 'Out-of-Warranty' | 'AMC' | 'Paid Service'
    service_location     TEXT NOT NULL,
    scheduled_date       VARCHAR(30) NOT NULL,  -- YYYY-MM-DD
    time_slot            VARCHAR(50) NOT NULL,  -- e.g. 'Afternoon (13:00 - 16:00)'
    priority             VARCHAR(30) NOT NULL DEFAULT 'Medium', -- 'Low' | 'Medium' | 'High' | 'Critical'
    technician_id        UUID,
    technician_name      VARCHAR(150),
    status               VARCHAR(50) NOT NULL DEFAULT 'Assigned', -- 'Scheduled' | 'Assigned' | 'In Progress' | 'Completed' | 'Cancelled'
    complaint_remarks    TEXT,
    internal_notes       TEXT,
    started_date         VARCHAR(30),
    completed_date       VARCHAR(30),
    completed_by         VARCHAR(150),
    completion_notes     TEXT,
    cancellation_reason  TEXT,
    customer_type        VARCHAR(20) NOT NULL DEFAULT 'Existing',
    invoice_id           UUID,
    manual_bill_number   VARCHAR(50),
    bill_date            VARCHAR(30),
    bill_scan_url        TEXT,
    total_charges        NUMERIC(12, 2),
    customer_paid_amount NUMERIC(12, 2),
    customer_balance_due NUMERIC(12, 2),
    payment_mode         VARCHAR(50),
    payment_reference    VARCHAR(150),
    cash_handed_over     NUMERIC(12, 2),
    office_verified_cash NUMERIC(12, 2),
    cash_shortfall       NUMERIC(12, 2),
    shortfall_reason     VARCHAR(100),
    shortfall_settlement_notes TEXT,
    closed_by            VARCHAR(150),
    closure_timestamp    BIGINT,
    agent_feedback_type  VARCHAR(30),
    agent_feedback_note  TEXT,
    agent_requested_date VARCHAR(30),
    agent_feedback_at    BIGINT,
    agent_feedback_by    UUID,
    next_service_date    VARCHAR(30),
    is_deleted           BOOLEAN NOT NULL DEFAULT FALSE,
    created_by           UUID,
    updated_by           UUID,
    created_date         BIGINT NOT NULL,
    updated_date         BIGINT NOT NULL,

    CONSTRAINT fk_csr_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_csr_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE CASCADE,
    CONSTRAINT fk_csr_customer_product FOREIGN KEY (customer_product_id)
        REFERENCES customer_products (customer_product_id) ON DELETE SET NULL,
    CONSTRAINT fk_csr_technician FOREIGN KEY (technician_id)
        REFERENCES staff_members (staff_member_id) ON DELETE SET NULL
);

-- Safe Migration for Existing Deployments
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS priority VARCHAR(30) NOT NULL DEFAULT 'Medium';
ALTER TABLE customer_service_requests ALTER COLUMN customer_product_id DROP NOT NULL;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS customer_type VARCHAR(20) NOT NULL DEFAULT 'Existing';
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS invoice_id UUID;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS manual_bill_number VARCHAR(50);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS bill_date VARCHAR(30);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS bill_scan_url TEXT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS total_charges NUMERIC(12, 2);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS customer_paid_amount NUMERIC(12, 2);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS customer_balance_due NUMERIC(12, 2);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(50);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS payment_reference VARCHAR(150);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS cash_handed_over NUMERIC(12, 2);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS office_verified_cash NUMERIC(12, 2);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS cash_shortfall NUMERIC(12, 2);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS shortfall_reason VARCHAR(100);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS shortfall_settlement_notes TEXT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS closed_by VARCHAR(150);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS closure_timestamp BIGINT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS agent_feedback_type VARCHAR(30);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS agent_feedback_note TEXT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS agent_requested_date VARCHAR(30);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS agent_feedback_at BIGINT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS agent_feedback_by UUID;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS product_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS barcode_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS barcode_verification_method VARCHAR(30);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS verified_serial_code VARCHAR(120);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS barcode_verified_at BIGINT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS next_service_date VARCHAR(30);

-- Performance & Multi-Tenant Query Indexes
CREATE INDEX IF NOT EXISTS idx_csr_org ON customer_service_requests (organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_csr_org_reqno ON customer_service_requests (organization_id, request_number);
CREATE INDEX IF NOT EXISTS idx_csr_customer ON customer_service_requests (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_csr_product ON customer_service_requests (organization_id, customer_product_id);
CREATE INDEX IF NOT EXISTS idx_csr_status ON customer_service_requests (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_csr_priority ON customer_service_requests (organization_id, priority);
CREATE INDEX IF NOT EXISTS idx_csr_scheduled ON customer_service_requests (organization_id, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_csr_technician ON customer_service_requests (technician_id);
CREATE INDEX IF NOT EXISTS idx_csr_created ON customer_service_requests (created_date DESC);
