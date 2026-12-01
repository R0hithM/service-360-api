-- ===========================================================================
-- Customer Refunds & Advance Refund Allocations Schema
-- Module: Credit Notes, Advance Payments & Refund Management (Service 360 ERP)
-- Tables: customer_refunds, customer_refund_allocations
-- Sequence Code Prefix: RFD- (e.g. RFD-00001)
-- Deployment Order: Run AFTER credit_notes.sql & payment_transactions DDL.
--   Canonical full schema lives in POSTGRES_DB.sql (and db.sql); src/config/db.ts
--   enforces idempotent runtime creation on startup.
-- Entities: src/models/entities/customer-refund.ts,
--           src/models/entities/customer-refund-allocation.ts
-- ===========================================================================

CREATE TABLE IF NOT EXISTS customer_refunds (
    refund_id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id            UUID          NOT NULL,
    code                       VARCHAR(40)   NOT NULL,
    customer_id                UUID,
    refund_source              VARCHAR(30)   NOT NULL,
    credit_note_id             UUID,
    requested_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    refund_amount              NUMERIC(12,2) NOT NULL DEFAULT 0,
    retained_to_advance_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    unsettled_balance_snapshot NUMERIC(12,2) NOT NULL DEFAULT 0,
    eligible_before            NUMERIC(12,2) NOT NULL DEFAULT 0,
    eligible_after             NUMERIC(12,2) NOT NULL DEFAULT 0,
    payment_mode_id            UUID,
    payment_mode               VARCHAR(100)  NOT NULL,
    reference_no               VARCHAR(120),
    refund_date                BIGINT        NOT NULL,
    notes                      TEXT,
    status                     VARCHAR(30)   NOT NULL DEFAULT 'Completed',
    idempotency_key            VARCHAR(100),
    is_deleted                 BOOLEAN       NOT NULL DEFAULT FALSE,
    created_by                 UUID,
    updated_by                 UUID,
    created_date               BIGINT        NOT NULL,
    updated_date               BIGINT        NOT NULL,

    CHECK (requested_amount >= 0),
    CHECK (refund_amount >= 0),
    CHECK (retained_to_advance_amount >= 0),
    CHECK (refund_amount > 0 OR retained_to_advance_amount > 0),
    CHECK (unsettled_balance_snapshot >= 0),
    CHECK (eligible_before >= 0),
    CHECK (eligible_after >= 0),
    CHECK (refund_source IN ('credit_note', 'advance_payment')),
    CHECK (status IN ('Completed', 'Reversed', 'Cancelled')),

    CONSTRAINT fk_customer_refunds_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_customer_refunds_org_id UNIQUE (organization_id, refund_id),
    CONSTRAINT uq_customer_refunds_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_customer_refunds_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_refunds_credit_note FOREIGN KEY (credit_note_id)
        REFERENCES credit_notes (credit_note_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customer_refunds_payment_mode FOREIGN KEY (payment_mode_id)
        REFERENCES payment_modes (payment_mode_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_refunds_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_refunds_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_customer_refunds_org ON customer_refunds (organization_id);
CREATE INDEX IF NOT EXISTS idx_customer_refunds_customer ON customer_refunds (organization_id, customer_id, refund_date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_customer_refunds_org_date ON customer_refunds (organization_id, refund_date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_customer_refunds_cn ON customer_refunds (organization_id, credit_note_id) WHERE credit_note_id IS NOT NULL AND is_deleted = FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_refunds_idempotency
    ON customer_refunds (organization_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND is_deleted = FALSE;

DROP TRIGGER IF EXISTS trg_customer_refunds_ts ON customer_refunds;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_set_master_timestamps') THEN
        CREATE TRIGGER trg_customer_refunds_ts BEFORE INSERT OR UPDATE ON customer_refunds
            FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS customer_refund_allocations (
    allocation_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id        UUID          NOT NULL,
    refund_id              UUID          NOT NULL,
    source_type            VARCHAR(30)   NOT NULL,
    credit_note_id         UUID,
    payment_transaction_id UUID,
    allocated_amount       NUMERIC(12,2) NOT NULL,
    created_date           BIGINT        NOT NULL,

    CHECK (allocated_amount > 0),
    CHECK (source_type IN ('direct_credit_note', 'retained_product_cn', 'unallocated_payment_txn')),

    CONSTRAINT fk_refund_alloc_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_refund_alloc_refund FOREIGN KEY (refund_id)
        REFERENCES customer_refunds (refund_id) ON DELETE CASCADE,
    CONSTRAINT fk_refund_alloc_cn FOREIGN KEY (credit_note_id)
        REFERENCES credit_notes (credit_note_id) ON DELETE RESTRICT,
    CONSTRAINT fk_refund_alloc_ptxn FOREIGN KEY (payment_transaction_id)
        REFERENCES payment_transactions (payment_transaction_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_refund_alloc_org ON customer_refund_allocations (organization_id);
CREATE INDEX IF NOT EXISTS idx_refund_alloc_refund ON customer_refund_allocations (refund_id);
CREATE INDEX IF NOT EXISTS idx_refund_alloc_cn ON customer_refund_allocations (credit_note_id) WHERE credit_note_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_refund_alloc_ptxn ON customer_refund_allocations (payment_transaction_id) WHERE payment_transaction_id IS NOT NULL;

DO $$
DECLARE
    r RECORD;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_upsert_org_code_sequence') THEN
        FOR r IN SELECT organization_id FROM organizations LOOP
            PERFORM fn_upsert_org_code_sequence(r.organization_id, 'customer_refunds', 'RFD-');
        END LOOP;
    END IF;
END $$;
