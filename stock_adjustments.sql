-- ===========================================================================
-- Inventory Management Schema (Stock Adjustments & Inventory Transactions)
-- Module: Inventory & Warehouse (Service 360 ERP)
-- Tables: stock_adjustments, inventory_transactions
-- Sequence Code Prefix: SA (e.g. SA-0001)
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. stock_adjustments (one row per damaged/lost/correction inventory event)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_adjustments (
    stock_adjustment_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id               UUID          NOT NULL,
    adjustment_number             VARCHAR(50)   NOT NULL,
    item_type                     VARCHAR(20)   NOT NULL DEFAULT 'product',
    product_id                    UUID,
    spare_part_id                 UUID,
    adjustment_type               VARCHAR(50)   NOT NULL DEFAULT 'DAMAGED',
    quantity                      INTEGER       NOT NULL DEFAULT 0,
    reason                        VARCHAR(255)  NOT NULL,
    remarks                       TEXT,
    attachment_url                VARCHAR(500),
    previous_on_hand_quantity     INTEGER       NOT NULL DEFAULT 0,
    new_on_hand_quantity          INTEGER       NOT NULL DEFAULT 0,
    previous_available_quantity   INTEGER       NOT NULL DEFAULT 0,
    new_available_quantity        INTEGER       NOT NULL DEFAULT 0,
    previous_damaged_quantity     INTEGER       NOT NULL DEFAULT 0,
    new_damaged_quantity          INTEGER       NOT NULL DEFAULT 0,
    status                        VARCHAR(30)   NOT NULL DEFAULT 'COMPLETED',
    created_by                    UUID,
    approved_by                   UUID,
    created_date                  BIGINT        NOT NULL,
    updated_date                  BIGINT        NOT NULL,
    CHECK (quantity >= 0),
    CHECK (item_type IN ('product', 'spare_part')),
    CHECK (product_id IS NOT NULL OR spare_part_id IS NOT NULL),
    CONSTRAINT fk_stock_adjustments_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_stock_adjustments_org_id     UNIQUE (organization_id, stock_adjustment_id),
    CONSTRAINT uq_stock_adjustments_org_number UNIQUE (organization_id, adjustment_number),
    CONSTRAINT fk_stock_adjustments_product FOREIGN KEY (product_id)
        REFERENCES products (product_id) ON DELETE RESTRICT,
    CONSTRAINT fk_stock_adjustments_spare_part FOREIGN KEY (spare_part_id)
        REFERENCES spare_parts (spare_part_id) ON DELETE RESTRICT,
    CONSTRAINT fk_stock_adjustments_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_stock_adjustments_approved_by FOREIGN KEY (approved_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);

-- Indexes for stock_adjustments
CREATE INDEX IF NOT EXISTS idx_stock_adjustments_organization_id ON stock_adjustments (organization_id);
CREATE INDEX IF NOT EXISTS idx_stock_adjustments_product         ON stock_adjustments (organization_id, product_id) WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_stock_adjustments_spare_part      ON stock_adjustments (organization_id, spare_part_id) WHERE spare_part_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_stock_adjustments_created_date    ON stock_adjustments (organization_id, created_date DESC);
CREATE INDEX IF NOT EXISTS idx_stock_adjustments_adjustment_type ON stock_adjustments (organization_id, adjustment_type);

-- Trigger to maintain created_date / updated_date
DROP TRIGGER IF EXISTS trg_stock_adjustments_ts ON stock_adjustments;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_set_master_timestamps') THEN
        CREATE TRIGGER trg_stock_adjustments_ts BEFORE INSERT OR UPDATE ON stock_adjustments
            FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();
    END IF;
END $$;


-- ---------------------------------------------------------------------------
-- 2. inventory_transactions (complete audit trail & stock movement ledger)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS inventory_transactions (
    transaction_id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id               UUID          NOT NULL,
    product_id                    UUID,
    spare_part_id                 UUID,
    reference_id                  UUID,
    reference_type                VARCHAR(50)   NOT NULL,
    transaction_type              VARCHAR(50)   NOT NULL,
    quantity_in                   INTEGER       NOT NULL DEFAULT 0,
    quantity_out                  INTEGER       NOT NULL DEFAULT 0,
    previous_balance              INTEGER       NOT NULL,
    new_balance                   INTEGER       NOT NULL,
    remarks                       TEXT,
    created_by                    UUID,
    transaction_date              BIGINT        NOT NULL,
    CHECK (quantity_in >= 0),
    CHECK (quantity_out >= 0),
    CHECK (product_id IS NOT NULL OR spare_part_id IS NOT NULL),
    CONSTRAINT fk_inventory_transactions_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE CASCADE,
    CONSTRAINT fk_inventory_transactions_product FOREIGN KEY (product_id)
        REFERENCES products (product_id) ON DELETE SET NULL,
    CONSTRAINT fk_inventory_transactions_spare_part FOREIGN KEY (spare_part_id)
        REFERENCES spare_parts (spare_part_id) ON DELETE SET NULL,
    CONSTRAINT fk_inventory_transactions_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);

-- Indexes for inventory_transactions
CREATE INDEX IF NOT EXISTS idx_inventory_transactions_organization_id ON inventory_transactions (organization_id);
CREATE INDEX IF NOT EXISTS idx_inventory_transactions_product         ON inventory_transactions (organization_id, product_id) WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_inventory_transactions_spare_part      ON inventory_transactions (organization_id, spare_part_id) WHERE spare_part_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_inventory_transactions_reference       ON inventory_transactions (reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_inventory_transactions_date            ON inventory_transactions (organization_id, transaction_date DESC);


-- ---------------------------------------------------------------------------
-- 3. Register Code Sequence 'SA' (SA-0001 style) for all organizations
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    r RECORD;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_upsert_org_code_sequence') THEN
        FOR r IN SELECT organization_id FROM organizations LOOP
            PERFORM fn_upsert_org_code_sequence(r.organization_id, 'stock_adjustments', 'SA');
        END LOOP;
    END IF;
END $$;

