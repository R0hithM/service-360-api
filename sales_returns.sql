-- ===========================================================================
-- Product Return Management Schema (Sales Returns & Sales Return Items)
-- Module: Sales & Billing (Service 360 ERP)
-- Tables: sales_returns, sales_return_items
-- Sequence Code Prefix: SRTN (e.g. SRTN00001)
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. sales_returns  (one row per product return against a Completed sales order)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sales_returns (
    sales_return_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID          NOT NULL,
    code                  VARCHAR(50)   NOT NULL,
    sales_order_id        UUID          NOT NULL,
    sales_order_code      VARCHAR(50)   NOT NULL,
    customer_id           UUID,
    customer_name         VARCHAR(255)  NOT NULL,
    customer_phone        VARCHAR(20),
    return_date           BIGINT        NOT NULL,
    resolution            VARCHAR(30)   NOT NULL DEFAULT 'Refund',
    payment_mode_id       UUID,
    refund_reference      VARCHAR(100),
    total_taxable_amount  NUMERIC(12,2) NOT NULL DEFAULT 0,
    total_tax_amount      NUMERIC(12,2) NOT NULL DEFAULT 0,
    total_return_amount   NUMERIC(12,2) NOT NULL DEFAULT 0,
    status                VARCHAR(20)   NOT NULL DEFAULT 'Completed',
    notes                 TEXT,
    is_deleted            BOOLEAN       NOT NULL DEFAULT FALSE,
    created_date          BIGINT        NOT NULL,
    updated_date          BIGINT        NOT NULL,
    created_by            UUID,
    updated_by            UUID,
    CHECK (total_taxable_amount >= 0),
    CHECK (total_tax_amount >= 0),
    CHECK (total_return_amount >= 0),
    CHECK (resolution IN ('Refund', 'Replacement', 'Repair', 'Store Credit')),
    CONSTRAINT fk_sales_returns_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_sales_returns_org_id   UNIQUE (organization_id, sales_return_id),
    CONSTRAINT uq_sales_returns_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_sales_returns_sales_order FOREIGN KEY (organization_id, sales_order_id)
        REFERENCES sales_orders (organization_id, sales_order_id) ON DELETE RESTRICT,
    CONSTRAINT fk_sales_returns_customer FOREIGN KEY (organization_id, customer_id)
        REFERENCES customers (organization_id, customer_id) ON DELETE SET NULL,
    CONSTRAINT fk_sales_returns_payment_mode FOREIGN KEY (organization_id, payment_mode_id)
        REFERENCES payment_modes (organization_id, payment_mode_id) ON DELETE SET NULL,
    CONSTRAINT fk_sales_returns_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_sales_returns_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);

-- Indexes for sales_returns
CREATE INDEX IF NOT EXISTS idx_sales_returns_organization_id ON sales_returns (organization_id);
CREATE INDEX IF NOT EXISTS idx_sales_returns_sales_order     ON sales_returns (sales_order_id);
CREATE INDEX IF NOT EXISTS idx_sales_returns_customer        ON sales_returns (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_returns_return_date     ON sales_returns (organization_id, return_date DESC) WHERE is_deleted = FALSE;

-- Trigger to maintain created_date / updated_date
DROP TRIGGER IF EXISTS trg_sales_returns_ts ON sales_returns;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_set_master_timestamps') THEN
        CREATE TRIGGER trg_sales_returns_ts BEFORE INSERT OR UPDATE ON sales_returns
            FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();
    END IF;
END $$;


-- ---------------------------------------------------------------------------
-- 2. sales_return_items  (line items for a sales return; captures returned qty,
-- return reason, condition, serial number, remarks, and restocking status)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sales_return_items (
    sales_return_item_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID          NOT NULL,
    sales_return_id       UUID          NOT NULL,
    sales_order_item_id   UUID          NOT NULL,
    item_type             VARCHAR(20)   NOT NULL DEFAULT 'product',
    product_id            UUID,
    spare_part_id         UUID,
    service_type_id       UUID,
    item_name             VARCHAR(255)  NOT NULL,
    sku                   VARCHAR(100),
    hsn                   VARCHAR(15),
    quantity              INTEGER       NOT NULL DEFAULT 1,
    unit_price            NUMERIC(12,2) NOT NULL DEFAULT 0,
    gst_rate              NUMERIC(5,2)  NOT NULL DEFAULT 0,
    taxable_amount        NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount            NUMERIC(12,2) NOT NULL DEFAULT 0,
    return_total          NUMERIC(12,2) NOT NULL DEFAULT 0,
    return_reason         VARCHAR(100)  NOT NULL,
    product_condition     VARCHAR(50)   NOT NULL,
    serial_number         VARCHAR(100),
    inspection_remarks    TEXT,
    inventory_restocked   BOOLEAN       NOT NULL DEFAULT FALSE,
    created_date          BIGINT        NOT NULL,
    updated_date          BIGINT        NOT NULL,
    CHECK (quantity > 0),
    CHECK (unit_price >= 0),
    CHECK (taxable_amount >= 0),
    CHECK (tax_amount >= 0),
    CHECK (return_total >= 0),
    CHECK (item_type IN ('product', 'spare_part', 'service')),
    CONSTRAINT fk_sales_return_items_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE CASCADE,
    CONSTRAINT fk_sales_return_items_sales_return FOREIGN KEY (sales_return_id)
        REFERENCES sales_returns (sales_return_id) ON DELETE CASCADE,
    CONSTRAINT fk_sales_return_items_sales_order_item FOREIGN KEY (sales_order_item_id)
        REFERENCES sales_order_items (sales_order_item_id) ON DELETE RESTRICT,
    CONSTRAINT fk_sales_return_items_product FOREIGN KEY (organization_id, product_id)
        REFERENCES products (organization_id, product_id) ON DELETE SET NULL,
    CONSTRAINT fk_sales_return_items_spare_part FOREIGN KEY (organization_id, spare_part_id)
        REFERENCES spare_parts (organization_id, spare_part_id) ON DELETE SET NULL,
    CONSTRAINT fk_sales_return_items_service_type FOREIGN KEY (organization_id, service_type_id)
        REFERENCES service_types (organization_id, service_type_id) ON DELETE SET NULL
);

-- Indexes for sales_return_items
CREATE INDEX IF NOT EXISTS idx_sales_return_items_organization_id ON sales_return_items (organization_id);
CREATE INDEX IF NOT EXISTS idx_sales_return_items_return          ON sales_return_items (sales_return_id);
CREATE INDEX IF NOT EXISTS idx_sales_return_items_so_item         ON sales_return_items (sales_order_item_id);
CREATE INDEX IF NOT EXISTS idx_sales_return_items_product         ON sales_return_items (organization_id, product_id) WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_return_items_spare_part      ON sales_return_items (organization_id, spare_part_id) WHERE spare_part_id IS NOT NULL;

-- Trigger to maintain created_date / updated_date
DROP TRIGGER IF EXISTS trg_sales_return_items_ts ON sales_return_items;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_set_master_timestamps') THEN
        CREATE TRIGGER trg_sales_return_items_ts BEFORE INSERT OR UPDATE ON sales_return_items
            FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();
    END IF;
END $$;


-- ---------------------------------------------------------------------------
-- 3. Register Code Sequence 'SRTN' (SRTN00001 style) for all organizations
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    r RECORD;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_upsert_org_code_sequence') THEN
        FOR r IN SELECT organization_id FROM organizations LOOP
            PERFORM fn_upsert_org_code_sequence(r.organization_id, 'sales_returns', 'SRTN');
        END LOOP;
    END IF;
END $$;

