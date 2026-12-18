CREATE TABLE IF NOT EXISTS superadmin_notifications (
    notification_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type        VARCHAR(50)  NOT NULL,
    title             VARCHAR(255) NOT NULL,
    message           TEXT         NOT NULL,
    organization_name VARCHAR(255),
    actor_name        VARCHAR(255),
    reference_id      VARCHAR(120),
    reference_route   VARCHAR(255),
    is_read           BOOLEAN      NOT NULL DEFAULT FALSE,
    created_date      BIGINT       NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_superadmin_notifications_created
    ON superadmin_notifications (created_date DESC);

CREATE INDEX IF NOT EXISTS idx_superadmin_notifications_unread
    ON superadmin_notifications (is_read, created_date DESC);
