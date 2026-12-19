CREATE TABLE IF NOT EXISTS admin_notifications (
    notification_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID         NOT NULL,
    event_type      VARCHAR(50)  NOT NULL,
    title           VARCHAR(255) NOT NULL,
    message         TEXT         NOT NULL,
    actor_name      VARCHAR(255),
    reference_id    VARCHAR(120),
    reference_route VARCHAR(255),
    is_read         BOOLEAN      NOT NULL DEFAULT FALSE,
    created_date    BIGINT       NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_notifications_org_created
    ON admin_notifications (organization_id, created_date DESC);

CREATE INDEX IF NOT EXISTS idx_admin_notifications_org_unread
    ON admin_notifications (organization_id, is_read, created_date DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_notifications_due_reminder_daily
    ON admin_notifications (organization_id, reference_id)
    WHERE event_type = 'due_payment_reminder' AND reference_id IS NOT NULL;
