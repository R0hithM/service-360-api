CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =============================================================================
-- Service360 - Core Schema (Multi-Tenant)
-- File:        POSTGRES_DB.sql
-- Target DB:   PostgreSQL 13+ (gen_random_uuid() is built-in core since PG13;
--              pgcrypto loaded for backward compatibility / extra helpers).
-- RE-RUNNABLE: Non-destructive idempotency. CREATE TABLE/INDEX IF NOT EXISTS,
--              DROP TRIGGER/CONSTRAINT IF EXISTS before recreating, and
--              INSERT ... ON CONFLICT DO NOTHING for seed rows. Existing data
--              is never dropped; on a fresh DB every guard is a no-op.
-- =============================================================================

-- Reusable trigger: sets created_date on INSERT, updated_date on UPDATE.
-- Defined early so organizations/roles/users can reuse it alongside masters.
CREATE OR REPLACE FUNCTION fn_set_master_timestamps()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.created_date := EXTRACT(EPOCH FROM NOW())::BIGINT;
        NEW.updated_date := NEW.created_date;
    ELSIF TG_OP = 'UPDATE' THEN
        NEW.updated_date := EXTRACT(EPOCH FROM NOW())::BIGINT;
        NEW.created_date := OLD.created_date;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- organizations (India-only tenant profile)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS organizations (
    organization_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    legal_name VARCHAR(255),
    slug VARCHAR(100) NOT NULL,
    gstin VARCHAR(15),
    pan VARCHAR(10),
    contact_email VARCHAR(255),
    contact_mobile VARCHAR(20),
    website VARCHAR(255),
    address_line1 VARCHAR(255),
    address_line2 VARCHAR(255),
    city VARCHAR(100),
    state VARCHAR(100),
    zip_code VARCHAR(20),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_date BIGINT NOT NULL,
    updated_date BIGINT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_organizations_slug ON organizations (slug);
DROP TRIGGER IF EXISTS trg_organizations_ts ON organizations;
CREATE TRIGGER trg_organizations_ts BEFORE INSERT OR UPDATE ON organizations
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- permissions (global catalog; created_date only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS permissions (
    permission_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(100) NOT NULL,
    name VARCHAR(150) NOT NULL,
    description TEXT,
    module VARCHAR(50) NOT NULL,
    created_date BIGINT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_permissions_code ON permissions (code);

-- ---------------------------------------------------------------------------
-- roles (per organization)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles (
    role_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    is_system BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_date BIGINT NOT NULL,
    updated_date BIGINT NOT NULL,
    created_by UUID,
    updated_by UUID,
    CONSTRAINT uq_roles_organization_id_role_id UNIQUE (organization_id, role_id),
    CONSTRAINT uq_roles_organization_id_name UNIQUE (organization_id, name)
);

CREATE INDEX IF NOT EXISTS idx_roles_organization_id ON roles (organization_id);
DROP TRIGGER IF EXISTS trg_roles_ts ON roles;
CREATE TRIGGER trg_roles_ts BEFORE INSERT OR UPDATE ON roles
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- users
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    user_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    role_id UUID NOT NULL,
    first_name VARCHAR(100) NOT NULL,
    last_name VARCHAR(100) NOT NULL,
    email VARCHAR(255) NOT NULL,
    mobile_number VARCHAR(20),
    password_hash VARCHAR(255) NOT NULL,
    last_login_date BIGINT,
    email_verified_date BIGINT,
    mobile_verified_date BIGINT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_date BIGINT NOT NULL,
    updated_date BIGINT NOT NULL,
    created_by UUID,
    updated_by UUID,
    CONSTRAINT fk_users_organization
        FOREIGN KEY (organization_id) REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_users_org_role
        FOREIGN KEY (organization_id, role_id) REFERENCES roles (organization_id, role_id) ON DELETE RESTRICT,
    CONSTRAINT fk_users_created_by
        FOREIGN KEY (created_by) REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_users_updated_by
        FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users (email);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_mobile_number ON users (mobile_number) WHERE mobile_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_organization_id ON users (organization_id);
CREATE INDEX IF NOT EXISTS idx_users_role_id ON users (role_id);
DROP TRIGGER IF EXISTS trg_users_ts ON users;
CREATE TRIGGER trg_users_ts BEFORE INSERT OR UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- roles.created_by/updated_by -> users (added after users exists; guarded for re-runs)
ALTER TABLE roles
    DROP CONSTRAINT IF EXISTS fk_roles_created_by,
    DROP CONSTRAINT IF EXISTS fk_roles_updated_by;
ALTER TABLE roles
    ADD CONSTRAINT fk_roles_created_by
        FOREIGN KEY (created_by) REFERENCES users (user_id) ON DELETE SET NULL,
    ADD CONSTRAINT fk_roles_updated_by
        FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------------
-- role_permissions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS role_permissions (
    role_id UUID NOT NULL REFERENCES roles (role_id) ON DELETE CASCADE,
    permission_id UUID NOT NULL REFERENCES permissions (permission_id) ON DELETE CASCADE,
    PRIMARY KEY (role_id, permission_id)
);

-- ---------------------------------------------------------------------------
-- user_permissions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_permissions (
    user_id UUID NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
    permission_id UUID NOT NULL REFERENCES permissions (permission_id) ON DELETE CASCADE,
    is_granted BOOLEAN NOT NULL DEFAULT TRUE,
    PRIMARY KEY (user_id, permission_id)
);

-- ---------------------------------------------------------------------------
-- permission catalog (developer-seeded; idempotent)
-- ---------------------------------------------------------------------------
INSERT INTO permissions (code, name, description, module, created_date) VALUES
    ('users:create', 'Create users', 'Create users in the organization', 'users', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('users:read',   'Read users',   'List and view users', 'users', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('users:update', 'Update users', 'Update users', 'users', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('users:delete', 'Delete users', 'Deactivate or delete users', 'users', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('roles:create', 'Create roles', 'Create custom roles', 'roles', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('roles:read',   'Read roles',   'List and view roles', 'roles', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('roles:update', 'Update roles', 'Update roles and their permissions', 'roles', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('roles:delete', 'Delete roles', 'Delete custom (non-system) roles', 'roles', EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (code) DO NOTHING;

-- ===========================================================================
-- Master data: ready master tables + audit log. The shared trigger function
-- fn_set_master_timestamps() is already defined above. No seed data - tables
-- start empty.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- locations  (Zone & Main Area Master; main_areas is a TEXT array)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS locations (
    location_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    main_areas      TEXT[],
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    icon            VARCHAR(50),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_locations_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_locations_org_id   UNIQUE (organization_id, location_id),
    CONSTRAINT uq_locations_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_locations_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_locations_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_locations_organization_id ON locations (organization_id);
CREATE INDEX IF NOT EXISTS idx_locations_is_active        ON locations (is_active);
DROP TRIGGER IF EXISTS trg_locations_ts ON locations;
CREATE TRIGGER trg_locations_ts BEFORE INSERT OR UPDATE ON locations
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- colors  (Color Master; `color` holds the hex value, e.g. #FFFFFF)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS colors (
    color_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    icon            VARCHAR(50),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_colors_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_colors_org_id   UNIQUE (organization_id, color_id),
    CONSTRAINT uq_colors_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_colors_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_colors_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_colors_organization_id ON colors (organization_id);
CREATE INDEX IF NOT EXISTS idx_colors_is_active        ON colors (is_active);
DROP TRIGGER IF EXISTS trg_colors_ts ON colors;
CREATE TRIGGER trg_colors_ts BEFORE INSERT OR UPDATE ON colors
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- customer_categories
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_categories (
    customer_category_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID NOT NULL,
    code                 VARCHAR(50)  NOT NULL,
    name                 VARCHAR(255) NOT NULL,
    description          TEXT,
    display_order        INTEGER      NOT NULL DEFAULT 0,
    color                VARCHAR(20),
    icon                 VARCHAR(50),
    is_default           BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active            BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date         BIGINT       NOT NULL,
    updated_date         BIGINT       NOT NULL,
    created_by           UUID,
    updated_by           UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_customer_categories_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_customer_categories_org_id   UNIQUE (organization_id, customer_category_id),
    CONSTRAINT uq_customer_categories_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_customer_categories_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_categories_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_customer_categories_organization_id ON customer_categories (organization_id);
CREATE INDEX IF NOT EXISTS idx_customer_categories_is_active        ON customer_categories (is_active);
DROP TRIGGER IF EXISTS trg_customer_categories_ts ON customer_categories;
CREATE TRIGGER trg_customer_categories_ts BEFORE INSERT OR UPDATE ON customer_categories
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- ---------------------------------------------------------------------------
-- customer_types
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_types (
    customer_type_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  UUID NOT NULL,
    code             VARCHAR(50)  NOT NULL,
    name             VARCHAR(255) NOT NULL,
    description      TEXT,
    display_order    INTEGER      NOT NULL DEFAULT 0,
    color            VARCHAR(20),
    icon             VARCHAR(50),
    is_default       BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active        BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date     BIGINT       NOT NULL,
    updated_date     BIGINT       NOT NULL,
    created_by       UUID,
    updated_by       UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_customer_types_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_customer_types_org_id   UNIQUE (organization_id, customer_type_id),
    CONSTRAINT uq_customer_types_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_customer_types_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_types_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_customer_types_organization_id ON customer_types (organization_id);
CREATE INDEX IF NOT EXISTS idx_customer_types_is_active        ON customer_types (is_active);
DROP TRIGGER IF EXISTS trg_customer_types_ts ON customer_types;
CREATE TRIGGER trg_customer_types_ts BEFORE INSERT OR UPDATE ON customer_types
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- customer_tags
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_tags (
    customer_tag_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code             VARCHAR(50)  NOT NULL,
    name             VARCHAR(255) NOT NULL,
    description      TEXT,
    display_order    INTEGER      NOT NULL DEFAULT 0,
    color            VARCHAR(20),
    icon             VARCHAR(50),
    is_default       BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active        BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date     BIGINT       NOT NULL,
    updated_date     BIGINT       NOT NULL,
    created_by       UUID,
    updated_by       UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_customer_tags_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_customer_tags_org_id   UNIQUE (organization_id, customer_tag_id),
    CONSTRAINT uq_customer_tags_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_customer_tags_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_tags_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_customer_tags_organization_id ON customer_tags (organization_id);
CREATE INDEX IF NOT EXISTS idx_customer_tags_is_active        ON customer_tags (is_active);
DROP TRIGGER IF EXISTS trg_customer_tags_ts ON customer_tags;
CREATE TRIGGER trg_customer_tags_ts BEFORE INSERT OR UPDATE ON customer_tags
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- lead_sources
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lead_sources (
    lead_source_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  UUID NOT NULL,
    code             VARCHAR(50)  NOT NULL,
    name             VARCHAR(255) NOT NULL,
    description      TEXT,
    reference_person VARCHAR(150),
    reference_phone  VARCHAR(20),
    display_order    INTEGER      NOT NULL DEFAULT 0,
    color            VARCHAR(20),
    icon             VARCHAR(50),
    is_default       BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active        BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date     BIGINT       NOT NULL,
    updated_date     BIGINT       NOT NULL,
    created_by       UUID,
    updated_by       UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_lead_sources_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_lead_sources_org_id   UNIQUE (organization_id, lead_source_id),
    CONSTRAINT uq_lead_sources_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_lead_sources_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_lead_sources_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_lead_sources_organization_id ON lead_sources (organization_id);
CREATE INDEX IF NOT EXISTS idx_lead_sources_is_active        ON lead_sources (is_active);
DROP TRIGGER IF EXISTS trg_lead_sources_ts ON lead_sources;
CREATE TRIGGER trg_lead_sources_ts BEFORE INSERT OR UPDATE ON lead_sources
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- ---------------------------------------------------------------------------
-- lead_statuses
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lead_statuses (
    lead_status_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code             VARCHAR(50)  NOT NULL,
    name             VARCHAR(255) NOT NULL,
    description      TEXT,
    display_order    INTEGER      NOT NULL DEFAULT 0,
    color            VARCHAR(20),
    icon             VARCHAR(50),
    is_default       BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active        BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date     BIGINT       NOT NULL,
    updated_date     BIGINT       NOT NULL,
    created_by       UUID,
    updated_by       UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_lead_statuses_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_lead_statuses_org_id   UNIQUE (organization_id, lead_status_id),
    CONSTRAINT uq_lead_statuses_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_lead_statuses_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_lead_statuses_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_lead_statuses_organization_id ON lead_statuses (organization_id);
CREATE INDEX IF NOT EXISTS idx_lead_statuses_is_active        ON lead_statuses (is_active);
DROP TRIGGER IF EXISTS trg_lead_statuses_ts ON lead_statuses;
CREATE TRIGGER trg_lead_statuses_ts BEFORE INSERT OR UPDATE ON lead_statuses
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- follow_up_types
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS follow_up_types (
    follow_up_type_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id   UUID NOT NULL,
    code               VARCHAR(50)  NOT NULL,
    name               VARCHAR(255) NOT NULL,
    description        TEXT,
    display_order       INTEGER      NOT NULL DEFAULT 0,
    color              VARCHAR(20),
    icon               VARCHAR(50),
    is_default         BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active          BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date       BIGINT       NOT NULL,
    updated_date       BIGINT       NOT NULL,
    created_by         UUID,
    updated_by         UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_follow_up_types_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_follow_up_types_org_id   UNIQUE (organization_id, follow_up_type_id),
    CONSTRAINT uq_follow_up_types_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_follow_up_types_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_follow_up_types_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_follow_up_types_organization_id ON follow_up_types (organization_id);
CREATE INDEX IF NOT EXISTS idx_follow_up_types_is_active        ON follow_up_types (is_active);
DROP TRIGGER IF EXISTS trg_follow_up_types_ts ON follow_up_types;
CREATE TRIGGER trg_follow_up_types_ts BEFORE INSERT OR UPDATE ON follow_up_types
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- follow_up_results
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS follow_up_results (
    follow_up_result_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL,
    code                 VARCHAR(50)  NOT NULL,
    name                 VARCHAR(255) NOT NULL,
    description          TEXT,
    display_order        INTEGER      NOT NULL DEFAULT 0,
    color                VARCHAR(20),
    icon                 VARCHAR(50),
    is_default           BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active            BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date         BIGINT       NOT NULL,
    updated_date         BIGINT       NOT NULL,
    created_by           UUID,
    updated_by           UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_follow_up_results_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_follow_up_results_org_id   UNIQUE (organization_id, follow_up_result_id),
    CONSTRAINT uq_follow_up_results_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_follow_up_results_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_follow_up_results_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_follow_up_results_organization_id ON follow_up_results (organization_id);
CREATE INDEX IF NOT EXISTS idx_follow_up_results_is_active        ON follow_up_results (is_active);
DROP TRIGGER IF EXISTS trg_follow_up_results_ts ON follow_up_results;
CREATE TRIGGER trg_follow_up_results_ts BEFORE INSERT OR UPDATE ON follow_up_results
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- ---------------------------------------------------------------------------
-- priorities
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS priorities (
    priority_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code             VARCHAR(50)  NOT NULL,
    name             VARCHAR(255) NOT NULL,
    description      TEXT,
    display_order    INTEGER      NOT NULL DEFAULT 0,
    color            VARCHAR(20),
    icon             VARCHAR(50),
    is_default       BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active        BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date     BIGINT       NOT NULL,
    updated_date     BIGINT       NOT NULL,
    created_by       UUID,
    updated_by       UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_priorities_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_priorities_org_id   UNIQUE (organization_id, priority_id),
    CONSTRAINT uq_priorities_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_priorities_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_priorities_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_priorities_organization_id ON priorities (organization_id);
CREATE INDEX IF NOT EXISTS idx_priorities_is_active        ON priorities (is_active);
DROP TRIGGER IF EXISTS trg_priorities_ts ON priorities;
CREATE TRIGGER trg_priorities_ts BEFORE INSERT OR UPDATE ON priorities
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- lost_reasons
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lost_reasons (
    lost_reason_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code             VARCHAR(50)  NOT NULL,
    name             VARCHAR(255) NOT NULL,
    description      TEXT,
    display_order    INTEGER      NOT NULL DEFAULT 0,
    color            VARCHAR(20),
    icon             VARCHAR(50),
    is_default       BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active        BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date     BIGINT       NOT NULL,
    updated_date     BIGINT       NOT NULL,
    created_by       UUID,
    updated_by       UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_lost_reasons_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_lost_reasons_org_id   UNIQUE (organization_id, lost_reason_id),
    CONSTRAINT uq_lost_reasons_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_lost_reasons_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_lost_reasons_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_lost_reasons_organization_id ON lost_reasons (organization_id);
CREATE INDEX IF NOT EXISTS idx_lost_reasons_is_active        ON lost_reasons (is_active);
DROP TRIGGER IF EXISTS trg_lost_reasons_ts ON lost_reasons;
CREATE TRIGGER trg_lost_reasons_ts BEFORE INSERT OR UPDATE ON lost_reasons
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- brands
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS brands (
    brand_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    icon            VARCHAR(50),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_brands_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_brands_org_id   UNIQUE (organization_id, brand_id),
    CONSTRAINT uq_brands_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_brands_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_brands_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_brands_organization_id ON brands (organization_id);
CREATE INDEX IF NOT EXISTS idx_brands_is_active        ON brands (is_active);
DROP TRIGGER IF EXISTS trg_brands_ts ON brands;
CREATE TRIGGER trg_brands_ts BEFORE INSERT OR UPDATE ON brands
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- ---------------------------------------------------------------------------
-- units
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS units (
    unit_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    icon            VARCHAR(50),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_units_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_units_org_id   UNIQUE (organization_id, unit_id),
    CONSTRAINT uq_units_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_units_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_units_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_units_organization_id ON units (organization_id);
CREATE INDEX IF NOT EXISTS idx_units_is_active        ON units (is_active);
DROP TRIGGER IF EXISTS trg_units_ts ON units;
CREATE TRIGGER trg_units_ts BEFORE INSERT OR UPDATE ON units
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- master_audit_log (per-master audit history used by /:id/audit endpoints)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS master_audit_log (
    audit_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    master_table    VARCHAR(50)  NOT NULL,
    record_id       UUID        NOT NULL,
    action          VARCHAR(20) NOT NULL,
    field_changes   JSONB,
    performed_by    UUID,
    performed_date  BIGINT      NOT NULL,
    CONSTRAINT fk_master_audit_log_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_master_audit_log_performed_by FOREIGN KEY (performed_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CHECK (action IN ('INSERT','UPDATE','DELETE'))
);
CREATE INDEX IF NOT EXISTS idx_master_audit_log_organization_id ON master_audit_log (organization_id);
CREATE INDEX IF NOT EXISTS idx_master_audit_log_table_record     ON master_audit_log (master_table, record_id);
CREATE INDEX IF NOT EXISTS idx_master_audit_log_performed_date    ON master_audit_log (performed_date);
-- ===========================================================================
-- Stored Procedure: seed default master rows for a newly-created organization.
--
-- Inserts the 13 "ready" master tables that are OWNED by POSTGRES_DB.sql and
-- have seed data defined in masters_schema.sql:
--   colors, brands, units, locations, customer_categories, customer_types,
--   customer_tags, lead_sources, lead_statuses, follow_up_types,
--   follow_up_results, priorities, lost_reasons.
--
-- Called from the auth register flow (AuthRepository.registerOrganizationAdmin)
-- right after the organization row is created, inside the same transaction so
-- the seed is atomic with org/role/user creation.
--
-- Idempotent: every INSERT uses ON CONFLICT (organization_id, code) DO NOTHING,
-- so re-running for the same org is a no-op. created_date/updated_date are set
-- by the per-table trg_*_ts BEFORE INSERT triggers (the values passed here are
-- placeholders that the trigger overwrites).
-- ===========================================================================
CREATE OR REPLACE PROCEDURE sp_seed_organization_masters(p_organization_id UUID)
LANGUAGE plpgsql AS $$
DECLARE
    v_now BIGINT := EXTRACT(EPOCH FROM NOW())::BIGINT;
BEGIN
    -- colors
    INSERT INTO colors (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'CLR001','White','Standard clean white','#FFFFFF',10,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'CLR002','Black','Matte black finish','#000000',20,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'CLR003','Silver','Brushed metallic silver','#C0C0C0',30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'CLR004','Blue','Royal blue tone','#0000FF',40,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'CLR005','Red','Signal red tone','#FF0000',50,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- brands
    INSERT INTO brands (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'BRD001','Kent','Water purifiers','#EF4444',10,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'BRD002','Livpure','Water purifiers','#3B82F6',20,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'BRD003','Aquaguard','Water purifiers','#10B981',30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'BRD004','Daikin','HVAC / AC','#F59E0B',40,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'BRD005','Hikvision','CCTV / surveillance','#EC4899',50,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- units
    INSERT INTO units (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'unit001','PCS','Pieces','#3B82F6',10,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'unit002','BOX','Box',NULL,20,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'unit003','KG','Kilogram',NULL,30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'unit004','LTR','Litre',NULL,40,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'unit005','MTR','Metre',NULL,50,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'unit006','SET','Set',NULL,60,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- locations (main_areas is a TEXT array)
    INSERT INTO locations (organization_id, code, name, description, main_areas, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'LOC001','North Zone','Delhi NCR + Punjab + Haryana',ARRAY['Delhi NCR','Punjab','Haryana'],'#3B82F6',10,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'LOC002','South Zone','KA + TN + KL + AP + TG',ARRAY['KA','TN','KL','AP','TG'],'#10B981',20,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'LOC003','West Zone','MH + GJ + GA',ARRAY['MH','GJ','GA'],'#F59E0B',30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'LOC004','East Zone','WB + OD + Northeast',ARRAY['WB','OD','Northeast'],'#EC4899',40,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- customer_categories
    INSERT INTO customer_categories (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'CCT001','Residential','Home customers','#3B82F6',10,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'CCT002','Commercial','Shops, offices, SMB','#10B981',20,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'CCT003','Industrial','Factories, plants','#F59E0B',30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'CCT004','Government','Public sector & PSU','#EC4899',40,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- customer_types
    INSERT INTO customer_types (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'CTP001','Individual','B2C walk-in customer','#3B82F6',10,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'CTP002','Business','B2B / GST-registered','#10B981',20,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'CTP003','Dealer','Reseller channel','#F59E0B',30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'CTP004','Distributor','Regional distributor','#8B5CF6',40,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- customer_tags
    INSERT INTO customer_tags (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'TAG001','VIP','High-value / priority','#EF4444',10,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'TAG002','Repeat Buyer','3+ orders in 12 months','#10B981',20,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'TAG003','At Risk','Payment or churn concern','#F59E0B',30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'TAG004','New Lead','Onboarded < 30 days','#3B82F6',40,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- lead_sources
    INSERT INTO lead_sources (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'SRC001','Website','Inbound web form','#3B82F6',10,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'SRC002','Referral','Existing customer referral','#10B981',20,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'SRC003','Google Ads','Paid search','#F59E0B',30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'SRC004','Walk-in','Store walk-in','#8B5CF6',40,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'SRC005','Cold Call','Outbound cold outreach','#64748B',50,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- lead_statuses
    INSERT INTO lead_statuses (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'LST001','New','Newly captured','#3B82F6',10,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'LST002','Contacted','First contact made','#8B5CF6',20,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'LST003','Qualified','Meets ICP','#10B981',30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'LST004','Proposal','Quotation shared','#F59E0B',40,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'LST005','Won','Converted to customer','#22C55E',50,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'LST006','Lost','Closed lost','#EF4444',60,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- follow_up_types
    INSERT INTO follow_up_types (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'FUT001','Call','Phone call','#3B82F6',10,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'FUT002','Email','Email follow-up','#8B5CF6',20,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'FUT003','Meeting','In-person meeting','#F59E0B',30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'FUT004','WhatsApp','WA chat','#10B981',40,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- follow_up_results
    INSERT INTO follow_up_results (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'FUR001','Interested','Positive response','#10B981',10,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'FUR002','Not Interested','Not a fit','#EF4444',20,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'FUR003','Call Back Later','Reschedule','#F59E0B',30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'FUR004','No Response','Unreachable','#64748B',40,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- priorities
    INSERT INTO priorities (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'PRI001','Low','SLA relaxed','#64748B',10,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'PRI002','Medium','Standard SLA','#3B82F6',20,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'PRI003','High','Fast-track','#F59E0B',30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'PRI004','Critical','P0 — immediate','#EF4444',40,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- lost_reasons (no color/icon/is_default in seed)
    INSERT INTO lost_reasons (organization_id, code, name, description, display_order, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'LSR001','Price','Too expensive',10,TRUE,v_now,v_now),
        (p_organization_id,'LSR002','Competitor','Chose competitor',20,TRUE,v_now,v_now),
        (p_organization_id,'LSR003','Timing','Not the right time',30,TRUE,v_now,v_now),
        (p_organization_id,'LSR004','No Budget','Budget constraints',40,TRUE,v_now,v_now),
        (p_organization_id,'LSR005','No Need','Requirement dropped',50,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
END;
$$;

