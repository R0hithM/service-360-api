-- ===========================================================================
-- Customer Spare Parts Replacement Tracking Schema
-- Module: Customer Profile & Spare Parts Lifecycle (Service 360 ERP)
-- Table: customer_spare_parts
-- Entity: src/models/entities/customer-spare-part.ts
-- Router: src/modules/customer-spares/customer-spares.router.ts
-- ===========================================================================

CREATE TABLE IF NOT EXISTS customer_spare_parts (
    customer_spare_part_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id             UUID NOT NULL,
    customer_id                 UUID NOT NULL,
    spare_part_id               UUID,                          -- NULL for manual or custom items
    sales_order_id              UUID,                          -- Optional link to sales order
    invoice_number              VARCHAR(100),                  -- Invoice reference
    part_name                   VARCHAR(255) NOT NULL,
    part_code                   VARCHAR(100),                  -- e.g. 'SPT-C101'
    sku                         VARCHAR(100),
    part_category               VARCHAR(100) DEFAULT 'General',-- 'Filters', 'Cartridges', 'Electrical', etc.
    quantity                    INT NOT NULL DEFAULT 1,
    unit_price                  NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    total_price                 NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    sale_date                   VARCHAR(30) NOT NULL,          -- YYYY-MM-DD
    replacement_due_date        VARCHAR(30),                   -- YYYY-MM-DD
    status                      VARCHAR(50) NOT NULL DEFAULT 'Installed', -- 'Installed', 'Pending Replacement', 'Overdue', 'Replaced'
    technician_id               UUID,
    technician_name             VARCHAR(150),
    notes                       TEXT,
    is_deleted                  BOOLEAN NOT NULL DEFAULT FALSE,
    created_by                  UUID,
    updated_by                  UUID,
    created_date                BIGINT NOT NULL,
    updated_date                BIGINT NOT NULL,

    CONSTRAINT fk_customer_spare_parts_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customer_spare_parts_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE CASCADE,
    CONSTRAINT fk_customer_spare_parts_spare FOREIGN KEY (spare_part_id)
        REFERENCES spare_parts (spare_part_id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------------
-- Performance & Multi-Tenant Query Indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_org ON customer_spare_parts (organization_id);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_cust ON customer_spare_parts (customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_status ON customer_spare_parts (status);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_due ON customer_spare_parts (replacement_due_date);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_order ON customer_spare_parts (sales_order_id);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_created ON customer_spare_parts (created_date DESC);

-- ===========================================================================
-- Useful Production Queries for Customer Spare Parts
-- ===========================================================================

-- 1. Get all spare parts installed for a customer
-- SELECT * FROM customer_spare_parts 
-- WHERE customer_id = '560af0c2-4c0d-4881-b3b8-63db3e7a44c7' AND is_deleted = false 
-- ORDER BY created_date DESC;

-- 2. Filter replacement due or overdue spare parts
-- SELECT * FROM customer_spare_parts
-- WHERE status IN ('Overdue', 'Pending Replacement') AND is_deleted = false
-- ORDER BY replacement_due_date ASC;

