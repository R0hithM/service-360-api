-- ===========================================================================
-- Order Request Schema (Purchase Requisitions / Procurement Requests)
-- Module: Finance & Procurement (Service 360 ERP)
-- Table: order_requests
-- Entity: src/models/entities/order-request.ts
-- Sequence Code Prefix: REQ (e.g. REQ-2026-0001)
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. order_requests (one row per procurement requisition / request order)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS order_requests (
    order_request_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id              UUID NOT NULL,
    request_no                   VARCHAR(50) NOT NULL,
    code                         VARCHAR(50) NOT NULL,
    supplier_id                  UUID,
    supplier_name                VARCHAR(255) NOT NULL,
    supplier_type                VARCHAR(50) NOT NULL DEFAULT 'Registered Supplier',
    supplier_phone               VARCHAR(30),
    guest_phone                  VARCHAR(30),
    order_date                   VARCHAR(30) NOT NULL,
    expected_delivery_date       VARCHAR(30) NOT NULL,
    items                        JSONB NOT NULL DEFAULT '[]'::jsonb,
    total_items                  INT NOT NULL DEFAULT 0,
    total_quantity               INT NOT NULL DEFAULT 0,
    notes                        TEXT,
    status                       VARCHAR(50) NOT NULL DEFAULT 'Pending',
    converted_purchase_order_id  UUID,
    created_by                   UUID,
    created_date                 BIGINT NOT NULL,
    updated_date                 BIGINT NOT NULL,
    CONSTRAINT fk_order_requests_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_order_requests_org_id UNIQUE (organization_id, order_request_id),
    CONSTRAINT uq_order_requests_org_no UNIQUE (organization_id, request_no),
    CONSTRAINT uq_order_requests_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_order_requests_supplier FOREIGN KEY (supplier_id)
        REFERENCES suppliers (supplier_id) ON DELETE SET NULL,
    CONSTRAINT fk_order_requests_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------------
-- 2. Performance & Multi-Tenant Query Indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_order_requests_org_id ON order_requests (organization_id);
CREATE INDEX IF NOT EXISTS idx_order_requests_created_date ON order_requests (organization_id, created_date DESC);
CREATE INDEX IF NOT EXISTS idx_order_requests_order_date ON order_requests (organization_id, order_date DESC);
CREATE INDEX IF NOT EXISTS idx_order_requests_status ON order_requests (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_order_requests_supplier ON order_requests (organization_id, supplier_id) WHERE supplier_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_order_requests_search ON order_requests (organization_id, request_no, supplier_name);

