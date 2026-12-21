-- ===========================================================================
-- Web Push Notifications
-- Tables: push_subscriptions (one row per browser/device endpoint),
--         staff_notifications (server-side inbox for the staff portal)
-- ===========================================================================

CREATE TABLE IF NOT EXISTS push_subscriptions (
    subscription_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id   UUID         NOT NULL,
    user_id           UUID         NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
    endpoint          TEXT         NOT NULL,
    p256dh            TEXT         NOT NULL,
    auth              TEXT         NOT NULL,
    user_agent        VARCHAR(255),
    failure_count     INTEGER      NOT NULL DEFAULT 0,
    last_success_date BIGINT,
    created_date      BIGINT       NOT NULL,
    updated_date      BIGINT       NOT NULL,
    CONSTRAINT uq_push_subscriptions_endpoint UNIQUE (endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_org_user
    ON push_subscriptions (organization_id, user_id);

CREATE TABLE IF NOT EXISTS staff_notifications (
    notification_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID         NOT NULL,
    staff_member_id UUID         NOT NULL,
    event_type      VARCHAR(50)  NOT NULL,
    title           VARCHAR(255) NOT NULL,
    message         TEXT         NOT NULL,
    reference_id    VARCHAR(120),
    reference_route VARCHAR(255),
    is_read         BOOLEAN      NOT NULL DEFAULT FALSE,
    created_date    BIGINT       NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_staff_notifications_staff_created
    ON staff_notifications (organization_id, staff_member_id, created_date DESC);

-- One unread notification per (staff, event, record): repeat assigns of the
-- same service call do not stack up while the first one is still unread.
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_notifications_unread_ref
    ON staff_notifications (organization_id, staff_member_id, event_type, reference_id)
    WHERE is_read = FALSE AND reference_id IS NOT NULL;
