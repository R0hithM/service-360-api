-- ===========================================================================
-- Platform Super Admin — Organization Usage, Storage, Activity & Limits
-- ===========================================================================

CREATE TABLE IF NOT EXISTS organization_usage_snapshots (
    organization_id         UUID PRIMARY KEY REFERENCES organizations(organization_id) ON DELETE CASCADE,
    total_users             INTEGER NOT NULL DEFAULT 0,
    active_users            INTEGER NOT NULL DEFAULT 0,
    disabled_users          INTEGER NOT NULL DEFAULT 0,
    total_customers         INTEGER NOT NULL DEFAULT 0,
    total_leads             INTEGER NOT NULL DEFAULT 0,
    total_products          INTEGER NOT NULL DEFAULT 0,
    total_inventory_records INTEGER NOT NULL DEFAULT 0,
    total_invoices          INTEGER NOT NULL DEFAULT 0,
    total_quotations        INTEGER NOT NULL DEFAULT 0,
    total_service_requests  INTEGER NOT NULL DEFAULT 0,
    database_size_bytes     BIGINT  NOT NULL DEFAULT 0,
    customer_db_bytes       BIGINT  NOT NULL DEFAULT 0,
    invoice_db_bytes        BIGINT  NOT NULL DEFAULT 0,
    product_db_bytes        BIGINT  NOT NULL DEFAULT 0,
    service_db_bytes        BIGINT  NOT NULL DEFAULT 0,
    other_db_bytes          BIGINT  NOT NULL DEFAULT 0,
    file_storage_bytes      BIGINT  NOT NULL DEFAULT 0,
    file_count              INTEGER NOT NULL DEFAULT 0,
    calculated_at           BIGINT  NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_org_usage_snapshots_db_bytes
    ON organization_usage_snapshots (database_size_bytes DESC);

CREATE INDEX IF NOT EXISTS idx_org_usage_snapshots_file_bytes
    ON organization_usage_snapshots (file_storage_bytes DESC);

CREATE TABLE IF NOT EXISTS organization_storage_breakdown (
    storage_breakdown_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID         NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
    storage_category     VARCHAR(64)  NOT NULL,
    file_count           INTEGER      NOT NULL DEFAULT 0,
    storage_size_bytes   BIGINT       NOT NULL DEFAULT 0,
    calculated_at        BIGINT       NOT NULL,
    UNIQUE (organization_id, storage_category)
);

CREATE INDEX IF NOT EXISTS idx_org_storage_breakdown_org
    ON organization_storage_breakdown (organization_id, storage_size_bytes DESC);

CREATE TABLE IF NOT EXISTS organization_activity_logs (
    activity_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID         NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
    user_id         UUID,
    actor_name      VARCHAR(255),
    activity_type   VARCHAR(64)  NOT NULL,
    description     TEXT         NOT NULL,
    reference_id    VARCHAR(120),
    created_at      BIGINT       NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_org_activity_logs_org_created
    ON organization_activity_logs (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_org_activity_logs_user_created
    ON organization_activity_logs (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_org_activity_logs_type_created
    ON organization_activity_logs (activity_type, created_at DESC);

CREATE TABLE IF NOT EXISTS organization_usage_limits (
    organization_id        UUID PRIMARY KEY REFERENCES organizations(organization_id) ON DELETE CASCADE,
    max_users              INTEGER,
    max_customers          INTEGER,
    max_invoices           INTEGER,
    max_database_bytes     BIGINT,
    max_file_storage_bytes BIGINT,
    enforce_limits         BOOLEAN NOT NULL DEFAULT FALSE,
    updated_by             UUID,
    updated_at             BIGINT  NOT NULL
);
