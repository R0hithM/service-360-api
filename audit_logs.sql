-- ===========================================================================
-- Audit Logs (Organization-scoped activity, login/logout, edit diff trail)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS audit_logs (
    audit_log_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID         NOT NULL,
    actor_user_id   UUID,
    actor_name      VARCHAR(150) NOT NULL,
    actor_role      VARCHAR(100),
    staff_id        UUID,
    module          VARCHAR(60)  NOT NULL,
    action          VARCHAR(40)  NOT NULL,
    entity_type     VARCHAR(60)  NOT NULL,
    entity_id       VARCHAR(120),
    entity_label    VARCHAR(255),
    description     TEXT         NOT NULL,
    severity        VARCHAR(20)  NOT NULL DEFAULT 'info',
    status          VARCHAR(20)  NOT NULL DEFAULT 'Success',
    old_value       JSONB,
    new_value       JSONB,
    ip_address      VARCHAR(64),
    user_agent      VARCHAR(255),
    created_date    BIGINT       NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created
    ON audit_logs (organization_id, created_date DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_module_action
    ON audit_logs (organization_id, module, action);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_actor
    ON audit_logs (organization_id, actor_user_id);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_entity
    ON audit_logs (organization_id, entity_type, entity_id, created_date DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_staff
    ON audit_logs (organization_id, staff_id, created_date DESC);
