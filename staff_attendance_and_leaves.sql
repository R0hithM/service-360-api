-- ===========================================================================
-- Staff Attendance, Breaks & Leave Requests Schema
-- Module: Staff Management (Service 360 ERP)
-- Tables: staff_attendance_logs, staff_attendance_breaks, staff_leave_requests
-- ===========================================================================

ALTER TABLE staff_members
    ADD COLUMN IF NOT EXISTS weekly_off_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS weekly_off_weekday INTEGER NOT NULL DEFAULT 6;

CREATE TABLE IF NOT EXISTS staff_attendance_logs (
    attendance_log_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID        NOT NULL,
    staff_member_id       UUID        NOT NULL,
    work_date             VARCHAR(10) NOT NULL,
    status                VARCHAR(20) NOT NULL DEFAULT 'Present',
    login_at              BIGINT,
    logout_at             BIGINT,
    location              TEXT,
    gross_minutes         INTEGER     NOT NULL DEFAULT 0,
    total_break_minutes   INTEGER     NOT NULL DEFAULT 0,
    net_minutes           INTEGER     NOT NULL DEFAULT 0,
    week_off_moved_from   VARCHAR(10),
    week_off_moved_reason TEXT,
    is_deleted            BOOLEAN     NOT NULL DEFAULT FALSE,
    created_by            UUID,
    updated_by            UUID,
    created_date          BIGINT      NOT NULL,
    updated_date          BIGINT      NOT NULL,
    CHECK (status IN ('Present', 'Late', 'Half Day', 'Absent', 'Week Off', 'Leave', 'Upcoming')),
    CONSTRAINT fk_staff_att_logs_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_staff_att_logs_staff FOREIGN KEY (staff_member_id)
        REFERENCES staff_members (staff_member_id) ON DELETE CASCADE
);

DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN (
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'staff_attendance_logs'::regclass AND contype = 'c'
    ) LOOP
        EXECUTE 'ALTER TABLE staff_attendance_logs DROP CONSTRAINT ' || quote_ident(r.conname);
    END LOOP;
    ALTER TABLE staff_attendance_logs
        ADD CONSTRAINT chk_staff_att_logs_status
        CHECK (status IN ('Present', 'Late', 'Half Day', 'Absent', 'Week Off', 'Leave', 'Upcoming'));
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_att_logs_staff_date
    ON staff_attendance_logs (organization_id, staff_member_id, work_date)
    WHERE is_deleted = FALSE;

CREATE INDEX IF NOT EXISTS idx_staff_att_logs_org_staff_date
    ON staff_attendance_logs (organization_id, staff_member_id, work_date)
    WHERE is_deleted = FALSE;

CREATE TABLE IF NOT EXISTS staff_attendance_breaks (
    attendance_break_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID        NOT NULL,
    attendance_log_id   UUID        NOT NULL,
    staff_member_id     UUID        NOT NULL,
    break_type          VARCHAR(30) NOT NULL DEFAULT 'Short Break',
    requested_at        BIGINT      NOT NULL,
    request_status      VARCHAR(20) NOT NULL DEFAULT 'Approved',
    planned_minutes     INTEGER     NOT NULL DEFAULT 15,
    started_at          BIGINT,
    ended_at            BIGINT,
    duration_minutes    INTEGER     NOT NULL DEFAULT 0,
    is_deleted          BOOLEAN     NOT NULL DEFAULT FALSE,
    created_by          UUID,
    updated_by          UUID,
    created_date        BIGINT      NOT NULL,
    updated_date        BIGINT      NOT NULL,
    CHECK (break_type IN ('Lunch', 'Short Break', 'Personal')),
    CHECK (request_status IN ('Pending', 'Approved', 'Rejected')),
    CONSTRAINT fk_staff_att_breaks_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_staff_att_breaks_log FOREIGN KEY (attendance_log_id)
        REFERENCES staff_attendance_logs (attendance_log_id) ON DELETE CASCADE,
    CONSTRAINT fk_staff_att_breaks_staff FOREIGN KEY (staff_member_id)
        REFERENCES staff_members (staff_member_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_staff_att_breaks_log
    ON staff_attendance_breaks (organization_id, attendance_log_id)
    WHERE is_deleted = FALSE;

CREATE TABLE IF NOT EXISTS staff_leave_requests (
    leave_request_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  UUID          NOT NULL,
    staff_member_id  UUID          NOT NULL,
    code             VARCHAR(50)   NOT NULL,
    leave_type       VARCHAR(30)   NOT NULL DEFAULT 'Full Day Leave',
    from_date        VARCHAR(10)   NOT NULL,
    to_date          VARCHAR(10)   NOT NULL,
    days             NUMERIC(5, 2) NOT NULL DEFAULT 1,
    is_half_day      BOOLEAN       NOT NULL DEFAULT FALSE,
    reason           TEXT          NOT NULL,
    status           VARCHAR(20)   NOT NULL DEFAULT 'Pending',
    reviewed_by      UUID,
    reviewed_at      BIGINT,
    is_deleted       BOOLEAN       NOT NULL DEFAULT FALSE,
    created_by       UUID,
    updated_by       UUID,
    created_date     BIGINT        NOT NULL,
    updated_date     BIGINT        NOT NULL,
    CHECK (leave_type IN ('Full Day Leave', 'Half Day Leave')),
    CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Cancelled')),
    CONSTRAINT fk_staff_leaves_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_staff_leaves_staff FOREIGN KEY (staff_member_id)
        REFERENCES staff_members (staff_member_id) ON DELETE CASCADE,
    CONSTRAINT uq_staff_leaves_org_code UNIQUE (organization_id, code)
);

ALTER TABLE staff_leave_requests
    ADD COLUMN IF NOT EXISTS leave_type VARCHAR(30) NOT NULL DEFAULT 'Full Day Leave',
    ADD COLUMN IF NOT EXISTS from_date VARCHAR(10),
    ADD COLUMN IF NOT EXISTS to_date VARCHAR(10),
    ADD COLUMN IF NOT EXISTS days NUMERIC(5, 2) NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS is_half_day BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS reviewed_by UUID,
    ADD COLUMN IF NOT EXISTS reviewed_at BIGINT,
    ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'staff_leave_requests' AND column_name = 'applied_date'
    ) THEN
        ALTER TABLE staff_leave_requests ALTER COLUMN applied_date DROP NOT NULL;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_staff_leaves_org_staff
    ON staff_leave_requests (organization_id, staff_member_id, from_date, to_date)
    WHERE is_deleted = FALSE;
