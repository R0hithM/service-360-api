-- ===========================================================================
-- Follow-ups Schema (Unified Lead, Onboarded Customer & Manual Follow-ups)
-- Module: Follow-ups & Sales Pipeline (Service 360 ERP)
-- Table: follow_ups
-- Entity: src/models/entities/follow-up.ts
-- Sequence Code Prefix: FU (e.g. FU00001)
-- ===========================================================================

CREATE TABLE IF NOT EXISTS follow_ups (
    follow_up_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id    UUID          NOT NULL,
    code               VARCHAR(50)   NOT NULL,
    source_type        VARCHAR(20)   NOT NULL DEFAULT 'manual',
    lead_id            UUID,
    lead_followup_id   UUID,
    customer_id        UUID,
    converted_lead_id  UUID,
    contact_name       VARCHAR(255)  NOT NULL,
    phone              VARCHAR(30)   NOT NULL,
    product_interest   VARCHAR(255),
    address            TEXT,
    channel            VARCHAR(30)   NOT NULL DEFAULT 'Call',
    scheduled_at       BIGINT        NOT NULL,
    status             VARCHAR(20)   NOT NULL DEFAULT 'Scheduled',
    notes              TEXT,
    outcome            TEXT,
    completed_at       BIGINT,
    is_deleted         BOOLEAN       NOT NULL DEFAULT FALSE,
    created_by         UUID,
    updated_by         UUID,
    created_date       BIGINT        NOT NULL,
    updated_date       BIGINT        NOT NULL,
    CHECK (source_type IN ('lead', 'customer', 'manual')),
    CHECK (status IN ('Scheduled', 'Missed', 'Completed', 'Pending', 'Cancelled')),
    CONSTRAINT fk_follow_ups_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_follow_ups_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_follow_ups_lead FOREIGN KEY (lead_id)
        REFERENCES leads (lead_id) ON DELETE SET NULL,
    CONSTRAINT fk_follow_ups_lead_followup FOREIGN KEY (lead_followup_id)
        REFERENCES lead_followups (lead_followup_id) ON DELETE SET NULL,
    CONSTRAINT fk_follow_ups_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT fk_follow_ups_converted_lead FOREIGN KEY (converted_lead_id)
        REFERENCES leads (lead_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_follow_ups_org_scheduled
    ON follow_ups (organization_id, scheduled_at DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_follow_ups_lead
    ON follow_ups (organization_id, lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_follow_ups_customer
    ON follow_ups (organization_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_follow_ups_lead_followup
    ON follow_ups (lead_followup_id) WHERE lead_followup_id IS NOT NULL AND is_deleted = FALSE;
