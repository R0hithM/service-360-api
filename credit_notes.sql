-- ===========================================================================
-- Credit Notes & Line Items Schema
-- Module: Credit Notes, Advance Credits & Invoice Conversion (Service 360 ERP)
-- Tables: credit_notes, credit_note_items
-- Sequence Code Prefix: CN- (e.g. CN-00001)
-- Source of Truth & Deployment Order:
--   1. POSTGRES_DB.sql (and db.sql) is the canonical full-schema script.
--   2. credit_notes.sql must run BEFORE customer_refunds.sql for standalone patching.
--   3. src/config/db.ts runs idempotent parity checks at application startup.
-- Entities: src/models/entities/credit-note.ts, src/models/entities/credit-note-item.ts
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. credit_notes (Header record for customer credit / advance notes)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS credit_notes (
    credit_note_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id           UUID          NOT NULL,
    code                      VARCHAR(50)   NOT NULL,
    customer_id               UUID,
    customer_name             VARCHAR(255)  NOT NULL,
    customer_phone            VARCHAR(20),
    customer_email            VARCHAR(255),
    customer_city             VARCHAR(100),
    customer_gstin            VARCHAR(15),
    customer_address          TEXT,
    issue_date                BIGINT        NOT NULL,
    reason                    VARCHAR(100)  NOT NULL DEFAULT 'Advance received',
    note_type                 VARCHAR(20)   NOT NULL DEFAULT 'product',
    description               TEXT,
    customer_product_id       UUID,
    source_sales_order_id     UUID,
    status                    VARCHAR(30)   NOT NULL DEFAULT 'Issued',
    gst_option                VARCHAR(10)   NOT NULL DEFAULT 'Included',
    subtotal_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    bill_discount_type        VARCHAR(10)   NOT NULL DEFAULT 'amount',
    bill_discount_value       NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    taxable_amount            NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount                NUMERIC(12,2) NOT NULL DEFAULT 0,
    grand_total               NUMERIC(12,2) NOT NULL DEFAULT 0,
    credit_amount             NUMERIC(12,2) NOT NULL DEFAULT 0,
    adjusted_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    remaining_credit          NUMERIC(12,2) NOT NULL DEFAULT 0,
    refunded_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    retained_advance_amount   NUMERIC(12,2) NOT NULL DEFAULT 0,
    refund_status             VARCHAR(30)   NOT NULL DEFAULT 'None',
    balance_payable           NUMERIC(12,2) NOT NULL DEFAULT 0,
    payment_mode_id           UUID,
    payment_mode              VARCHAR(50),
    reference_no              VARCHAR(100),
    payment_transaction_id    UUID,
    converted_sales_order_id  UUID,
    converted_invoice_id      UUID,
    converted_invoice_number  VARCHAR(100),
    converted_date            BIGINT,
    notes                     TEXT,
    is_deleted                BOOLEAN       NOT NULL DEFAULT FALSE,
    created_date              BIGINT        NOT NULL,
    updated_date              BIGINT        NOT NULL,
    created_by                UUID,
    updated_by                UUID,

    CHECK (subtotal_amount >= 0),
    CHECK (bill_discount_value >= 0),
    CHECK (discount_amount >= 0),
    CHECK (taxable_amount >= 0),
    CHECK (tax_amount >= 0),
    CHECK (grand_total >= 0),
    CHECK (credit_amount >= 0),
    CHECK (adjusted_amount >= 0),
    CHECK (remaining_credit >= 0),
    CHECK (refunded_amount >= 0),
    CHECK (retained_advance_amount >= 0),
    CHECK (balance_payable >= 0),
    CHECK (adjusted_amount + refunded_amount + retained_advance_amount <= credit_amount),
    CHECK (remaining_credit <= credit_amount),
    CHECK (note_type IN ('product', 'direct')),
    CHECK (gst_option IN ('Included', 'Excluded')),
    CHECK (bill_discount_type IN ('amount', 'percent')),
    CHECK (status IN ('Draft', 'Issued', 'Adjusted', 'Partially Refunded', 'Refunded', 'Refund Issued', 'Partially Settled', 'Invoiced', 'Cancelled')),
    CHECK (refund_status IN ('None', 'Partially Refunded', 'Refunded', 'Settled to Advance')),

    CONSTRAINT fk_credit_notes_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_credit_notes_org_id   UNIQUE (organization_id, credit_note_id),
    CONSTRAINT uq_credit_notes_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_credit_notes_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_notes_payment_mode FOREIGN KEY (payment_mode_id)
        REFERENCES payment_modes (payment_mode_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_notes_payment_tx FOREIGN KEY (payment_transaction_id)
        REFERENCES payment_transactions (payment_transaction_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_notes_sales_order FOREIGN KEY (converted_sales_order_id)
        REFERENCES sales_orders (sales_order_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_notes_invoice FOREIGN KEY (converted_invoice_id)
        REFERENCES invoices (invoice_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_notes_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_notes_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_credit_notes_org_id ON credit_notes (organization_id);
CREATE INDEX IF NOT EXISTS idx_credit_notes_customer ON credit_notes (organization_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_credit_notes_org_status ON credit_notes (organization_id, status) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_credit_notes_org_issue_date ON credit_notes (organization_id, issue_date DESC) WHERE is_deleted = FALSE;

DROP TRIGGER IF EXISTS trg_credit_notes_ts ON credit_notes;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_set_master_timestamps') THEN
        CREATE TRIGGER trg_credit_notes_ts BEFORE INSERT OR UPDATE ON credit_notes
            FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();
    END IF;
END $$;


-- ---------------------------------------------------------------------------
-- 2. credit_note_items (Line items captured on a credit note)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS credit_note_items (
    credit_note_item_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID          NOT NULL,
    credit_note_id       UUID          NOT NULL,
    line_no              INTEGER       NOT NULL,
    item_type            VARCHAR(20)   NOT NULL DEFAULT 'product',
    product_id           UUID,
    spare_part_id        UUID,
    service_type_id      UUID,
    item_name            VARCHAR(255)  NOT NULL,
    sku                  VARCHAR(100),
    hsn                  VARCHAR(15),
    tax_id               UUID,
    quantity             INTEGER       NOT NULL DEFAULT 1,
    unit_mrp             NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount_type        VARCHAR(10)   NOT NULL DEFAULT 'amount',
    discount_value       NUMERIC(12,2) NOT NULL DEFAULT 0,
    offer_price          NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount_amount      NUMERIC(12,2) NOT NULL DEFAULT 0,
    gst_rate             NUMERIC(5,2)  NOT NULL DEFAULT 0,
    taxable_amount       NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    line_total           NUMERIC(12,2) NOT NULL DEFAULT 0,
    created_date         BIGINT        NOT NULL,
    updated_date         BIGINT        NOT NULL,

    CHECK (line_no >= 1),
    CHECK (quantity >= 1),
    CHECK (unit_mrp >= 0),
    CHECK (discount_value >= 0),
    CHECK (offer_price >= 0),
    CHECK (discount_amount >= 0),
    CHECK (gst_rate >= 0),
    CHECK (taxable_amount >= 0),
    CHECK (tax_amount >= 0),
    CHECK (line_total >= 0),
    CHECK (item_type IN ('product', 'spare_part', 'service')),
    CHECK (discount_type IN ('amount', 'percent')),

    CONSTRAINT fk_credit_note_items_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_credit_note_items_credit_note FOREIGN KEY (credit_note_id)
        REFERENCES credit_notes (credit_note_id) ON DELETE CASCADE,
    CONSTRAINT uq_credit_note_items_line UNIQUE (credit_note_id, line_no),
    CONSTRAINT fk_credit_note_items_product FOREIGN KEY (product_id)
        REFERENCES products (product_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_note_items_spare_part FOREIGN KEY (spare_part_id)
        REFERENCES spare_parts (spare_part_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_note_items_service_type FOREIGN KEY (service_type_id)
        REFERENCES service_types (service_type_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_note_items_tax FOREIGN KEY (tax_id)
        REFERENCES taxes (tax_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_credit_note_items_org_id ON credit_note_items (organization_id);
CREATE INDEX IF NOT EXISTS idx_credit_note_items_credit_note ON credit_note_items (credit_note_id, line_no);

DROP TRIGGER IF EXISTS trg_credit_note_items_ts ON credit_note_items;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_set_master_timestamps') THEN
        CREATE TRIGGER trg_credit_note_items_ts BEFORE INSERT OR UPDATE ON credit_note_items
            FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();
    END IF;
END $$;


-- ---------------------------------------------------------------------------
-- 3. Idempotent Column & Index Guards for Existing Deployments
-- ---------------------------------------------------------------------------
ALTER TABLE credit_notes
    ADD COLUMN IF NOT EXISTS customer_city VARCHAR(100),
    ADD COLUMN IF NOT EXISTS customer_gstin VARCHAR(15),
    ADD COLUMN IF NOT EXISTS customer_address TEXT,
    ADD COLUMN IF NOT EXISTS payment_transaction_id UUID,
    ADD COLUMN IF NOT EXISTS converted_sales_order_id UUID,
    ADD COLUMN IF NOT EXISTS converted_invoice_id UUID,
    ADD COLUMN IF NOT EXISTS converted_invoice_number VARCHAR(100),
    ADD COLUMN IF NOT EXISTS converted_date BIGINT,
    ADD COLUMN IF NOT EXISTS note_type VARCHAR(20) NOT NULL DEFAULT 'product',
    ADD COLUMN IF NOT EXISTS description TEXT,
    ADD COLUMN IF NOT EXISTS customer_product_id UUID,
    ADD COLUMN IF NOT EXISTS source_sales_order_id UUID,
    ADD COLUMN IF NOT EXISTS refunded_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS retained_advance_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS refund_status VARCHAR(30) NOT NULL DEFAULT 'None';

ALTER TABLE credit_notes ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE credit_notes ALTER COLUMN status TYPE VARCHAR(30);

DO $$
DECLARE
    c RECORD;
    has_current_status BOOLEAN;
    has_remaining_inv  BOOLEAN;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'credit_notes'::regclass
          AND conname = 'chk_cn_status'
          AND pg_get_constraintdef(oid) ILIKE '%Refund Issued%'
    ) INTO has_current_status;

    SELECT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'credit_notes'::regclass
          AND conname = 'chk_cn_remaining_invariant'
    ) INTO has_remaining_inv;

    IF NOT (has_current_status AND has_remaining_inv) THEN
        FOR c IN
            SELECT conname
            FROM pg_constraint
            WHERE conrelid = 'credit_notes'::regclass
              AND contype = 'c'
              AND (
                pg_get_constraintdef(oid) ILIKE '%status%'
                OR pg_get_constraintdef(oid) ILIKE '%adjusted_amount <= credit_amount%'
                OR pg_get_constraintdef(oid) ILIKE '%note_type%'
                OR pg_get_constraintdef(oid) ILIKE '%refund_status%'
                OR pg_get_constraintdef(oid) ILIKE '%retained_advance_amount%'
                OR pg_get_constraintdef(oid) ILIKE '%remaining_credit%'
              )
        LOOP
            EXECUTE format('ALTER TABLE credit_notes DROP CONSTRAINT IF EXISTS %I', c.conname);
        END LOOP;

        ALTER TABLE credit_notes
            ADD CONSTRAINT chk_cn_note_type CHECK (note_type IN ('product', 'direct')),
            ADD CONSTRAINT chk_cn_status CHECK (status IN ('Draft', 'Issued', 'Adjusted', 'Partially Refunded', 'Refunded', 'Refund Issued', 'Partially Settled', 'Invoiced', 'Cancelled')),
            ADD CONSTRAINT chk_cn_refund_status CHECK (refund_status IN ('None', 'Partially Refunded', 'Refunded', 'Settled to Advance')),
            ADD CONSTRAINT chk_cn_refunded_non_negative CHECK (refunded_amount >= 0 AND retained_advance_amount >= 0),
            ADD CONSTRAINT chk_cn_allocation_invariant CHECK (adjusted_amount + refunded_amount + retained_advance_amount <= credit_amount),
            ADD CONSTRAINT chk_cn_remaining_invariant CHECK (
                (status IN ('Draft', 'Cancelled') AND remaining_credit = 0)
                OR (
                    status NOT IN ('Draft', 'Cancelled')
                    AND remaining_credit = credit_amount - adjusted_amount - refunded_amount - retained_advance_amount
                )
            );
    END IF;
END $$;

ALTER TABLE credit_note_items
    ADD COLUMN IF NOT EXISTS tax_id UUID,
    ADD COLUMN IF NOT EXISTS hsn VARCHAR(15),
    ADD COLUMN IF NOT EXISTS sku VARCHAR(100),
    ADD COLUMN IF NOT EXISTS customer_product_id UUID;


-- ---------------------------------------------------------------------------
-- 4. Register Code Sequence 'CN-' (CN-00001 style) for all organizations
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    r RECORD;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_upsert_org_code_sequence') THEN
        FOR r IN SELECT organization_id FROM organizations LOOP
            PERFORM fn_upsert_org_code_sequence(r.organization_id, 'credit_notes', 'CN-');
        END LOOP;
    END IF;
END $$;
