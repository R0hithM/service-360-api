-- ===========================================================================
-- Customer Warranty Service Schedules & Consolidated History Schema
-- Module: Customer Profile & Warranty Lifecycle (Service 360 ERP)
-- Table: customer_warranty_services
-- Entity: src/models/entities/customer-warranty-service.ts
-- Router: src/modules/customer-warranties/customer-warranty.router.ts
-- ===========================================================================

CREATE TABLE IF NOT EXISTS customer_warranty_services (
    customer_warranty_service_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id              UUID NOT NULL,
    customer_id                  UUID NOT NULL,
    customer_product_id          UUID NOT NULL,
    service_number               VARCHAR(50) NOT NULL, -- e.g. 'WS-001', 'WS-002'
    sequence_number              INT NOT NULL DEFAULT 1, -- Sequence (1, 2, 3.. of total visits)
    service_type                 VARCHAR(100) NOT NULL DEFAULT 'General Service',
    coverage                     VARCHAR(100) NOT NULL DEFAULT 'Under Warranty',
    scheduled_date               VARCHAR(30) NOT NULL, -- YYYY-MM-DD
    technician_id                UUID,
    technician_name              VARCHAR(150),
    status                       VARCHAR(50) NOT NULL DEFAULT 'Upcoming', -- 'Upcoming', 'Unassigned', 'Assigned', 'In Progress', 'Completed', 'Cancelled'
    started_date                 VARCHAR(30), -- YYYY-MM-DD
    completed_date               VARCHAR(30), -- YYYY-MM-DD
    completed_by                 VARCHAR(150),
    completion_notes             TEXT,
    cancellation_reason          TEXT,
    is_deleted                   BOOLEAN NOT NULL DEFAULT FALSE,
    created_by                   UUID,
    updated_by                   UUID,
    created_date                 BIGINT NOT NULL,
    updated_date                 BIGINT NOT NULL,

    CONSTRAINT fk_cust_warranty_srv_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_cust_warranty_srv_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE CASCADE,
    CONSTRAINT fk_cust_warranty_srv_product FOREIGN KEY (customer_product_id)
        REFERENCES customer_products (customer_product_id) ON DELETE CASCADE,
    CONSTRAINT fk_cust_warranty_srv_tech FOREIGN KEY (technician_id)
        REFERENCES staff_members (staff_member_id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------------
-- Performance & Multi-Tenant Query Indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_cust_warranty_srv_org ON customer_warranty_services (organization_id);
CREATE INDEX IF NOT EXISTS idx_cust_warranty_srv_cust ON customer_warranty_services (customer_id);
CREATE INDEX IF NOT EXISTS idx_cust_warranty_srv_prod ON customer_warranty_services (customer_product_id);
CREATE INDEX IF NOT EXISTS idx_cust_warranty_srv_status ON customer_warranty_services (status);
CREATE INDEX IF NOT EXISTS idx_cust_warranty_srv_sched ON customer_warranty_services (scheduled_date);
CREATE INDEX IF NOT EXISTS idx_cust_warranty_srv_tech ON customer_warranty_services (technician_id);
CREATE INDEX IF NOT EXISTS idx_cust_warranty_srv_created ON customer_warranty_services (created_date DESC);

-- ---------------------------------------------------------------------------
-- Migration snippet for existing databases
-- ---------------------------------------------------------------------------
-- If table already exists, ensure all columns and constraints are present:
ALTER TABLE customer_warranty_services ADD COLUMN IF NOT EXISTS started_date VARCHAR(30);
ALTER TABLE customer_warranty_services ADD COLUMN IF NOT EXISTS completed_date VARCHAR(30);
ALTER TABLE customer_warranty_services ADD COLUMN IF NOT EXISTS completed_by VARCHAR(150);
ALTER TABLE customer_warranty_services ADD COLUMN IF NOT EXISTS completion_notes TEXT;
ALTER TABLE customer_warranty_services ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;
ALTER TABLE customer_warranty_services ADD COLUMN IF NOT EXISTS service_request_id UUID;
ALTER TABLE customer_warranty_services ADD COLUMN IF NOT EXISTS invoice_id UUID;
ALTER TABLE customer_warranty_services ADD COLUMN IF NOT EXISTS invoice_number VARCHAR(100);

