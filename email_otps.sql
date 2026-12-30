-- ===========================================================================
-- Email one-time codes (OTP)
-- One row per code sent. Keyed by email + purpose, not by organization or user,
-- because registration codes are sent before either exists.
-- Rows are removed by the API 24 hours after they are created.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS email_otps (
    otp_id        UUID PRIMARY KEY,
    email         VARCHAR(255) NOT NULL,
    purpose       VARCHAR(50)  NOT NULL,
    code_hash     VARCHAR(64)  NOT NULL, -- HMAC, never the code itself
    attempt_count INTEGER      NOT NULL DEFAULT 0,
    send_failed   BOOLEAN      NOT NULL DEFAULT FALSE,
    expires_date  BIGINT       NOT NULL,
    consumed_date BIGINT,
    created_date  BIGINT       NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_email_otps_email_purpose_created
    ON email_otps (email, purpose, created_date DESC);
CREATE INDEX IF NOT EXISTS idx_email_otps_created
    ON email_otps (created_date);
