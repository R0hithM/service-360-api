-- ===========================================================================
-- Calendar Events Schema (Custom Scheduled Events & Dispatch Tasks)
-- Module: Calendar & Dispatch (Service 360 ERP)
-- Table: calendar_events
-- Entity: src/models/entities/calendar-event.ts
-- Sequence Code Prefix: EVT (e.g. EVT00001)
-- ===========================================================================

CREATE TABLE IF NOT EXISTS calendar_events (
    calendar_event_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id    UUID          NOT NULL,
    code               VARCHAR(50)   NOT NULL,
    title              VARCHAR(255)  NOT NULL,
    category           VARCHAR(100)  NOT NULL,
    category_id        UUID,
    date_str           VARCHAR(20)   NOT NULL,
    start_hour         INTEGER       NOT NULL DEFAULT 9,
    duration_hours     INTEGER       NOT NULL DEFAULT 2,
    technician_id      UUID,
    technician_name    VARCHAR(150)  NOT NULL,
    status             VARCHAR(30)   NOT NULL DEFAULT 'Scheduled',
    remarks            TEXT,
    reschedule_reason  TEXT,
    completed_at       BIGINT,
    is_deleted         BOOLEAN       NOT NULL DEFAULT FALSE,
    created_by         UUID,
    updated_by         UUID,
    created_date       BIGINT        NOT NULL,
    updated_date       BIGINT        NOT NULL,
    CHECK (start_hour >= 0 AND start_hour <= 23),
    CHECK (duration_hours >= 1 AND duration_hours <= 24),
    CHECK (status IN ('Pending', 'Scheduled', 'In Progress', 'Completed', 'Cancelled')),
    CONSTRAINT fk_calendar_events_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_calendar_events_org_code UNIQUE (organization_id, code)
);

CREATE INDEX IF NOT EXISTS idx_calendar_events_org_date
    ON calendar_events (organization_id, date_str) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_calendar_events_tech
    ON calendar_events (organization_id, technician_id) WHERE technician_id IS NOT NULL;
