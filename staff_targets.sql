-- ===========================================================================
-- Staff Targets & User Attribution Schema
-- Module: Staff Performance & Targets (Service 360 ERP)
-- Tables: staff_targets (+ staff_members.user_id nullable link)
-- ===========================================================================

ALTER TABLE staff_members
    ADD COLUMN IF NOT EXISTS user_id UUID;

CREATE INDEX IF NOT EXISTS idx_staff_members_org_user
    ON staff_members (organization_id, user_id)
    WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS staff_targets (
    staff_target_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  UUID           NOT NULL,
    staff_member_id  UUID           NOT NULL,
    target_month     VARCHAR(7)     NOT NULL,
    metric_key       VARCHAR(60)    NOT NULL,
    metric_label     VARCHAR(120)   NOT NULL,
    unit             VARCHAR(20)    NOT NULL DEFAULT 'count',
    target_value     NUMERIC(14, 2) NOT NULL DEFAULT 0,
    weightage        NUMERIC(5, 2)           DEFAULT 0,
    incentive_note   TEXT,
    is_active        BOOLEAN        NOT NULL DEFAULT TRUE,
    is_deleted       BOOLEAN        NOT NULL DEFAULT FALSE,
    created_by       UUID,
    updated_by       UUID,
    created_date     BIGINT         NOT NULL,
    updated_date     BIGINT         NOT NULL,
    CHECK (target_value >= 0),
    CHECK (weightage IS NULL OR (weightage >= 0 AND weightage <= 100))
);

CREATE INDEX IF NOT EXISTS idx_staff_targets_org_month
    ON staff_targets (organization_id, target_month);

CREATE INDEX IF NOT EXISTS idx_staff_targets_org_staff_month
    ON staff_targets (organization_id, staff_member_id, target_month);

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_targets_active_metric
    ON staff_targets (organization_id, staff_member_id, target_month, metric_key)
    WHERE is_deleted = FALSE;
