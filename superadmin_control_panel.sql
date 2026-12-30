-- Super Admin Control Panel Schema (idempotent)

ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'inactive', 'suspended')),
    ADD COLUMN IF NOT EXISTS owner_user_id UUID,
    ADD COLUMN IF NOT EXISTS plan_name VARCHAR(64) DEFAULT 'Standard',
    ADD COLUMN IF NOT EXISTS suspended_at BIGINT,
    ADD COLUMN IF NOT EXISTS suspended_reason TEXT;

UPDATE organizations
SET status = 'inactive'
WHERE is_active = FALSE AND status = 'active' AND suspended_at IS NULL;

CREATE TABLE IF NOT EXISTS super_admins (
    super_admin_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username       VARCHAR(80) NOT NULL UNIQUE,
    email          VARCHAR(255) NOT NULL UNIQUE,
    full_name      VARCHAR(200) NOT NULL,
    password_hash  VARCHAR(255) NOT NULL,
    status         VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'inactive', 'suspended')),
    last_login_at  BIGINT,
    created_at     BIGINT NOT NULL,
    updated_at     BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_sessions (
    session_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    organization_id    UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
    session_identifier VARCHAR(128) NOT NULL UNIQUE,
    login_at           BIGINT NOT NULL,
    logout_at          BIGINT,
    last_seen_at       BIGINT NOT NULL,
    expires_at         BIGINT NOT NULL,
    session_status     VARCHAR(24) NOT NULL DEFAULT 'active'
        CHECK (session_status IN ('active', 'logged_out', 'expired', 'revoked')),
    logout_type        VARCHAR(24)
        CHECK (logout_type IN ('confirmed_logout', 'session_expired', 'revoked')),
    duration_seconds   INTEGER,
    device_type        VARCHAR(64),
    browser_info       VARCHAR(255),
    ip_address         VARCHAR(64)
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_org_login
    ON user_sessions (organization_id, login_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user_status
    ON user_sessions (user_id, session_status);
CREATE INDEX IF NOT EXISTS idx_user_sessions_status_expires
    ON user_sessions (session_status, expires_at);

CREATE TABLE IF NOT EXISTS login_activity_logs (
    log_id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id               UUID,
    organization_id       UUID,
    username_or_email     VARCHAR(255) NOT NULL,
    role_name             VARCHAR(100),
    session_id            UUID REFERENCES user_sessions(session_id) ON DELETE SET NULL,
    event_type            VARCHAR(32) NOT NULL
        CHECK (event_type IN ('login_success', 'login_failed', 'logout', 'session_expired', 'session_revoked')),
    authentication_result VARCHAR(20) NOT NULL
        CHECK (authentication_result IN ('success', 'failure')),
    failure_reason_code   VARCHAR(64),
    device_type           VARCHAR(64),
    browser_info          VARCHAR(255),
    ip_address            VARCHAR(64),
    event_timestamp       BIGINT NOT NULL,
    created_at            BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_activity_org_ts
    ON login_activity_logs (organization_id, event_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_login_activity_user_ts
    ON login_activity_logs (user_id, event_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_login_activity_event_ts
    ON login_activity_logs (event_type, event_timestamp DESC);

CREATE TABLE IF NOT EXISTS super_admin_audit_logs (
    audit_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    super_admin_id UUID NOT NULL REFERENCES super_admins(super_admin_id) ON DELETE RESTRICT,
    action         VARCHAR(80) NOT NULL,
    target_type    VARCHAR(50) NOT NULL,
    target_id      VARCHAR(128),
    result         VARCHAR(20) NOT NULL DEFAULT 'success',
    metadata       JSONB,
    ip_address     VARCHAR(64),
    created_at     BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sa_audit_admin_created
    ON super_admin_audit_logs (super_admin_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sa_audit_target
    ON super_admin_audit_logs (target_type, target_id, created_at DESC);

CREATE TABLE IF NOT EXISTS super_admin_settings (
    setting_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_timeout_minutes INTEGER NOT NULL DEFAULT 60,
    audit_retention_days    INTEGER NOT NULL DEFAULT 365,
    activity_retention_days INTEGER NOT NULL DEFAULT 180,
    notify_failed_logins    BOOLEAN NOT NULL DEFAULT TRUE,
    notify_new_orgs         BOOLEAN NOT NULL DEFAULT TRUE,
    dashboard_default_range VARCHAR(20) NOT NULL DEFAULT '7d',
    updated_at              BIGINT NOT NULL,
    updated_by              UUID
);

-- ===========================================================================
-- Refresh tokens and daily login activity
-- One user_sessions row per signed-in device. Only the SHA-256 hash of the
-- refresh token is stored. Each refresh moves expires_at 7 days ahead.
-- Safe to run more than once.
-- ===========================================================================

ALTER TABLE user_sessions
    ADD COLUMN IF NOT EXISTS refresh_token_hash      VARCHAR(64),
    ADD COLUMN IF NOT EXISTS prev_refresh_token_hash VARCHAR(64),
    ADD COLUMN IF NOT EXISTS refresh_rotated_at      BIGINT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_sessions_refresh_hash
    ON user_sessions (refresh_token_hash);
CREATE INDEX IF NOT EXISTS idx_user_sessions_prev_refresh_hash
    ON user_sessions (prev_refresh_token_hash);

-- 'session_active' = first use of the day (IST) by a user who did not have to log in.
ALTER TABLE login_activity_logs
    DROP CONSTRAINT IF EXISTS login_activity_logs_event_type_check;
ALTER TABLE login_activity_logs
    ADD CONSTRAINT login_activity_logs_event_type_check
        CHECK (event_type IN ('login_success', 'login_failed', 'logout', 'session_expired', 'session_revoked', 'session_active'));
