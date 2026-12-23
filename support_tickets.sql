CREATE TABLE IF NOT EXISTS support_tickets (
    ticket_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_number          VARCHAR(30)  NOT NULL,
    organization_id        UUID         NOT NULL,
    organization_name      VARCHAR(255),
    submitted_by_user_id   UUID         NOT NULL,
    submitted_by_name      VARCHAR(255) NOT NULL,
    submitted_by_email     VARCHAR(255),
    submitted_by_phone     VARCHAR(30),
    portal_source          VARCHAR(20)  NOT NULL DEFAULT 'admin',
    category               VARCHAR(60)  NOT NULL,
    module_name            VARCHAR(80)  NOT NULL DEFAULT 'General',
    priority               VARCHAR(20)  NOT NULL DEFAULT 'Medium',
    subject                VARCHAR(255) NOT NULL,
    description            TEXT         NOT NULL,
    image_url              TEXT,
    status                 VARCHAR(30)  NOT NULL DEFAULT 'Open',
    superadmin_notes       TEXT,
    resolved_at            BIGINT,
    created_date           BIGINT       NOT NULL,
    updated_date           BIGINT       NOT NULL
);

ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS image_url TEXT;

CREATE INDEX IF NOT EXISTS idx_support_tickets_org_created
    ON support_tickets (organization_id, created_date DESC);

CREATE INDEX IF NOT EXISTS idx_support_tickets_status_created
    ON support_tickets (status, created_date DESC);
