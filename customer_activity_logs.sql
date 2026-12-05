-- ===========================================================================
-- Customer Activity Logs Schema
-- Module: Customers
-- Table: customer_activity_logs
-- Entity: src/models/entities/customer-activity-log.ts
-- ===========================================================================

CREATE TABLE IF NOT EXISTS customer_activity_logs (
    customer_activity_log_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id          UUID          NOT NULL,
    customer_id              UUID          NOT NULL,
    category                 VARCHAR(50)   NOT NULL,
    title                    VARCHAR(200)  NOT NULL,
    description              TEXT          NOT NULL,
    reference_id             VARCHAR(120),
    performed_by             UUID,
    performed_by_name        VARCHAR(150),
    created_date             BIGINT        NOT NULL,
    CONSTRAINT fk_customer_activity_logs_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customer_activity_logs_customer FOREIGN KEY (organization_id, customer_id)
        REFERENCES customers (organization_id, customer_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_customer_activity_logs_customer
    ON customer_activity_logs (organization_id, customer_id, created_date DESC);
