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
    customer_id                 UUID,
    customer_name               VARCHAR(255),
    customer_phone              VARCHAR(30),
    customer_address            TEXT,
    customer_type               VARCHAR(30) NOT NULL DEFAULT 'Onboarded',
    source_type                 VARCHAR(50) NOT NULL DEFAULT 'direct_sale',
    service_request_id          UUID,
    spare_part_id               UUID,                          -- NULL for manual or custom items
    customer_product_id         UUID,                          -- Parent customer product/equipment
    sales_order_id              UUID,                          -- Optional link to sales order
    sales_order_item_id         UUID,                          -- Link to invoice line item
    invoice_number              VARCHAR(100),                  -- Invoice reference
    part_name                   VARCHAR(255) NOT NULL,
    part_code                   VARCHAR(100),                  -- e.g. 'SPT-C101'
    sku                         VARCHAR(100),
    part_category               VARCHAR(100) DEFAULT 'General',-- 'Filters', 'Cartridges', 'Electrical', etc.
    quantity                    INT NOT NULL DEFAULT 1,
    unit_price                  NUMERIC(12, 2) DEFAULT NULL,   -- NULL for product-mapped bundled parts
    total_price                 NUMERIC(12, 2) DEFAULT NULL,   -- NULL for product-mapped bundled parts
    warranty_months             INT,                           -- Warranty duration in months
    mapping_type                VARCHAR(50) NOT NULL DEFAULT 'DIRECT_SALE', -- 'PRODUCT_MAPPED' | 'DIRECT_SALE' | 'REPLACEMENT'
    parent_product_name         VARCHAR(255),                  -- Cached parent equipment name
    sale_date                   VARCHAR(30) NOT NULL,          -- YYYY-MM-DD
    replacement_due_date        VARCHAR(30),                   -- YYYY-MM-DD
    status                      VARCHAR(50) NOT NULL DEFAULT 'Installed', -- 'Included with Product', 'Installed', 'Pending Replacement', 'Overdue', 'Replacement Completed'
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
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_spare_parts_spare FOREIGN KEY (spare_part_id)
        REFERENCES spare_parts (spare_part_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_spare_parts_product FOREIGN KEY (customer_product_id)
        REFERENCES customer_products (customer_product_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_spare_parts_sales_order FOREIGN KEY (sales_order_id)
        REFERENCES sales_orders (sales_order_id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------------
-- Performance & Multi-Tenant Query Indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_org ON customer_spare_parts (organization_id);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_cust ON customer_spare_parts (customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_status ON customer_spare_parts (status);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_due ON customer_spare_parts (replacement_due_date);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_order ON customer_spare_parts (sales_order_id);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_cp ON customer_spare_parts (customer_product_id);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_mapping ON customer_spare_parts (mapping_type);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_created ON customer_spare_parts (created_date DESC);

CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_cust_type ON customer_spare_parts (organization_id, customer_type);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_source ON customer_spare_parts (organization_id, source_type);

-- ---------------------------------------------------------------------------
-- Migration snippet for existing databases
-- ---------------------------------------------------------------------------
ALTER TABLE customer_spare_parts ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS customer_name VARCHAR(255);
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS customer_phone VARCHAR(30);
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS customer_address TEXT;
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS customer_type VARCHAR(30) NOT NULL DEFAULT 'Onboarded';
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS source_type VARCHAR(50) NOT NULL DEFAULT 'direct_sale';
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS service_request_id UUID;
ALTER TABLE customer_spare_parts DROP CONSTRAINT IF EXISTS fk_customer_spare_parts_customer;
ALTER TABLE customer_spare_parts ADD CONSTRAINT fk_customer_spare_parts_customer
    FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;
ALTER TABLE customer_spare_parts ALTER COLUMN unit_price DROP NOT NULL;
ALTER TABLE customer_spare_parts ALTER COLUMN unit_price DROP DEFAULT;
ALTER TABLE customer_spare_parts ALTER COLUMN total_price DROP NOT NULL;
ALTER TABLE customer_spare_parts ALTER COLUMN total_price DROP DEFAULT;
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS customer_product_id UUID;
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS sales_order_item_id UUID;
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS warranty_months INT;
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS mapping_type VARCHAR(50) DEFAULT 'DIRECT_SALE';
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS parent_product_name VARCHAR(255);
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS replacement_due_date VARCHAR(30);
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS technician_id UUID;
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS technician_name VARCHAR(150);
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS notes TEXT;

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

