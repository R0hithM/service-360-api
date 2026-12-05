-- ===========================================================================
-- Customer Notes Schema
-- Module: Customers
-- Table: customer_notes
-- Entity: src/models/entities/customer-note.ts
-- ===========================================================================

CREATE TABLE IF NOT EXISTS customer_notes (
    customer_note_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id   UUID          NOT NULL,
    customer_id       UUID          NOT NULL,
    title             VARCHAR(200),
    description       TEXT          NOT NULL,
    created_by        UUID,
    created_by_name   VARCHAR(150),
    updated_by        UUID,
    is_deleted        BOOLEAN       NOT NULL DEFAULT FALSE,
    created_date      BIGINT        NOT NULL,
    updated_date      BIGINT        NOT NULL,
    CONSTRAINT fk_customer_notes_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customer_notes_customer FOREIGN KEY (organization_id, customer_id)
        REFERENCES customers (organization_id, customer_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_customer_notes_customer
    ON customer_notes (organization_id, customer_id, created_date DESC)
    WHERE is_deleted = FALSE;
