-- ===========================================================================
-- Geofencing Locations Master & GPS-Verified Attendance Logs
-- Entities:
--   - src/models/entities/geofence-location.ts
--   - src/models/entities/staff-geofence-location.ts
--   - src/models/entities/staff-member.ts (geofence_mode)
--   - src/models/entities/staff-attendance-log.ts (login/logout GPS & override)
-- Safe to run multiple times (idempotent).
-- ===========================================================================

CREATE TABLE IF NOT EXISTS geofence_locations (
    geofence_location_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID         NOT NULL,
    code                 VARCHAR(50)  NOT NULL,
    name                 VARCHAR(150) NOT NULL,
    description          TEXT,
    address              TEXT,
    is_everywhere        BOOLEAN      NOT NULL DEFAULT FALSE,
    latitude             NUMERIC(10,7),
    longitude            NUMERIC(10,7),
    radius_meters        INTEGER      NOT NULL DEFAULT 100,
    is_active            BOOLEAN      NOT NULL DEFAULT TRUE,
    is_deleted           BOOLEAN      NOT NULL DEFAULT FALSE,
    created_by           UUID,
    updated_by           UUID,
    created_date         BIGINT       NOT NULL,
    updated_date         BIGINT       NOT NULL,
    CHECK (
        is_everywhere = TRUE
        OR (
            latitude IS NOT NULL
            AND longitude IS NOT NULL
            AND latitude BETWEEN -90 AND 90
            AND longitude BETWEEN -180 AND 180
            AND radius_meters BETWEEN 10 AND 50000
        )
    ),
    CONSTRAINT fk_geofence_locations_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_geofence_org_code
    ON geofence_locations (organization_id, code)
    WHERE is_deleted = FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_geofence_org_everywhere
    ON geofence_locations (organization_id)
    WHERE is_everywhere = TRUE AND is_deleted = FALSE;

CREATE INDEX IF NOT EXISTS idx_geofence_org_active
    ON geofence_locations (organization_id, is_active)
    WHERE is_deleted = FALSE;

CREATE TABLE IF NOT EXISTS staff_geofence_locations (
    staff_member_id      UUID NOT NULL,
    geofence_location_id UUID NOT NULL,
    organization_id      UUID NOT NULL,
    PRIMARY KEY (staff_member_id, geofence_location_id),
    CONSTRAINT fk_staff_geofence_staff FOREIGN KEY (staff_member_id)
        REFERENCES staff_members (staff_member_id) ON DELETE CASCADE,
    CONSTRAINT fk_staff_geofence_location FOREIGN KEY (geofence_location_id)
        REFERENCES geofence_locations (geofence_location_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_staff_geofence_org_loc
    ON staff_geofence_locations (organization_id, geofence_location_id);

-- Staff geofencing policy (default everywhere so existing staff keep working)
ALTER TABLE staff_members
    ADD COLUMN IF NOT EXISTS geofence_mode VARCHAR(20) NOT NULL DEFAULT 'everywhere';

DO $$
BEGIN
    ALTER TABLE staff_members
        ADD CONSTRAINT chk_staff_members_geofence_mode
        CHECK (geofence_mode IN ('everywhere', 'restricted'));
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- Separate Punch-In and Punch-Out GPS + Geofence + Admin Override audit columns
ALTER TABLE staff_attendance_logs
    ADD COLUMN IF NOT EXISTS login_latitude          NUMERIC(10,7),
    ADD COLUMN IF NOT EXISTS login_longitude         NUMERIC(10,7),
    ADD COLUMN IF NOT EXISTS login_accuracy_meters   NUMERIC(8,2),
    ADD COLUMN IF NOT EXISTS login_geofence_id       UUID REFERENCES geofence_locations (geofence_location_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS login_geofence_name     VARCHAR(150),
    ADD COLUMN IF NOT EXISTS login_distance_meters   NUMERIC(10,2),
    ADD COLUMN IF NOT EXISTS login_source            VARCHAR(24) NOT NULL DEFAULT 'staff_portal',
    ADD COLUMN IF NOT EXISTS login_override_by       UUID,
    ADD COLUMN IF NOT EXISTS login_override_reason   TEXT,
    ADD COLUMN IF NOT EXISTS logout_latitude         NUMERIC(10,7),
    ADD COLUMN IF NOT EXISTS logout_longitude        NUMERIC(10,7),
    ADD COLUMN IF NOT EXISTS logout_accuracy_meters  NUMERIC(8,2),
    ADD COLUMN IF NOT EXISTS logout_geofence_id      UUID REFERENCES geofence_locations (geofence_location_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS logout_geofence_name    VARCHAR(150),
    ADD COLUMN IF NOT EXISTS logout_distance_meters  NUMERIC(10,2),
    ADD COLUMN IF NOT EXISTS logout_source           VARCHAR(24),
    ADD COLUMN IF NOT EXISTS logout_override_by      UUID,
    ADD COLUMN IF NOT EXISTS logout_override_reason  TEXT;

DO $$
BEGIN
    ALTER TABLE staff_attendance_logs
        ADD CONSTRAINT chk_staff_att_login_source
        CHECK (login_source IN ('staff_portal', 'admin_override'));
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    ALTER TABLE staff_attendance_logs
        ADD CONSTRAINT chk_staff_att_logout_source
        CHECK (logout_source IS NULL OR logout_source IN ('staff_portal', 'admin_override'));
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_staff_att_logs_org_work_date
    ON staff_attendance_logs (organization_id, work_date DESC)
    WHERE is_deleted = FALSE;

-- Auto-seed default "Everywhere (Unrestricted)" geofence option for every existing org
DO $$
BEGIN
    INSERT INTO geofence_locations (
        organization_id, code, name, description, is_everywhere,
        latitude, longitude, radius_meters, is_active, is_deleted,
        created_date, updated_date
    )
    SELECT
        o.organization_id,
        'GEO-ALL',
        'Everywhere (Unrestricted)',
        'Default system policy allowing punch-in and punch-out from any GPS location while recording coordinates.',
        TRUE,
        NULL,
        NULL,
        0,
        TRUE,
        FALSE,
        EXTRACT(EPOCH FROM NOW())::BIGINT,
        EXTRACT(EPOCH FROM NOW())::BIGINT
    FROM organizations o
    WHERE NOT EXISTS (
        SELECT 1
        FROM geofence_locations g
        WHERE g.organization_id = o.organization_id
          AND g.is_everywhere = TRUE
          AND g.is_deleted = FALSE
    );
EXCEPTION
    WHEN OTHERS THEN NULL;
END $$;
