-- ===========================================================================
-- Customer Products Schema (Equipment Assets & Pre-Owned Appliances)
-- Module: Customer Profile & ERP Asset Management (Service 360 ERP)
-- Table: customer_products
-- Entity: src/models/entities/customer-product.ts
-- Router: src/modules/customer-products/customer-product.router.ts
-- ===========================================================================

CREATE TABLE IF NOT EXISTS customer_products (
    customer_product_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id              UUID NOT NULL,
    customer_id                  UUID NOT NULL,
    product_type                 VARCHAR(30) NOT NULL DEFAULT 'catalog', -- 'catalog' | 'existing'
    product_id                   UUID, -- NULL for 'existing' or non-catalog items
    product_name                 VARCHAR(255) NOT NULL,
    brand                        VARCHAR(100),
    model_name                   VARCHAR(150),
    sku                          VARCHAR(100),
    quantity                     INT NOT NULL DEFAULT 1,
    price                        NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    invoice_number               VARCHAR(100),
    serial_number                VARCHAR(100),
    purchase_year                VARCHAR(10),
    purchase_date                VARCHAR(30), -- ISO date or YYYY-MM-DD
    reference_by                 VARCHAR(100),
    warranty_code                VARCHAR(100),
    warranty_timeline            VARCHAR(50), -- e.g. '1 Year', '2 Years', 'None'
    warranty_start_date          VARCHAR(30),
    warranty_end_date            VARCHAR(30),
    first_service_date           VARCHAR(30),
    next_service_date            VARCHAR(30),
    last_completed_service_date  VARCHAR(30),
    next_service_date_updated_at BIGINT,
    next_service_date_updated_by VARCHAR(150),
    installation_required        BOOLEAN NOT NULL DEFAULT FALSE,
    installation_date            VARCHAR(30),
    installation_time_slot       VARCHAR(50),
    installation_technician_id   UUID,
    installation_technician_name VARCHAR(150),
    installation_note            TEXT,
    installation_status          VARCHAR(50) DEFAULT 'Pending',
    registration_status          VARCHAR(50) DEFAULT 'Pending',
    sales_order_id               UUID, -- NULL if added directly without invoice
    sales_order_item_id          UUID, -- Link to sales order item line
    unit_index                   INT NOT NULL DEFAULT 1, -- Unit sequence for multi-qty purchases
    status                       VARCHAR(50) NOT NULL DEFAULT 'Active', -- 'Active', 'Pending Setup', 'Completed', 'Working', 'Under Repair', 'Expired'
    notes                        TEXT,
    image_url                    TEXT,
    is_deleted                   BOOLEAN NOT NULL DEFAULT FALSE,
    source_type                  VARCHAR(20),
    lead_source_id               UUID,
    referral_id                  UUID,
    created_by                   UUID,
    updated_by                   UUID,
    created_date                 BIGINT NOT NULL,
    updated_date                 BIGINT NOT NULL,
    CONSTRAINT fk_customer_products_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customer_products_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE CASCADE,
    CONSTRAINT fk_customer_products_product FOREIGN KEY (product_id)
        REFERENCES products (product_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_products_sales_order FOREIGN KEY (sales_order_id)
        REFERENCES sales_orders (sales_order_id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------------
-- Performance & Multi-Tenant Query Indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_customer_products_org_id ON customer_products (organization_id);
CREATE INDEX IF NOT EXISTS idx_customer_products_org_customer ON customer_products (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_products_created_date ON customer_products (organization_id, created_date DESC);
CREATE INDEX IF NOT EXISTS idx_customer_products_serial ON customer_products (organization_id, serial_number);
CREATE INDEX IF NOT EXISTS idx_customer_products_status ON customer_products (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_customer_products_invoice ON customer_products (organization_id, invoice_number);

-- ---------------------------------------------------------------------------
-- Migration snippet for existing tables (if created earlier without purchase history)
-- ---------------------------------------------------------------------------
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS sku VARCHAR(100);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS quantity INT NOT NULL DEFAULT 1;
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS price NUMERIC(12, 2) NOT NULL DEFAULT 0.00;
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS invoice_number VARCHAR(100);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS registration_status VARCHAR(50) DEFAULT 'Pending';
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS sales_order_item_id UUID;
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS unit_index INT NOT NULL DEFAULT 1;
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS warranty_code VARCHAR(100);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS warranty_timeline VARCHAR(50);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS warranty_start_date VARCHAR(30);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS warranty_end_date VARCHAR(30);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS first_service_date VARCHAR(30);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS next_service_date VARCHAR(30);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS last_completed_service_date VARCHAR(30);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS next_service_date_updated_at BIGINT;
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS next_service_date_updated_by VARCHAR(150);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS source_type VARCHAR(20);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS lead_source_id UUID;
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS referral_id UUID;
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS installed_image_url TEXT;

CREATE INDEX IF NOT EXISTS idx_cust_prod_next_service_date
  ON customer_products (organization_id, next_service_date)
  WHERE is_deleted = FALSE;
