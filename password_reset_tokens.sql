-- ===========================================================================
-- Single-use hashed tokens for Staff Activation & Password Setup emails.
-- Entity: src/models/entities/password-reset-token.ts
-- ===========================================================================

CREATE TABLE IF NOT EXISTS password_reset_tokens (
    token_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  UUID         NOT NULL,
    user_id          UUID         NOT NULL,
    token_hash       VARCHAR(128) NOT NULL,
    purpose          VARCHAR(30)  NOT NULL DEFAULT 'staff_activation',
    expires_date     BIGINT       NOT NULL,
    consumed_date    BIGINT,
    created_by       UUID,
    created_date     BIGINT       NOT NULL,
    CONSTRAINT uq_prt_token_hash UNIQUE (token_hash),
    CONSTRAINT fk_prt_user FOREIGN KEY (user_id)
        REFERENCES users (user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_prt_user_purpose
    ON password_reset_tokens (user_id, purpose)
    WHERE consumed_date IS NULL;
