CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- pg_trgm backs the leads.customer_name similarity search index below.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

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
    full_name VARCHAR(200) NOT NULL,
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
-- organization_code_sequences
-- Per-tenant last-used numeric suffix for generated master codes
-- (e.g. locations → LOC001, colors → CLR001). Unique per (org, master_table)
-- so the same code can exist in another organization.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS organization_code_sequences (
    organization_code_sequence_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    master_table    VARCHAR(50)  NOT NULL,
    code_prefix     VARCHAR(10)  NOT NULL,
    last_number     INTEGER      NOT NULL DEFAULT 0,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    CHECK (last_number >= 0),
    CONSTRAINT fk_organization_code_sequences_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_organization_code_sequences_org_table UNIQUE (organization_id, master_table)
);
CREATE INDEX IF NOT EXISTS idx_organization_code_sequences_organization_id
    ON organization_code_sequences (organization_id);
DROP TRIGGER IF EXISTS trg_organization_code_sequences_ts ON organization_code_sequences;
CREATE TRIGGER trg_organization_code_sequences_ts BEFORE INSERT OR UPDATE ON organization_code_sequences
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- Reads the highest numeric suffix already stored on a master table for this
-- org+prefix and upserts organization_code_sequences.last_number to match.
-- p_code_column covers tables whose number is not in "code" (stock_adjustments).
-- The old 3-argument version is dropped so calls without the column stay unambiguous.
DROP FUNCTION IF EXISTS fn_upsert_org_code_sequence(UUID, TEXT, TEXT);
CREATE OR REPLACE FUNCTION fn_upsert_org_code_sequence(
    p_organization_id UUID,
    p_master_table TEXT,
    p_code_prefix TEXT,
    p_code_column TEXT DEFAULT 'code'
) RETURNS VOID AS $$
DECLARE
    v_max INTEGER;
    v_now BIGINT := EXTRACT(EPOCH FROM NOW())::BIGINT;
BEGIN
    EXECUTE format(
        'SELECT COALESCE(MAX(CAST(SUBSTRING(%I FROM %s) AS INTEGER)), 0)
         FROM %I
         WHERE organization_id = $1 AND %I ~ $2',
        p_code_column,
        length(p_code_prefix) + 1,
        p_master_table,
        p_code_column
    )
    INTO v_max
    USING p_organization_id, '^' || p_code_prefix || '[0-9]+$';

    INSERT INTO organization_code_sequences (
        organization_id, master_table, code_prefix, last_number, created_date, updated_date
    ) VALUES (
        p_organization_id, p_master_table, p_code_prefix, v_max, v_now, v_now
    )
    ON CONFLICT (organization_id, master_table) DO UPDATE
        SET last_number = GREATEST(organization_code_sequences.last_number, EXCLUDED.last_number),
            code_prefix = EXCLUDED.code_prefix,
            updated_date = EXCLUDED.updated_date;
END;
$$ LANGUAGE plpgsql;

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
    CONSTRAINT uq_locations_org_name UNIQUE (organization_id, name),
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
    CONSTRAINT uq_colors_org_name UNIQUE (organization_id, name),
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
    CONSTRAINT uq_customer_categories_org_name UNIQUE (organization_id, name),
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
    CONSTRAINT uq_customer_types_org_name UNIQUE (organization_id, name),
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
    CONSTRAINT uq_customer_tags_org_name UNIQUE (organization_id, name),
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
    CONSTRAINT uq_lead_sources_org_name UNIQUE (organization_id, name),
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
    CONSTRAINT uq_lead_statuses_org_name UNIQUE (organization_id, name),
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
    CONSTRAINT uq_follow_up_types_org_name UNIQUE (organization_id, name),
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
    CONSTRAINT uq_follow_up_results_org_name UNIQUE (organization_id, name),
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
    CONSTRAINT uq_priorities_org_name UNIQUE (organization_id, name),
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
    CONSTRAINT uq_lost_reasons_org_name UNIQUE (organization_id, name),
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
    CONSTRAINT uq_brands_org_name UNIQUE (organization_id, name),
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
    CONSTRAINT uq_units_org_name UNIQUE (organization_id, name),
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
-- product_categories
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS product_categories (
    product_category_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    hsn                  VARCHAR(15),
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_product_categories_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_product_categories_org_id   UNIQUE (organization_id, product_category_id),
    CONSTRAINT uq_product_categories_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_product_categories_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_product_categories_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_product_categories_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_product_categories_organization_id ON product_categories (organization_id);
CREATE INDEX IF NOT EXISTS idx_product_categories_is_active        ON product_categories (is_active);
DROP TRIGGER IF EXISTS trg_product_categories_ts ON product_categories;
CREATE TRIGGER trg_product_categories_ts BEFORE INSERT OR UPDATE ON product_categories
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- taxes
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS taxes (
    tax_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    rate             NUMERIC(5,2) NOT NULL DEFAULT 0,
    cgst             NUMERIC(5,2) NOT NULL DEFAULT 0,
    sgst             NUMERIC(5,2) NOT NULL DEFAULT 0,
    igst             NUMERIC(5,2) NOT NULL DEFAULT 0,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CHECK (rate   >= 0),
    CHECK (cgst   >= 0),
    CHECK (sgst   >= 0),
    CHECK (igst   >= 0),
    CONSTRAINT fk_taxes_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_taxes_org_id   UNIQUE (organization_id, tax_id),
    CONSTRAINT uq_taxes_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_taxes_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_taxes_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_taxes_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_taxes_organization_id ON taxes (organization_id);
CREATE INDEX IF NOT EXISTS idx_taxes_is_active        ON taxes (is_active);
DROP TRIGGER IF EXISTS trg_taxes_ts ON taxes;
CREATE TRIGGER trg_taxes_ts BEFORE INSERT OR UPDATE ON taxes
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- warranty_types
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS warranty_types (
    warranty_type_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_warranty_types_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_warranty_types_org_id   UNIQUE (organization_id, warranty_type_id),
    CONSTRAINT uq_warranty_types_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_warranty_types_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_warranty_types_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_warranty_types_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_warranty_types_organization_id ON warranty_types (organization_id);
CREATE INDEX IF NOT EXISTS idx_warranty_types_is_active        ON warranty_types (is_active);
DROP TRIGGER IF EXISTS trg_warranty_types_ts ON warranty_types;
CREATE TRIGGER trg_warranty_types_ts BEFORE INSERT OR UPDATE ON warranty_types
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- warranties
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS warranties (
    warranty_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    duration         VARCHAR(30),
    coverage         VARCHAR(50),
    visits           INTEGER,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CHECK (visits IS NULL OR visits >= 0),
    CONSTRAINT fk_warranties_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_warranties_org_id   UNIQUE (organization_id, warranty_id),
    CONSTRAINT uq_warranties_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_warranties_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_warranties_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_warranties_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_warranties_organization_id ON warranties (organization_id);
CREATE INDEX IF NOT EXISTS idx_warranties_is_active        ON warranties (is_active);
DROP TRIGGER IF EXISTS trg_warranties_ts ON warranties;
CREATE TRIGGER trg_warranties_ts BEFORE INSERT OR UPDATE ON warranties
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- products
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS products (
    product_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID NOT NULL,
    code                 VARCHAR(50)  NOT NULL,
    name                 VARCHAR(255) NOT NULL,
    description          TEXT,
    sku                  VARCHAR(100) NOT NULL,
    brand_id             UUID,
    category_id          UUID,
    color_id             UUID,
    mrp                  NUMERIC(12,2) NOT NULL DEFAULT 0,
    sell_price           NUMERIC(12,2) NOT NULL DEFAULT 0,
    cost                 NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_id               UUID,
    hsn                  VARCHAR(15),
    unit_id              UUID NOT NULL,
    stock                INTEGER      NOT NULL DEFAULT 0,
    reorder_level        INTEGER      NOT NULL DEFAULT 0,
    negative_stock_allowed BOOLEAN      NOT NULL DEFAULT FALSE,
    specs                JSONB,
    spares               JSONB,
    warranty_months      INTEGER,
    service_interval_months INTEGER,
    warranty_type_id     UUID,
    warranty_id          UUID,
    barcode_option       VARCHAR(10)  NOT NULL DEFAULT 'auto',
    barcode              VARCHAR(50),
    referral_reward_type VARCHAR(20),
    referral_reward_value NUMERIC(12,2),
    is_active            BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date         BIGINT       NOT NULL,
    updated_date         BIGINT       NOT NULL,
    created_by           UUID,
    updated_by           UUID,
    CHECK (mrp        >= 0),
    CHECK (sell_price  >= 0),
    CHECK (cost        >= 0),
    CHECK (reorder_level >= 0),
    CHECK (barcode_option IN ('auto','manual')),
    CHECK (referral_reward_type IS NULL OR referral_reward_type IN ('Fixed Amount','Percentage')),
    CONSTRAINT fk_products_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_products_brand FOREIGN KEY (organization_id, brand_id)
        REFERENCES brands (organization_id, brand_id) ON DELETE RESTRICT,
    CONSTRAINT fk_products_category FOREIGN KEY (organization_id, category_id)
        REFERENCES product_categories (organization_id, product_category_id) ON DELETE RESTRICT,
    CONSTRAINT fk_products_color FOREIGN KEY (organization_id, color_id)
        REFERENCES colors (organization_id, color_id) ON DELETE SET NULL,
    CONSTRAINT fk_products_tax FOREIGN KEY (organization_id, tax_id)
        REFERENCES taxes (organization_id, tax_id) ON DELETE SET NULL,
    CONSTRAINT fk_products_unit FOREIGN KEY (organization_id, unit_id)
        REFERENCES units (organization_id, unit_id) ON DELETE RESTRICT,
    CONSTRAINT fk_products_warranty_type FOREIGN KEY (organization_id, warranty_type_id)
        REFERENCES warranty_types (organization_id, warranty_type_id) ON DELETE SET NULL,
    CONSTRAINT fk_products_warranty FOREIGN KEY (organization_id, warranty_id)
        REFERENCES warranties (organization_id, warranty_id) ON DELETE SET NULL,
    CONSTRAINT uq_products_org_id   UNIQUE (organization_id, product_id),
    CONSTRAINT uq_products_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_products_org_sku  UNIQUE (organization_id, sku),
    CONSTRAINT uq_products_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_products_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_products_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_products_organization_id ON products (organization_id);
CREATE INDEX IF NOT EXISTS idx_products_is_active        ON products (is_active);
CREATE INDEX IF NOT EXISTS idx_products_brand            ON products (organization_id, brand_id);
CREATE INDEX IF NOT EXISTS idx_products_category         ON products (organization_id, category_id);
CREATE INDEX IF NOT EXISTS idx_products_warranty         ON products (organization_id, warranty_id);
-- Trigram indexes back the ILIKE '%term%' item search (GET /api/masters/item-search).
CREATE INDEX IF NOT EXISTS idx_products_name_trgm    ON products USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_products_code_trgm    ON products USING gin (code gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_products_sku_trgm     ON products USING gin (sku gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_products_barcode_trgm ON products USING gin (barcode gin_trgm_ops);
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_org_barcode ON products (organization_id, barcode) WHERE barcode IS NOT NULL AND barcode <> '';
DROP TRIGGER IF EXISTS trg_products_ts ON products;
CREATE TRIGGER trg_products_ts BEFORE INSERT OR UPDATE ON products
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- spare_parts
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS spare_parts (
    spare_part_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id   UUID NOT NULL,
    code              VARCHAR(50)  NOT NULL,
    name              VARCHAR(255) NOT NULL,
    description       TEXT,
    sku               VARCHAR(100) NOT NULL,
    brand_id             UUID,
    color_id             UUID,
    mrp               NUMERIC(12,2) NOT NULL DEFAULT 0,
    sell_price        NUMERIC(12,2) NOT NULL DEFAULT 0,
    cost              NUMERIC(12,2) NOT NULL DEFAULT 0,
    stock             INTEGER      NOT NULL DEFAULT 0,
    reorder_level     INTEGER      NOT NULL DEFAULT 0,
    negative_stock_allowed BOOLEAN      NOT NULL DEFAULT FALSE,
    unit_id           UUID NOT NULL,
    tax_id            UUID,
    hsn               VARCHAR(15),
    barcode_option    VARCHAR(10)  NOT NULL DEFAULT 'auto',
    barcode           VARCHAR(50),
    specs             JSONB,
    renewal_months    INTEGER,
    renewal_type      VARCHAR(20),
    is_active         BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date      BIGINT       NOT NULL,
    updated_date      BIGINT       NOT NULL,
    created_by        UUID,
    updated_by        UUID,
    CHECK (mrp >= 0),
    CHECK (sell_price >= 0),
    CHECK (cost >= 0),
    CHECK (barcode_option IN ('auto','manual')),
    CHECK (renewal_type IS NULL OR renewal_type IN ('Time-based','Usage-based','None')),
    CONSTRAINT fk_spare_parts_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_spare_parts_brand FOREIGN KEY (organization_id, brand_id)
        REFERENCES brands (organization_id, brand_id) ON DELETE RESTRICT,
    CONSTRAINT fk_spare_parts_unit FOREIGN KEY (organization_id, unit_id)
        REFERENCES units (organization_id, unit_id) ON DELETE RESTRICT,
    CONSTRAINT fk_spare_parts_color FOREIGN KEY (organization_id, color_id)
        REFERENCES colors (organization_id, color_id) ON DELETE SET NULL,
    CONSTRAINT fk_spare_parts_tax FOREIGN KEY (organization_id, tax_id)
        REFERENCES taxes (organization_id, tax_id) ON DELETE SET NULL,
    CONSTRAINT uq_spare_parts_org_id   UNIQUE (organization_id, spare_part_id),
    CONSTRAINT uq_spare_parts_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_spare_parts_org_sku  UNIQUE (organization_id, sku),
    CONSTRAINT uq_spare_parts_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_spare_parts_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_spare_parts_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_spare_parts_organization_id ON spare_parts (organization_id);
CREATE INDEX IF NOT EXISTS idx_spare_parts_is_active        ON spare_parts (is_active);
CREATE INDEX IF NOT EXISTS idx_spare_parts_reorder_level   ON spare_parts (reorder_level);
-- Trigram indexes back the ILIKE '%term%' item search (GET /api/masters/item-search).
CREATE INDEX IF NOT EXISTS idx_spare_parts_name_trgm    ON spare_parts USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_spare_parts_code_trgm    ON spare_parts USING gin (code gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_spare_parts_sku_trgm     ON spare_parts USING gin (sku gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_spare_parts_barcode_trgm ON spare_parts USING gin (barcode gin_trgm_ops);
CREATE UNIQUE INDEX IF NOT EXISTS uq_spare_parts_org_barcode ON spare_parts (organization_id, barcode) WHERE barcode IS NOT NULL AND barcode <> '';
DROP TRIGGER IF EXISTS trg_spare_parts_ts ON spare_parts;
CREATE TRIGGER trg_spare_parts_ts BEFORE INSERT OR UPDATE ON spare_parts
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- service_types
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS service_types (
    service_type_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    price            NUMERIC(12,2) NOT NULL DEFAULT 0,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CHECK (price >= 0),
    CONSTRAINT fk_service_types_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_service_types_org_id   UNIQUE (organization_id, service_type_id),
    CONSTRAINT uq_service_types_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_service_types_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_service_types_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_service_types_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_service_types_organization_id ON service_types (organization_id);
CREATE INDEX IF NOT EXISTS idx_service_types_is_active        ON service_types (is_active);
DROP TRIGGER IF EXISTS trg_service_types_ts ON service_types;
CREATE TRIGGER trg_service_types_ts BEFORE INSERT OR UPDATE ON service_types
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- complaint_types
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS complaint_types (
    complaint_type_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_complaint_types_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_complaint_types_org_id   UNIQUE (organization_id, complaint_type_id),
    CONSTRAINT uq_complaint_types_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_complaint_types_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_complaint_types_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_complaint_types_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_complaint_types_organization_id ON complaint_types (organization_id);
CREATE INDEX IF NOT EXISTS idx_complaint_types_is_active        ON complaint_types (is_active);
DROP TRIGGER IF EXISTS trg_complaint_types_ts ON complaint_types;
CREATE TRIGGER trg_complaint_types_ts BEFORE INSERT OR UPDATE ON complaint_types
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- service_statuses
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS service_statuses (
    service_status_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_service_statuses_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_service_statuses_org_id   UNIQUE (organization_id, service_status_id),
    CONSTRAINT uq_service_statuses_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_service_statuses_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_service_statuses_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_service_statuses_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_service_statuses_organization_id ON service_statuses (organization_id);
CREATE INDEX IF NOT EXISTS idx_service_statuses_is_active        ON service_statuses (is_active);
DROP TRIGGER IF EXISTS trg_service_statuses_ts ON service_statuses;
CREATE TRIGGER trg_service_statuses_ts BEFORE INSERT OR UPDATE ON service_statuses
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- skills
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS skills (
    skill_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_skills_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_skills_org_id   UNIQUE (organization_id, skill_id),
    CONSTRAINT uq_skills_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_skills_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_skills_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_skills_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_skills_organization_id ON skills (organization_id);
CREATE INDEX IF NOT EXISTS idx_skills_is_active        ON skills (is_active);
DROP TRIGGER IF EXISTS trg_skills_ts ON skills;
CREATE TRIGGER trg_skills_ts BEFORE INSERT OR UPDATE ON skills
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- visit_types
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS visit_types (
    visit_type_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_visit_types_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_visit_types_org_id   UNIQUE (organization_id, visit_type_id),
    CONSTRAINT uq_visit_types_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_visit_types_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_visit_types_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_visit_types_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_visit_types_organization_id ON visit_types (organization_id);
CREATE INDEX IF NOT EXISTS idx_visit_types_is_active        ON visit_types (is_active);
DROP TRIGGER IF EXISTS trg_visit_types_ts ON visit_types;
CREATE TRIGGER trg_visit_types_ts BEFORE INSERT OR UPDATE ON visit_types
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- stock_adjustment_reasons
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_adjustment_reasons (
    stock_adjustment_reason_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_stock_adjustment_reasons_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_stock_adjustment_reasons_org_id   UNIQUE (organization_id, stock_adjustment_reason_id),
    CONSTRAINT uq_stock_adjustment_reasons_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_stock_adjustment_reasons_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_stock_adjustment_reasons_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_stock_adjustment_reasons_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_stock_adjustment_reasons_organization_id ON stock_adjustment_reasons (organization_id);
CREATE INDEX IF NOT EXISTS idx_stock_adjustment_reasons_is_active        ON stock_adjustment_reasons (is_active);
DROP TRIGGER IF EXISTS trg_stock_adjustment_reasons_ts ON stock_adjustment_reasons;
CREATE TRIGGER trg_stock_adjustment_reasons_ts BEFORE INSERT OR UPDATE ON stock_adjustment_reasons
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- quotation_statuses
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quotation_statuses (
    quotation_status_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_quotation_statuses_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_quotation_statuses_org_id   UNIQUE (organization_id, quotation_status_id),
    CONSTRAINT uq_quotation_statuses_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_quotation_statuses_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_quotation_statuses_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_quotation_statuses_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_quotation_statuses_organization_id ON quotation_statuses (organization_id);
CREATE INDEX IF NOT EXISTS idx_quotation_statuses_is_active        ON quotation_statuses (is_active);
DROP TRIGGER IF EXISTS trg_quotation_statuses_ts ON quotation_statuses;
CREATE TRIGGER trg_quotation_statuses_ts BEFORE INSERT OR UPDATE ON quotation_statuses
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- sales_statuses
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sales_statuses (
    sales_status_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_sales_statuses_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_sales_statuses_org_id   UNIQUE (organization_id, sales_status_id),
    CONSTRAINT uq_sales_statuses_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_sales_statuses_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_sales_statuses_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_sales_statuses_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_sales_statuses_organization_id ON sales_statuses (organization_id);
CREATE INDEX IF NOT EXISTS idx_sales_statuses_is_active        ON sales_statuses (is_active);
DROP TRIGGER IF EXISTS trg_sales_statuses_ts ON sales_statuses;
CREATE TRIGGER trg_sales_statuses_ts BEFORE INSERT OR UPDATE ON sales_statuses
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- expense_categories
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS expense_categories (
    expense_category_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_expense_categories_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_expense_categories_org_id   UNIQUE (organization_id, expense_category_id),
    CONSTRAINT uq_expense_categories_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_expense_categories_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_expense_categories_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_expense_categories_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_expense_categories_organization_id ON expense_categories (organization_id);
CREATE INDEX IF NOT EXISTS idx_expense_categories_is_active        ON expense_categories (is_active);
DROP TRIGGER IF EXISTS trg_expense_categories_ts ON expense_categories;
CREATE TRIGGER trg_expense_categories_ts BEFORE INSERT OR UPDATE ON expense_categories
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- amc_plans
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS amc_plans (
    amc_plan_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    visits               INTEGER      NOT NULL DEFAULT 0,
    price                NUMERIC(12,2) NOT NULL DEFAULT 0,
    coverage             VARCHAR(50),
    validity_months      INTEGER      NOT NULL DEFAULT 12,
    include_under_warranty BOOLEAN     NOT NULL DEFAULT TRUE,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CHECK (visits >= 0),
    CHECK (price >= 0),
    CHECK (validity_months > 0),
    CHECK (coverage IS NULL OR coverage IN ('Spare Parts','Labor','Both')),
    CONSTRAINT fk_amc_plans_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_amc_plans_org_id   UNIQUE (organization_id, amc_plan_id),
    CONSTRAINT uq_amc_plans_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_amc_plans_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_amc_plans_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_amc_plans_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_amc_plans_organization_id ON amc_plans (organization_id);
CREATE INDEX IF NOT EXISTS idx_amc_plans_is_active        ON amc_plans (is_active);
DROP TRIGGER IF EXISTS trg_amc_plans_ts ON amc_plans;
CREATE TRIGGER trg_amc_plans_ts BEFORE INSERT OR UPDATE ON amc_plans
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- suppliers
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS suppliers (
    supplier_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    contact_person  VARCHAR(150),
    phone           VARCHAR(20),
    email           VARCHAR(255),
    address         TEXT,
    gstin           VARCHAR(15),
    supplier_type   VARCHAR(50),
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_suppliers_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_suppliers_org_id   UNIQUE (organization_id, supplier_id),
    CONSTRAINT uq_suppliers_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_suppliers_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_suppliers_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_suppliers_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_suppliers_organization_id ON suppliers (organization_id);
CREATE INDEX IF NOT EXISTS idx_suppliers_is_active        ON suppliers (is_active);
DROP TRIGGER IF EXISTS trg_suppliers_ts ON suppliers;
CREATE TRIGGER trg_suppliers_ts BEFORE INSERT OR UPDATE ON suppliers
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- payment_modes
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_modes (
    payment_mode_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    payment_type        VARCHAR(20)  NOT NULL,
    currency            VARCHAR(10)  NOT NULL DEFAULT 'INR',
    upi_id              VARCHAR(100),
    bank_name           VARCHAR(150),
    account_no          VARCHAR(50),
    ifsc                VARCHAR(20),
    gateway             VARCHAR(50),
    charge              NUMERIC(5,2) NOT NULL DEFAULT 0,
    ledger_account      VARCHAR(100),
    instant_settlement  BOOLEAN      NOT NULL DEFAULT FALSE,
    display_order   INTEGER      NOT NULL DEFAULT 0,
    color           VARCHAR(20),
    is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    created_by      UUID,
    updated_by      UUID,
    CHECK (display_order >= 0),
    CHECK (charge >= 0),
    CHECK (payment_type IN ('Cash','UPI','Bank','Card')),
    CONSTRAINT fk_payment_modes_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_payment_modes_org_id   UNIQUE (organization_id, payment_mode_id),
    CONSTRAINT uq_payment_modes_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_payment_modes_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_payment_modes_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_payment_modes_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_modes_organization_id ON payment_modes (organization_id);
CREATE INDEX IF NOT EXISTS idx_payment_modes_is_active        ON payment_modes (is_active);
DROP TRIGGER IF EXISTS trg_payment_modes_ts ON payment_modes;
CREATE TRIGGER trg_payment_modes_ts BEFORE INSERT OR UPDATE ON payment_modes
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
-- Lead CRM: transactional lead tables. One lead per inquiry, plus product
-- interest lines, follow-up schedule history, timeline logs, and deal-value
-- negotiation history. Master tables live above; all timestamps are unix
-- epoch seconds stored as BIGINT and maintained by fn_set_master_timestamps.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- leads  (one row per inquiry; next_follow_up_at is denormalized from the open
-- Scheduled row in lead_followups for list filters and the missed-follow-ups
-- KPI; converted_customer_id references customers - the FK
-- fk_leads_converted_customer is added in the Customers section below)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS leads (
    lead_id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id         UUID         NOT NULL,
    code                    VARCHAR(50)  NOT NULL,
    customer_name           VARCHAR(255) NOT NULL,
    phone                   VARCHAR(20)  NOT NULL,
    email                   VARCHAR(255),
    address                 TEXT         NOT NULL,
    lead_source_id          UUID         NOT NULL,
    referrer_name           VARCHAR(255),
    referrer_phone          VARCHAR(20),
    lead_status_id          UUID         NOT NULL,
    lost_reason_id          UUID,
    assigned_to             UUID,
    priority_id             UUID,
    catalog_mrp             NUMERIC(12,2) NOT NULL DEFAULT 0,
    estimated_value         NUMERIC(12,2) NOT NULL DEFAULT 0,
    initial_note            TEXT,
    next_follow_up_at       BIGINT,
    converted_customer_id   UUID,
    converted_at            BIGINT,
    origin                  VARCHAR(20)  NOT NULL DEFAULT 'manual',
    is_deleted              BOOLEAN      NOT NULL DEFAULT FALSE,
    created_date            BIGINT       NOT NULL,
    updated_date            BIGINT,
    created_by              UUID,
    updated_by              UUID,
    CHECK (catalog_mrp     >= 0),
    CHECK (estimated_value >= 0),
    CHECK (origin IN ('manual','public_form','csv','referral','quotation')),
    CONSTRAINT fk_leads_organization FOREIGN KEY (organization_id) REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_leads_org_id   UNIQUE (organization_id, lead_id),
    CONSTRAINT uq_leads_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_leads_lead_source FOREIGN KEY (organization_id, lead_source_id) REFERENCES lead_sources (organization_id, lead_source_id) ON DELETE RESTRICT,
    CONSTRAINT fk_leads_lead_status FOREIGN KEY (organization_id, lead_status_id) REFERENCES lead_statuses (organization_id, lead_status_id) ON DELETE RESTRICT,
    CONSTRAINT fk_leads_lost_reason FOREIGN KEY (organization_id, lost_reason_id) REFERENCES lost_reasons (organization_id, lost_reason_id) ON DELETE RESTRICT,
    CONSTRAINT fk_leads_priority FOREIGN KEY (organization_id, priority_id) REFERENCES priorities (organization_id, priority_id) ON DELETE RESTRICT,
    CONSTRAINT fk_leads_assigned_to FOREIGN KEY (assigned_to) REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_leads_created_by FOREIGN KEY (created_by) REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_leads_updated_by FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL
);

-- catalog_mrp is the sum of lead_products.line_mrp, maintained by the
-- application on product add/remove/quantity change. estimated_value is the
-- negotiated deal value and defaults to catalog_mrp on create when omitted.
-- code is the human-readable id shown in the UI (LD00001 style, allocated
-- from organization_code_sequences exactly like the masters). referrer_name/phone are stored on the lead (required when
-- the source is a reference person), not on the source master. List views
-- hide rows where is_deleted is TRUE.
CREATE INDEX IF NOT EXISTS idx_leads_organization_id ON leads (organization_id);
CREATE INDEX IF NOT EXISTS idx_leads_org_created ON leads (organization_id, created_date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_leads_org_status ON leads (organization_id, lead_status_id) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_leads_org_source ON leads (organization_id, lead_source_id) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_leads_org_assigned ON leads (organization_id, assigned_to) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_leads_next_follow_up ON leads (organization_id, next_follow_up_at) WHERE is_deleted = FALSE AND next_follow_up_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leads_org_phone ON leads (organization_id, phone) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_leads_customer_name_trgm ON leads USING gin (customer_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_leads_converted_customer ON leads (converted_customer_id) WHERE converted_customer_id IS NOT NULL;
DROP TRIGGER IF EXISTS trg_leads_ts ON leads;
CREATE TRIGGER trg_leads_ts BEFORE INSERT OR UPDATE ON leads
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- lead_products  (product interest lines; unit_mrp is a snapshot of the
-- catalog price because products.mrp may change after the line is added)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lead_products (
    lead_product_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID          NOT NULL,
    lead_id         UUID          NOT NULL,
    product_id      UUID          NOT NULL,
    quantity        INTEGER       NOT NULL DEFAULT 1,
    unit_mrp        NUMERIC(12,2) NOT NULL,
    line_mrp        NUMERIC(12,2) GENERATED ALWAYS AS (quantity * unit_mrp) STORED,
    created_date    BIGINT        NOT NULL,
    updated_date    BIGINT,
    CHECK (quantity >= 1),
    CHECK (unit_mrp  >= 0),
    CONSTRAINT fk_lead_products_organization FOREIGN KEY (organization_id) REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_lead_products_lead FOREIGN KEY (organization_id, lead_id) REFERENCES leads (organization_id, lead_id) ON DELETE CASCADE,
    CONSTRAINT fk_lead_products_product FOREIGN KEY (organization_id, product_id) REFERENCES products (organization_id, product_id) ON DELETE RESTRICT,
    CONSTRAINT uq_lead_products_lead_product UNIQUE (lead_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_lead_products_organization_id ON lead_products (organization_id);
CREATE INDEX IF NOT EXISTS idx_lead_products_lead    ON lead_products (organization_id, lead_id);
CREATE INDEX IF NOT EXISTS idx_lead_products_product ON lead_products (organization_id, product_id);
DROP TRIGGER IF EXISTS trg_lead_products_ts ON lead_products;
CREATE TRIGGER trg_lead_products_ts BEFORE INSERT OR UPDATE ON lead_products
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- lead_followups  (schedule history; at most one Scheduled row should be open
-- per lead, and that row is mirrored onto leads.next_follow_up_at)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lead_followups (
    lead_followup_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID         NOT NULL,
    lead_id              UUID         NOT NULL,
    follow_up_type_id    UUID,
    scheduled_at         BIGINT       NOT NULL,
    status               VARCHAR(20)  NOT NULL DEFAULT 'Scheduled',
    call_happened        BOOLEAN,
    follow_up_result_id  UUID,
    outcome_notes        TEXT,
    completed_at         BIGINT,
    created_by           UUID,
    created_date         BIGINT       NOT NULL,
    updated_date         BIGINT       NOT NULL,
    CHECK (status IN ('Scheduled','Completed','Missed','Cancelled')),
    CONSTRAINT fk_lead_followups_organization FOREIGN KEY (organization_id) REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_lead_followups_lead FOREIGN KEY (organization_id, lead_id) REFERENCES leads (organization_id, lead_id) ON DELETE CASCADE,
    CONSTRAINT fk_lead_followups_follow_up_type FOREIGN KEY (organization_id, follow_up_type_id) REFERENCES follow_up_types (organization_id, follow_up_type_id) ON DELETE SET NULL,
    CONSTRAINT fk_lead_followups_follow_up_result FOREIGN KEY (organization_id, follow_up_result_id) REFERENCES follow_up_results (organization_id, follow_up_result_id) ON DELETE SET NULL,
    CONSTRAINT fk_lead_followups_created_by FOREIGN KEY (created_by) REFERENCES users (user_id) ON DELETE SET NULL
);
-- The outcome logger maps to Completed with an optional lead status change;
-- next_follow_up_at is cleared on the lead when the open follow-up is
-- completed, missed, or cancelled.
CREATE INDEX IF NOT EXISTS idx_lead_followups_organization_id ON lead_followups (organization_id);
CREATE INDEX IF NOT EXISTS idx_lead_followups_lead_scheduled ON lead_followups (lead_id, scheduled_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_lead_followups_one_open ON lead_followups (lead_id) WHERE status = 'Scheduled';
DROP TRIGGER IF EXISTS trg_lead_followups_ts ON lead_followups;
CREATE TRIGGER trg_lead_followups_ts BEFORE INSERT OR UPDATE ON lead_followups FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- lead_logs  (visible timeline on lead detail: system, note, call, plus
-- structured event types; metadata holds previous/new values)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lead_logs (
    lead_log_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID         NOT NULL,
    lead_id         UUID         NOT NULL,
    log_type        VARCHAR(30)  NOT NULL,
    message         TEXT         NOT NULL,
    metadata        JSONB,
    performed_by    UUID,
    created_date    BIGINT       NOT NULL,
    updated_date    BIGINT       NOT NULL,
    CHECK (log_type IN ('system','note','call','status_change','product_change','deal_value_change','quotation','follow_up','conversion')),
    CONSTRAINT fk_lead_logs_organization FOREIGN KEY (organization_id) REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_lead_logs_lead FOREIGN KEY (organization_id, lead_id) REFERENCES leads (organization_id, lead_id) ON DELETE CASCADE,
    CONSTRAINT fk_lead_logs_performed_by FOREIGN KEY (performed_by) REFERENCES users (user_id) ON DELETE SET NULL
);
-- metadata example: { "previousStatusId", "newStatusId", "productId",
-- "quotationId", "dealValueBefore", "dealValueAfter" }
CREATE INDEX IF NOT EXISTS idx_lead_logs_organization_id ON lead_logs (organization_id);
CREATE INDEX IF NOT EXISTS idx_lead_logs_lead_created
    ON lead_logs (lead_id, created_date DESC);
CREATE INDEX IF NOT EXISTS idx_lead_logs_type
    ON lead_logs (lead_id, log_type);
CREATE INDEX IF NOT EXISTS idx_lead_logs_metadata
    ON lead_logs USING gin (metadata);
DROP TRIGGER IF EXISTS trg_lead_logs_ts ON lead_logs;
CREATE TRIGGER trg_lead_logs_ts BEFORE INSERT OR UPDATE ON lead_logs
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- lead_value_adjustments  (deal-value negotiator history; reason tags include
-- Customer Budget Request, Competitive Match, Festival Offer, Bulk / Quantity
-- Discount, Other)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lead_value_adjustments (
    lead_value_adjustment_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id          UUID          NOT NULL,
    lead_id                  UUID          NOT NULL,
    catalog_mrp              NUMERIC(12,2) NOT NULL,
    previous_value           NUMERIC(12,2) NOT NULL,
    new_value                NUMERIC(12,2) NOT NULL,
    discount_percent         NUMERIC(6,2)  NOT NULL DEFAULT 0,
    reason                   VARCHAR(128),
    note                     TEXT,
    created_by               UUID,
    created_date             BIGINT        NOT NULL,
    updated_date             BIGINT        NOT NULL,
    CHECK (catalog_mrp      >= 0),
    CHECK (previous_value   >= 0),
    CHECK (new_value        >= 0),
    CHECK (discount_percent >= 0),
    CONSTRAINT fk_lead_value_adjustments_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_lead_value_adjustments_lead FOREIGN KEY (organization_id, lead_id)
        REFERENCES leads (organization_id, lead_id) ON DELETE CASCADE,
    CONSTRAINT fk_lead_value_adjustments_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_lead_value_adjustments_organization_id
    ON lead_value_adjustments (organization_id);
CREATE INDEX IF NOT EXISTS idx_lead_value_adjustments_lead
    ON lead_value_adjustments (lead_id, created_date DESC);
DROP TRIGGER IF EXISTS trg_lead_value_adjustments_ts ON lead_value_adjustments;
CREATE TRIGGER trg_lead_value_adjustments_ts BEFORE INSERT OR UPDATE ON lead_value_adjustments
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ===========================================================================
-- Customers: converted leads plus directly-created customers. Free-form
-- columns use TEXT (Postgres stores and queries TEXT and VARCHAR identically;
-- VARCHAR(n) is reserved for real length rules such as phone/gstin).
-- customer_code is the human-readable id shown in the UI (CUS00001 style,
-- allocated from organization_code_sequences exactly like leads.code).
-- zone_id references locations (Zone master) and main_area holds one of that
-- zone's main_areas. customer_source_id reuses the lead_sources master.
-- source_lead_id references the converting lead when the customer came from
-- the CRM. total_spent / products_count are denormalized roll-ups maintained
-- by the application on each completed sale. List views hide rows where
-- is_deleted is TRUE. special_day/special_date store a memorable occasion
-- (e.g. Anniversary) and its epoch date - both empty or day present.
-- ===========================================================================
CREATE TABLE IF NOT EXISTS customers (
    customer_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID NOT NULL,
    code                 VARCHAR(50)   NOT NULL,
    name                 TEXT          NOT NULL,
    customer_segment     VARCHAR(10)   DEFAULT 'B2C',
    trade_name           TEXT,
    contact_person       TEXT,
    designation          TEXT,
    pan                  VARCHAR(10),
    customer_type_id     UUID,
    customer_category_id UUID,
    customer_tag_id      UUID,
    phone                VARCHAR(20)   NOT NULL,
    whatsapp             VARCHAR(20),
    email                TEXT,
    dob                  BIGINT,
    special_day          TEXT,
    special_date         BIGINT,
    notes                TEXT,
    gstin                VARCHAR(15),
    zone_id              UUID,
    main_area            TEXT,
    customer_source_id   UUID,
    house_number         TEXT,
    building_name        TEXT,
    landmark             TEXT,
    address_area         TEXT,
    pincode              TEXT,
    city                 TEXT,
    map_link             TEXT,
    address              TEXT,
    site_address         TEXT,
    status               TEXT          NOT NULL DEFAULT 'Active',
    source_lead_id       UUID,
    total_spent          NUMERIC(12,2) NOT NULL DEFAULT 0,
    products_count       INTEGER       NOT NULL DEFAULT 0,
    is_guest             BOOLEAN       NOT NULL DEFAULT FALSE,
    is_deleted           BOOLEAN       NOT NULL DEFAULT FALSE,
    created_date         BIGINT        NOT NULL,
    updated_date         BIGINT        NOT NULL,
    created_by           UUID,
    updated_by           UUID,
    CHECK (total_spent    >= 0),
    CHECK (products_count >= 0),
    CHECK (status IN ('Active','Inactive','Blocked')),
    CONSTRAINT ck_customers_special_day CHECK (
        (special_day IS NULL AND special_date IS NULL)
        OR special_day IS NOT NULL
    ),
    CONSTRAINT ck_customers_pincode CHECK (
        pincode IS NULL OR pincode ~ '^[0-9]{6}$'
    ),
    CONSTRAINT fk_customers_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_customers_org_id   UNIQUE (organization_id, customer_id),
    CONSTRAINT uq_customers_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_customers_customer_type FOREIGN KEY (organization_id, customer_type_id)
        REFERENCES customer_types (organization_id, customer_type_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customers_customer_category FOREIGN KEY (organization_id, customer_category_id)
        REFERENCES customer_categories (organization_id, customer_category_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customers_customer_tag FOREIGN KEY (organization_id, customer_tag_id)
        REFERENCES customer_tags (organization_id, customer_tag_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customers_zone FOREIGN KEY (organization_id, zone_id)
        REFERENCES locations (organization_id, location_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customers_customer_source FOREIGN KEY (organization_id, customer_source_id)
        REFERENCES lead_sources (organization_id, lead_source_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customers_source_lead FOREIGN KEY (organization_id, source_lead_id)
        REFERENCES leads (organization_id, lead_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customers_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_customers_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
-- RESTRICT on the composite FKs (not SET NULL) because Postgres SET NULL on a
-- composite FK nulls every referencing column, which would violate the NOT
-- NULL organization_id; both leads and customers soft-delete via is_deleted.
CREATE INDEX IF NOT EXISTS idx_customers_organization_id ON customers (organization_id);
CREATE INDEX IF NOT EXISTS idx_customers_org_created ON customers (organization_id, created_date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_customers_org_status   ON customers (organization_id, status) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_customers_org_phone    ON customers (organization_id, phone) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_customers_org_zone     ON customers (organization_id, zone_id) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_customers_org_source   ON customers (organization_id, customer_source_id) WHERE is_deleted = FALSE;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS is_guest BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS customer_segment VARCHAR(10) DEFAULT 'B2C';
ALTER TABLE customers ADD COLUMN IF NOT EXISTS trade_name TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS designation TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS pan VARCHAR(10);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS site_address TEXT;
CREATE INDEX IF NOT EXISTS idx_customers_is_guest ON customers (organization_id, is_guest);
CREATE INDEX IF NOT EXISTS idx_customers_source_lead  ON customers (source_lead_id) WHERE source_lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customers_name_trgm    ON customers USING gin (name gin_trgm_ops);
DROP TRIGGER IF EXISTS trg_customers_ts ON customers;
CREATE TRIGGER trg_customers_ts BEFORE INSERT OR UPDATE ON customers
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- Land the deferred leads.converted_customer_id FK now that customers exists
-- (guarded for re-runs). RESTRICT is deliberate - see the note above.
ALTER TABLE leads
    DROP CONSTRAINT IF EXISTS fk_leads_converted_customer;
ALTER TABLE leads
    ADD CONSTRAINT fk_leads_converted_customer
        FOREIGN KEY (organization_id, converted_customer_id)
        REFERENCES customers (organization_id, customer_id) ON DELETE RESTRICT;

-- ===========================================================================
-- Quotations: sales quotation header plus line items (transactional tables
-- for /quotations, /quotations/new and /quotations/{id}). Customer name,
-- phone, and address are snapshotted on the header so a quote can exist
-- before a customer record does. code is the human-readable id shown in the
-- UI (QT00001 style, allocated from organization_code_sequences exactly like
-- leads and customers). Header money columns are denormalized so list views
-- never sum lines. GST slab rows are NOT stored: quotation_items keeps the
-- snapshotted gst_rate per line so the UI can group lines by rate; the
-- CGST/SGST vs IGST split is resolved at read time. quote_date/valid_until are
-- unix epoch seconds stored as BIGINT. Status is data-driven through the
-- quotation_statuses master (Draft, Sent, Accepted, Rejected, Expired,
-- Converted to Sale). List views hide rows where is_deleted is TRUE.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- quotations  (one row per sales quotation; status lives on this row)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quotations (
    quotation_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID          NOT NULL,
    code                  VARCHAR(50)   NOT NULL,
    customer_id           UUID,
    customer_name         VARCHAR(255)  NOT NULL,
    customer_phone        VARCHAR(20)   NOT NULL,
    address               TEXT,
    lead_source_id        UUID          NOT NULL,
    referrer_name         VARCHAR(255),
    referrer_phone        VARCHAR(20),
    lead_id               UUID,
    quote_date            BIGINT        NOT NULL,
    valid_until           BIGINT        NOT NULL,
    gst_option            VARCHAR(10)   NOT NULL DEFAULT 'excluded',
    extra_discount_type   VARCHAR(10)   NOT NULL DEFAULT 'amount',
    extra_discount_value  NUMERIC(12,2) NOT NULL DEFAULT 0,
    gross_mrp             NUMERIC(12,2) NOT NULL DEFAULT 0,
    item_discount_amount  NUMERIC(12,2) NOT NULL DEFAULT 0,
    overall_discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    net_taxable_amount    NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount            NUMERIC(12,2) NOT NULL DEFAULT 0,
    cgst_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    sgst_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    igst_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    round_off             NUMERIC(12,2) NOT NULL DEFAULT 0,
    grand_total           NUMERIC(12,2) NOT NULL DEFAULT 0,
    quotation_status_id   UUID          NOT NULL,
    is_deleted            BOOLEAN       NOT NULL DEFAULT FALSE,
    created_date          BIGINT        NOT NULL,
    updated_date          BIGINT        NOT NULL,
    created_by            UUID,
    updated_by            UUID,
    CHECK (extra_discount_value   >= 0),
    CHECK (gross_mrp              >= 0),
    CHECK (item_discount_amount   >= 0),
    CHECK (overall_discount_amount >= 0),
    CHECK (net_taxable_amount     >= 0),
    CHECK (tax_amount             >= 0),
    CHECK (cgst_amount            >= 0),
    CHECK (sgst_amount            >= 0),
    CHECK (igst_amount            >= 0),
    CHECK (grand_total            >= 0),
    CHECK (gst_option          IN ('included','excluded')),
    CHECK (extra_discount_type IN ('percent','amount')),
    CONSTRAINT fk_quotations_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_quotations_org_id   UNIQUE (organization_id, quotation_id),
    CONSTRAINT uq_quotations_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_quotations_customer FOREIGN KEY (organization_id, customer_id)
        REFERENCES customers (organization_id, customer_id) ON DELETE RESTRICT,
    CONSTRAINT fk_quotations_lead_source FOREIGN KEY (organization_id, lead_source_id)
        REFERENCES lead_sources (organization_id, lead_source_id) ON DELETE RESTRICT,
    CONSTRAINT fk_quotations_lead FOREIGN KEY (organization_id, lead_id)
        REFERENCES leads (organization_id, lead_id) ON DELETE RESTRICT,
    CONSTRAINT fk_quotations_quotation_status FOREIGN KEY (organization_id, quotation_status_id)
        REFERENCES quotation_statuses (organization_id, quotation_status_id) ON DELETE RESTRICT,
    CONSTRAINT fk_quotations_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_quotations_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
-- customer_id optionally links an existing customer; name, phone, and address
-- are always snapshotted. lead_id is set when the quotation is started from a
-- lead (the link is also logged via lead_logs.log_type 'quotation').
-- referrer_name/phone are required by the API when the source is a reference
-- person. extra_discount_value is the quotation-level discount input (percent
-- 0-100 or amount) and overall_discount_amount is its rupee value applied to
-- the pre-discount taxable base. round_off may be negative (grand_total minus
-- the unrounded net taxable + tax).
CREATE INDEX IF NOT EXISTS idx_quotations_organization_id ON quotations (organization_id);
CREATE INDEX IF NOT EXISTS idx_quotations_org_created ON quotations (organization_id, created_date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_quotations_org_status ON quotations (organization_id, quotation_status_id) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_quotations_org_quote_date ON quotations (organization_id, quote_date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_quotations_org_phone ON quotations (organization_id, customer_phone) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_quotations_customer ON quotations (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_quotations_lead ON quotations (lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_quotations_customer_name_trgm ON quotations USING gin (customer_name gin_trgm_ops);
DROP TRIGGER IF EXISTS trg_quotations_ts ON quotations;
CREATE TRIGGER trg_quotations_ts BEFORE INSERT OR UPDATE ON quotations
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- quotation_items  (one row per line; taxable_amount and tax_amount are
-- BEFORE the quotation-level extra discount so the UI can group lines into
-- GST slabs; unit discount_amount = max(0, mrp - offer_price), line discount
-- rupees = quantity * discount_amount)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quotation_items (
    quotation_item_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id   UUID          NOT NULL,
    quotation_id      UUID          NOT NULL,
    line_no           INTEGER       NOT NULL,
    product_id        UUID,
    product_name      VARCHAR(255)  NOT NULL,
    hsn               VARCHAR(15)   NOT NULL,
    tax_id            UUID,
    quantity          INTEGER       NOT NULL DEFAULT 1,
    mrp               NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount_type     VARCHAR(10)   NOT NULL DEFAULT 'percent',
    discount_value    NUMERIC(12,2) NOT NULL DEFAULT 0,
    offer_price       NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount_amount   NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount_percent  NUMERIC(6,2)  NOT NULL DEFAULT 0,
    gst_rate          NUMERIC(5,2)  NOT NULL DEFAULT 0,
    taxable_amount    NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount        NUMERIC(12,2) NOT NULL DEFAULT 0,
    line_total        NUMERIC(12,2) NOT NULL DEFAULT 0,
    created_date      BIGINT        NOT NULL,
    updated_date      BIGINT        NOT NULL,
    CHECK (line_no          >= 1),
    CHECK (quantity         >= 1),
    CHECK (mrp              >= 0),
    CHECK (discount_value   >= 0),
    CHECK (offer_price      >= 0),
    CHECK (discount_amount  >= 0),
    CHECK (discount_percent >= 0 AND discount_percent <= 100),
    CHECK (gst_rate         >= 0),
    CHECK (taxable_amount   >= 0),
    CHECK (tax_amount       >= 0),
    CHECK (line_total       >= 0),
    CHECK (discount_type IN ('percent','amount')),
    CONSTRAINT fk_quotation_items_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_quotation_items_line UNIQUE (quotation_id, line_no),
    CONSTRAINT fk_quotation_items_quotation FOREIGN KEY (organization_id, quotation_id)
        REFERENCES quotations (organization_id, quotation_id) ON DELETE CASCADE,
    CONSTRAINT fk_quotation_items_product FOREIGN KEY (organization_id, product_id)
        REFERENCES products (organization_id, product_id) ON DELETE RESTRICT,
    CONSTRAINT fk_quotation_items_tax FOREIGN KEY (organization_id, tax_id)
        REFERENCES taxes (organization_id, tax_id) ON DELETE RESTRICT
);
-- product_id links the catalog product when picked from masters, NULL for a
-- name-only prefill; product_name and hsn are snapshots at save time. tax_id
-- optionally links the taxes master row that supplied gst_rate (the rate is
-- still snapshotted). RESTRICT on the composite FKs is deliberate - see the
-- customers note above (Postgres SET NULL on a composite FK would null
-- organization_id, violating the NOT NULL).
CREATE INDEX IF NOT EXISTS idx_quotation_items_organization_id ON quotation_items (organization_id);
CREATE INDEX IF NOT EXISTS idx_quotation_items_quotation ON quotation_items (quotation_id, line_no);
CREATE INDEX IF NOT EXISTS idx_quotation_items_product ON quotation_items (organization_id, product_id);
DROP TRIGGER IF EXISTS trg_quotation_items_ts ON quotation_items;
CREATE TRIGGER trg_quotation_items_ts BEFORE INSERT OR UPDATE ON quotation_items
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ===========================================================================
-- Staff: per-organization staff roster (field agents and office / sales
-- staff). Style follows customers - a coded, per-org entity allocated from
-- organization_code_sequences (STF00001 style). No ENUM type is used;
-- staff_type is a CHECK value list like payment_type / origin. joining_date
-- and all audit timestamps are unix epoch seconds stored as BIGINT and
-- maintained by fn_set_master_timestamps. shift_start_time / shift_end_time
-- are the only TIME columns in the schema - they are daily recurring clock
-- times, not points in time, so they are not epoch BIGINTs. Each staff member
-- references a role belonging to the same organization.
-- monthly_base_salary is in INR. List views hide rows where is_deleted is
-- TRUE. No seed rows - staff are created per organization, never seeded.
-- ===========================================================================
CREATE TABLE IF NOT EXISTS staff_members (
    staff_member_id      UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID         NOT NULL,
    code                 VARCHAR(50)  NOT NULL,
    name                 TEXT         NOT NULL,
    phone                VARCHAR(20)  NOT NULL,
    email                TEXT,
    emergency_contact    VARCHAR(20),
    residential_address  TEXT,
    staff_type           VARCHAR(30)  NOT NULL DEFAULT 'Field Agent',
    role_id              UUID         NOT NULL,
    joining_date         BIGINT,
    experience_years     NUMERIC(4,1),
    monthly_base_salary  NUMERIC(12,2) NOT NULL DEFAULT 0,
    shift_start_time     TIME WITHOUT TIME ZONE DEFAULT '09:00:00',
    shift_end_time       TIME WITHOUT TIME ZONE DEFAULT '18:00:00',
    daily_working_hours  NUMERIC(4,2)  DEFAULT 8.0,
    monthly_week_offs    INTEGER      NOT NULL DEFAULT 4,
    notes                TEXT,
    user_id              UUID,
    is_active            BOOLEAN      NOT NULL DEFAULT TRUE,
    is_deleted           BOOLEAN      NOT NULL DEFAULT FALSE,
    created_date         BIGINT       NOT NULL,
    updated_date         BIGINT       NOT NULL,
    created_by           UUID,
    updated_by           UUID,
    CHECK (experience_years IS NULL OR experience_years >= 0),
    CHECK (monthly_base_salary >= 0),
    CHECK (daily_working_hours IS NULL OR daily_working_hours >= 0),
    CHECK (monthly_week_offs >= 0),
    CHECK (staff_type IN ('Field Agent','Office / Sales Staff')),
    CONSTRAINT fk_staff_members_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_staff_members_org_role FOREIGN KEY (organization_id, role_id)
        REFERENCES roles (organization_id, role_id) ON DELETE RESTRICT,
    CONSTRAINT uq_staff_members_org_id   UNIQUE (organization_id, staff_member_id),
    CONSTRAINT uq_staff_members_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_staff_members_org_phone UNIQUE (organization_id, phone),
    CONSTRAINT fk_staff_members_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_staff_members_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
-- Uniqueness is per organization, never global, so the same phone / code can
-- exist in another tenant. Phone is soft-delete aware on the index (partial)
-- but the unique constraint itself covers all rows including deleted ones,
-- matching how customers and leads treat identity columns.
CREATE INDEX IF NOT EXISTS idx_staff_members_organization_id ON staff_members (organization_id);
CREATE INDEX IF NOT EXISTS idx_staff_members_role_id        ON staff_members (role_id);
CREATE INDEX IF NOT EXISTS idx_staff_members_is_active        ON staff_members (is_active);
CREATE INDEX IF NOT EXISTS idx_staff_members_org_created      ON staff_members (organization_id, created_date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_staff_members_org_phone        ON staff_members (organization_id, phone) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_staff_members_org_staff_type   ON staff_members (organization_id, staff_type) WHERE is_deleted = FALSE;
DROP TRIGGER IF EXISTS trg_staff_members_ts ON staff_members;
CREATE TRIGGER trg_staff_members_ts BEFORE INSERT OR UPDATE ON staff_members
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ===========================================================================
-- Purchase Orders: supplier purchase header, line items, and payments made
-- against the PO. A PO can mix products and spare parts - purchase_order_items
-- carries an item_type discriminator with exactly one of product_id /
-- spare_part_id set. code is the human-readable id shown in the UI (PO00001
-- style, allocated from organization_code_sequences exactly like leads,
-- customers and quotations). supplier_id is NULL for a guest supplier; name,
-- phone and gstin are always snapshotted on the header. unit_cost is GST
-- exclusive - tax is added on top. Header money columns are denormalized so
-- list views never sum lines; amount_paid / balance_due are rolled up by the
-- application whenever a payment row changes. status is a CHECK list (Draft,
-- Completed): moving to Completed posts line quantities into
-- products.stock / spare_parts.stock in the same transaction and stamps
-- completed_date; a Completed PO's lines are read-only. po_date,
-- payment_date and all audit timestamps are unix epoch seconds stored as
-- BIGINT. List views hide rows where is_deleted is TRUE. No seed rows.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- order_requests  (supplier order requests prior to purchase orders)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS order_requests (
    order_request_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id            UUID         NOT NULL,
    request_no                 VARCHAR(50)  NOT NULL,
    code                       VARCHAR(50)  NOT NULL,
    supplier_id                UUID,
    supplier_name              VARCHAR(255) NOT NULL,
    supplier_type              VARCHAR(50)  NOT NULL DEFAULT 'Registered Supplier',
    supplier_phone             VARCHAR(30),
    guest_phone                VARCHAR(30),
    order_date                 VARCHAR(30)  NOT NULL,
    expected_delivery_date     VARCHAR(30)  NOT NULL,
    items                      JSONB        NOT NULL DEFAULT '[]'::jsonb,
    total_items                INTEGER      NOT NULL DEFAULT 0,
    total_quantity             INTEGER      NOT NULL DEFAULT 0,
    notes                      TEXT,
    status                     VARCHAR(50)  NOT NULL DEFAULT 'Pending',
    converted_purchase_order_id UUID,
    created_by                 UUID,
    created_date               BIGINT       NOT NULL,
    updated_date               BIGINT       NOT NULL,
    CONSTRAINT fk_order_requests_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_order_requests_supplier FOREIGN KEY (supplier_id)
        REFERENCES suppliers (supplier_id) ON DELETE SET NULL,
    CONSTRAINT fk_order_requests_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT uq_order_requests_org_id   UNIQUE (organization_id, order_request_id),
    CONSTRAINT uq_order_requests_org_no   UNIQUE (organization_id, request_no),
    CONSTRAINT uq_order_requests_org_code UNIQUE (organization_id, code)
);
CREATE INDEX IF NOT EXISTS idx_order_requests_org_id       ON order_requests (organization_id);
CREATE INDEX IF NOT EXISTS idx_order_requests_created_date ON order_requests (organization_id, created_date DESC);
CREATE INDEX IF NOT EXISTS idx_order_requests_order_date   ON order_requests (organization_id, order_date DESC);
CREATE INDEX IF NOT EXISTS idx_order_requests_status       ON order_requests (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_order_requests_supplier     ON order_requests (organization_id, supplier_id) WHERE supplier_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_order_requests_search       ON order_requests (organization_id, request_no, supplier_name);

-- ---------------------------------------------------------------------------
-- purchase_orders  (one row per supplier purchase order)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS purchase_orders (
    purchase_order_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID          NOT NULL,
    code                  VARCHAR(50)   NOT NULL,
    supplier_id           UUID,
    supplier_name         VARCHAR(255)  NOT NULL,
    supplier_phone        VARCHAR(20),
    supplier_gstin        VARCHAR(15),
    po_date               BIGINT        NOT NULL,
    gross_amount          NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount_amount       NUMERIC(12,2) NOT NULL DEFAULT 0,
    taxable_amount        NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount            NUMERIC(12,2) NOT NULL DEFAULT 0,
    cgst_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    sgst_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    igst_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    other_charges         NUMERIC(12,2) NOT NULL DEFAULT 0,
    round_off             NUMERIC(12,2) NOT NULL DEFAULT 0,
    grand_total           NUMERIC(12,2) NOT NULL DEFAULT 0,
    amount_paid           NUMERIC(12,2) NOT NULL DEFAULT 0,
    balance_due           NUMERIC(12,2) NOT NULL DEFAULT 0,
    status                VARCHAR(20)   NOT NULL DEFAULT 'Draft',
    completed_date        BIGINT,
    notes                 TEXT,
    is_deleted            BOOLEAN       NOT NULL DEFAULT FALSE,
    created_date          BIGINT        NOT NULL,
    updated_date          BIGINT        NOT NULL,
    created_by            UUID,
    updated_by            UUID,
    CHECK (gross_amount    >= 0),
    CHECK (discount_amount >= 0),
    CHECK (taxable_amount  >= 0),
    CHECK (tax_amount      >= 0),
    CHECK (cgst_amount     >= 0),
    CHECK (sgst_amount     >= 0),
    CHECK (igst_amount     >= 0),
    CHECK (other_charges   >= 0),
    CHECK (grand_total     >= 0),
    CHECK (amount_paid     >= 0),
    CHECK (balance_due     >= 0),
    CHECK (amount_paid <= grand_total),
    CHECK (status IN ('Draft','Completed')),
    CONSTRAINT ck_purchase_orders_completed_date CHECK (
        status <> 'Completed' OR completed_date IS NOT NULL
    ),
    CONSTRAINT fk_purchase_orders_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_purchase_orders_org_id   UNIQUE (organization_id, purchase_order_id),
    CONSTRAINT uq_purchase_orders_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_purchase_orders_supplier FOREIGN KEY (organization_id, supplier_id)
        REFERENCES suppliers (organization_id, supplier_id) ON DELETE RESTRICT,
    CONSTRAINT fk_purchase_orders_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_purchase_orders_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
-- round_off may be negative (grand_total minus the unrounded taxable + tax +
-- other_charges). RESTRICT on the composite FKs is deliberate - see the
-- customers note above.
CREATE INDEX IF NOT EXISTS idx_purchase_orders_organization_id ON purchase_orders (organization_id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_org_created ON purchase_orders (organization_id, created_date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_purchase_orders_org_status  ON purchase_orders (organization_id, status) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_purchase_orders_org_po_date ON purchase_orders (organization_id, po_date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier    ON purchase_orders (supplier_id) WHERE supplier_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier_name_trgm ON purchase_orders USING gin (supplier_name gin_trgm_ops);
DROP TRIGGER IF EXISTS trg_purchase_orders_ts ON purchase_orders;
CREATE TRIGGER trg_purchase_orders_ts BEFORE INSERT OR UPDATE ON purchase_orders
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- purchase_order_items  (one row per line; a line is either a product or a
-- spare part, never both. Line discount_amount is rupees for the whole line;
-- taxable_amount = quantity * unit_cost - discount_amount)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS purchase_order_items (
    purchase_order_item_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID          NOT NULL,
    purchase_order_id     UUID          NOT NULL,
    line_no               INTEGER       NOT NULL,
    item_type             VARCHAR(20)   NOT NULL,
    product_id            UUID,
    spare_part_id         UUID,
    item_name             VARCHAR(255)  NOT NULL,
    sku                   VARCHAR(100),
    hsn                   VARCHAR(15),
    tax_id                UUID,
    quantity              INTEGER       NOT NULL DEFAULT 1,
    unit_cost             NUMERIC(12,2) NOT NULL DEFAULT 0,
    unit_mrp              NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount_amount       NUMERIC(12,2) NOT NULL DEFAULT 0,
    gst_rate              NUMERIC(5,2)  NOT NULL DEFAULT 0,
    taxable_amount        NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount            NUMERIC(12,2) NOT NULL DEFAULT 0,
    line_total            NUMERIC(12,2) NOT NULL DEFAULT 0,
    created_date          BIGINT        NOT NULL,
    updated_date          BIGINT        NOT NULL,
    CHECK (line_no         >= 1),
    CHECK (quantity        >= 1),
    CHECK (unit_cost       >= 0),
    CHECK (unit_mrp        >= 0),
    CHECK (discount_amount >= 0),
    CHECK (gst_rate        >= 0),
    CHECK (taxable_amount  >= 0),
    CHECK (tax_amount      >= 0),
    CHECK (line_total      >= 0),
    CHECK (item_type IN ('product','spare_part')),
    CONSTRAINT ck_purchase_order_items_item_ref CHECK (
        (item_type = 'product'    AND product_id    IS NOT NULL AND spare_part_id IS NULL)
        OR
        (item_type = 'spare_part' AND spare_part_id IS NOT NULL AND product_id    IS NULL)
    ),
    CONSTRAINT fk_purchase_order_items_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_purchase_order_items_line UNIQUE (purchase_order_id, line_no),
    CONSTRAINT fk_purchase_order_items_purchase_order FOREIGN KEY (organization_id, purchase_order_id)
        REFERENCES purchase_orders (organization_id, purchase_order_id) ON DELETE CASCADE,
    CONSTRAINT fk_purchase_order_items_product FOREIGN KEY (organization_id, product_id)
        REFERENCES products (organization_id, product_id) ON DELETE RESTRICT,
    CONSTRAINT fk_purchase_order_items_spare_part FOREIGN KEY (organization_id, spare_part_id)
        REFERENCES spare_parts (organization_id, spare_part_id) ON DELETE RESTRICT,
    CONSTRAINT fk_purchase_order_items_tax FOREIGN KEY (organization_id, tax_id)
        REFERENCES taxes (organization_id, tax_id) ON DELETE RESTRICT
);
-- item_name, sku, hsn and gst_rate are snapshots at save time. The composite
-- FKs use the default MATCH SIMPLE, so whichever of product_id /
-- spare_part_id is NULL skips its FK check.
CREATE INDEX IF NOT EXISTS idx_purchase_order_items_organization_id ON purchase_order_items (organization_id);
CREATE INDEX IF NOT EXISTS idx_purchase_order_items_purchase_order ON purchase_order_items (purchase_order_id, line_no);
CREATE INDEX IF NOT EXISTS idx_purchase_order_items_product    ON purchase_order_items (organization_id, product_id) WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_purchase_order_items_spare_part ON purchase_order_items (organization_id, spare_part_id) WHERE spare_part_id IS NOT NULL;
DROP TRIGGER IF EXISTS trg_purchase_order_items_ts ON purchase_order_items;
CREATE TRIGGER trg_purchase_order_items_ts BEFORE INSERT OR UPDATE ON purchase_order_items
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- purchase_order_payments  (one row per payment made to the supplier against
-- a PO; supports partial / multiple payments)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS purchase_order_payments (
    purchase_order_payment_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID          NOT NULL,
    purchase_order_id     UUID          NOT NULL,
    payment_mode_id       UUID          NOT NULL,
    amount                NUMERIC(12,2) NOT NULL,
    payment_date          BIGINT        NOT NULL,
    reference_no          VARCHAR(100),
    notes                 TEXT,
    created_date          BIGINT        NOT NULL,
    updated_date          BIGINT        NOT NULL,
    created_by            UUID,
    updated_by            UUID,
    CHECK (amount > 0),
    CONSTRAINT fk_purchase_order_payments_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_purchase_order_payments_purchase_order FOREIGN KEY (organization_id, purchase_order_id)
        REFERENCES purchase_orders (organization_id, purchase_order_id) ON DELETE CASCADE,
    CONSTRAINT fk_purchase_order_payments_payment_mode FOREIGN KEY (organization_id, payment_mode_id)
        REFERENCES payment_modes (organization_id, payment_mode_id) ON DELETE RESTRICT,
    CONSTRAINT fk_purchase_order_payments_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_purchase_order_payments_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
-- reference_no holds the UTR / cheque / transaction id where applicable.
CREATE INDEX IF NOT EXISTS idx_purchase_order_payments_organization_id ON purchase_order_payments (organization_id);
CREATE INDEX IF NOT EXISTS idx_purchase_order_payments_purchase_order ON purchase_order_payments (purchase_order_id, payment_date);
DROP TRIGGER IF EXISTS trg_purchase_order_payments_ts ON purchase_order_payments;
CREATE TRIGGER trg_purchase_order_payments_ts BEFORE INSERT OR UPDATE ON purchase_order_payments
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ===========================================================================
-- Sales Orders: customer sale header, line items, and payments received
-- against the sale. A sale can mix products, spare parts and services -
-- sales_order_items carries an item_type discriminator with exactly one of
-- product_id / spare_part_id / service_type_id set. code is the
-- human-readable id shown in the UI (INV00001 style, allocated from
-- organization_code_sequences exactly like purchase orders). customer_id is
-- NULL for a guest customer; name, phone and gstin are always snapshotted on
-- the header. unit_price is GST exclusive - tax is added on top. Header money
-- columns are denormalized so list views never sum lines; amount_paid /
-- balance_due are rolled up by the application whenever a payment row
-- changes. status is a CHECK list (Draft, Completed): moving to Completed
-- deducts product / spare part line quantities from products.stock /
-- spare_parts.stock (rejected when stock is short unless
-- negative_stock_allowed), adds grand_total / product quantities to the
-- customer's total_spent / products_count, and stamps completed_date - all in
-- the same transaction; a Completed sale's lines are read-only. order_date,
-- payment_date and all audit timestamps are unix epoch seconds stored as
-- BIGINT. List views hide rows where is_deleted is TRUE. No seed rows.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- sales_orders  (one row per customer sale)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sales_orders (
    sales_order_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID          NOT NULL,
    code                  VARCHAR(50)   NOT NULL,
    customer_id           UUID,
    customer_name         VARCHAR(255)  NOT NULL,
    customer_phone        VARCHAR(20),
    customer_gstin        VARCHAR(15),
    order_date            BIGINT        NOT NULL,
    gross_amount          NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount_amount       NUMERIC(12,2) NOT NULL DEFAULT 0,
    taxable_amount        NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount            NUMERIC(12,2) NOT NULL DEFAULT 0,
    cgst_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    sgst_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    igst_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    other_charges         NUMERIC(12,2) NOT NULL DEFAULT 0,
    round_off             NUMERIC(12,2) NOT NULL DEFAULT 0,
    grand_total           NUMERIC(12,2) NOT NULL DEFAULT 0,
    amount_paid           NUMERIC(12,2) NOT NULL DEFAULT 0,
    balance_due           NUMERIC(12,2) NOT NULL DEFAULT 0,
    status                VARCHAR(20)   NOT NULL DEFAULT 'Draft',
    completed_date        BIGINT,
    notes                 TEXT,
    is_deleted            BOOLEAN       NOT NULL DEFAULT FALSE,
    created_date          BIGINT        NOT NULL,
    updated_date          BIGINT        NOT NULL,
    created_by            UUID,
    updated_by            UUID,
    CHECK (gross_amount    >= 0),
    CHECK (discount_amount >= 0),
    CHECK (taxable_amount  >= 0),
    CHECK (tax_amount      >= 0),
    CHECK (cgst_amount     >= 0),
    CHECK (sgst_amount     >= 0),
    CHECK (igst_amount     >= 0),
    CHECK (other_charges   >= 0),
    CHECK (grand_total     >= 0),
    CHECK (amount_paid     >= 0),
    CHECK (balance_due     >= 0),
    CHECK (amount_paid <= grand_total),
    CHECK (status IN ('Draft','Completed')),
    CONSTRAINT ck_sales_orders_completed_date CHECK (
        status <> 'Completed' OR completed_date IS NOT NULL
    ),
    CONSTRAINT fk_sales_orders_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_sales_orders_org_id   UNIQUE (organization_id, sales_order_id),
    CONSTRAINT uq_sales_orders_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_sales_orders_customer FOREIGN KEY (organization_id, customer_id)
        REFERENCES customers (organization_id, customer_id) ON DELETE RESTRICT,
    CONSTRAINT fk_sales_orders_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_sales_orders_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
-- round_off may be negative (grand_total minus the unrounded taxable + tax +
-- other_charges). RESTRICT on the composite FKs is deliberate - see the
-- customers note above.
CREATE INDEX IF NOT EXISTS idx_sales_orders_organization_id ON sales_orders (organization_id);
CREATE INDEX IF NOT EXISTS idx_sales_orders_org_created    ON sales_orders (organization_id, created_date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_sales_orders_org_status     ON sales_orders (organization_id, status) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_sales_orders_org_order_date ON sales_orders (organization_id, order_date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_sales_orders_customer       ON sales_orders (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_orders_customer_name_trgm ON sales_orders USING gin (customer_name gin_trgm_ops);
DROP TRIGGER IF EXISTS trg_sales_orders_ts ON sales_orders;
CREATE TRIGGER trg_sales_orders_ts BEFORE INSERT OR UPDATE ON sales_orders
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- sales_order_items  (one row per line; a line is exactly one of a product,
-- a spare part or a service type. Line discount_amount is rupees for the
-- whole line; taxable_amount = quantity * unit_price - discount_amount)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sales_order_items (
    sales_order_item_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID          NOT NULL,
    sales_order_id        UUID          NOT NULL,
    line_no               INTEGER       NOT NULL,
    item_type             VARCHAR(20)   NOT NULL,
    product_id            UUID,
    spare_part_id         UUID,
    service_type_id       UUID,
    item_name             VARCHAR(255)  NOT NULL,
    sku                   VARCHAR(100),
    hsn                   VARCHAR(15),
    tax_id                UUID,
    quantity              INTEGER       NOT NULL DEFAULT 1,
    unit_price            NUMERIC(12,2) NOT NULL DEFAULT 0,
    unit_mrp              NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount_amount       NUMERIC(12,2) NOT NULL DEFAULT 0,
    gst_rate              NUMERIC(5,2)  NOT NULL DEFAULT 0,
    taxable_amount        NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount            NUMERIC(12,2) NOT NULL DEFAULT 0,
    line_total            NUMERIC(12,2) NOT NULL DEFAULT 0,
    created_date          BIGINT        NOT NULL,
    updated_date          BIGINT        NOT NULL,
    CHECK (line_no         >= 1),
    CHECK (quantity        >= 1),
    CHECK (unit_price      >= 0),
    CHECK (unit_mrp        >= 0),
    CHECK (discount_amount >= 0),
    CHECK (gst_rate        >= 0),
    CHECK (taxable_amount  >= 0),
    CHECK (tax_amount      >= 0),
    CHECK (line_total      >= 0),
    CHECK (item_type IN ('product','spare_part','service')),
    CONSTRAINT ck_sales_order_items_item_ref CHECK (
        (item_type = 'product'    AND product_id      IS NOT NULL AND spare_part_id IS NULL AND service_type_id IS NULL)
        OR
        (item_type = 'spare_part' AND spare_part_id   IS NOT NULL AND product_id    IS NULL AND service_type_id IS NULL)
        OR
        (item_type = 'service'    AND service_type_id IS NOT NULL AND product_id    IS NULL AND spare_part_id   IS NULL)
    ),
    CONSTRAINT fk_sales_order_items_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_sales_order_items_line UNIQUE (sales_order_id, line_no),
    CONSTRAINT fk_sales_order_items_sales_order FOREIGN KEY (organization_id, sales_order_id)
        REFERENCES sales_orders (organization_id, sales_order_id) ON DELETE CASCADE,
    CONSTRAINT fk_sales_order_items_product FOREIGN KEY (organization_id, product_id)
        REFERENCES products (organization_id, product_id) ON DELETE RESTRICT,
    CONSTRAINT fk_sales_order_items_spare_part FOREIGN KEY (organization_id, spare_part_id)
        REFERENCES spare_parts (organization_id, spare_part_id) ON DELETE RESTRICT,
    CONSTRAINT fk_sales_order_items_service_type FOREIGN KEY (organization_id, service_type_id)
        REFERENCES service_types (organization_id, service_type_id) ON DELETE RESTRICT,
    CONSTRAINT fk_sales_order_items_tax FOREIGN KEY (organization_id, tax_id)
        REFERENCES taxes (organization_id, tax_id) ON DELETE RESTRICT
);
-- item_name, sku, hsn and gst_rate are snapshots at save time. The composite
-- FKs use the default MATCH SIMPLE, so whichever ref columns are NULL skip
-- their FK check.
CREATE INDEX IF NOT EXISTS idx_sales_order_items_organization_id ON sales_order_items (organization_id);
CREATE INDEX IF NOT EXISTS idx_sales_order_items_sales_order  ON sales_order_items (sales_order_id, line_no);
CREATE INDEX IF NOT EXISTS idx_sales_order_items_product      ON sales_order_items (organization_id, product_id) WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_order_items_spare_part   ON sales_order_items (organization_id, spare_part_id) WHERE spare_part_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_order_items_service_type ON sales_order_items (organization_id, service_type_id) WHERE service_type_id IS NOT NULL;
DROP TRIGGER IF EXISTS trg_sales_order_items_ts ON sales_order_items;
CREATE TRIGGER trg_sales_order_items_ts BEFORE INSERT OR UPDATE ON sales_order_items
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- sales_order_payments  (one row per payment received from the customer
-- against a sale; supports partial / multiple payments)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sales_order_payments (
    sales_order_payment_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID          NOT NULL,
    sales_order_id        UUID          NOT NULL,
    payment_mode_id       UUID          NOT NULL,
    amount                NUMERIC(12,2) NOT NULL,
    payment_date          BIGINT        NOT NULL,
    reference_no          VARCHAR(100),
    notes                 TEXT,
    created_date          BIGINT        NOT NULL,
    updated_date          BIGINT        NOT NULL,
    created_by            UUID,
    updated_by            UUID,
    CHECK (amount > 0),
    CONSTRAINT fk_sales_order_payments_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_sales_order_payments_sales_order FOREIGN KEY (organization_id, sales_order_id)
        REFERENCES sales_orders (organization_id, sales_order_id) ON DELETE CASCADE,
    CONSTRAINT fk_sales_order_payments_payment_mode FOREIGN KEY (organization_id, payment_mode_id)
        REFERENCES payment_modes (organization_id, payment_mode_id) ON DELETE RESTRICT,
    CONSTRAINT fk_sales_order_payments_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_sales_order_payments_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);
-- reference_no holds the UTR / cheque / transaction id where applicable.
CREATE INDEX IF NOT EXISTS idx_sales_order_payments_organization_id ON sales_order_payments (organization_id);
CREATE INDEX IF NOT EXISTS idx_sales_order_payments_sales_order ON sales_order_payments (sales_order_id, payment_date);
DROP TRIGGER IF EXISTS trg_sales_order_payments_ts ON sales_order_payments;
CREATE TRIGGER trg_sales_order_payments_ts BEFORE INSERT OR UPDATE ON sales_order_payments
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- sales_returns  (one row per product return against a Completed sales order)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sales_returns (
    sales_return_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID          NOT NULL,
    code                  VARCHAR(50)   NOT NULL,
    sales_order_id        UUID          NOT NULL,
    sales_order_code      VARCHAR(50)   NOT NULL,
    customer_id           UUID,
    customer_name         VARCHAR(255)  NOT NULL,
    customer_phone        VARCHAR(20),
    return_date           BIGINT        NOT NULL,
    resolution            VARCHAR(30)   NOT NULL DEFAULT 'Refund',
    payment_mode_id       UUID,
    refund_reference      VARCHAR(100),
    total_taxable_amount  NUMERIC(12,2) NOT NULL DEFAULT 0,
    total_tax_amount      NUMERIC(12,2) NOT NULL DEFAULT 0,
    total_return_amount   NUMERIC(12,2) NOT NULL DEFAULT 0,
    status                VARCHAR(20)   NOT NULL DEFAULT 'Completed',
    notes                 TEXT,
    is_deleted            BOOLEAN       NOT NULL DEFAULT FALSE,
    created_date          BIGINT        NOT NULL,
    updated_date          BIGINT        NOT NULL,
    created_by            UUID,
    updated_by            UUID,
    CHECK (total_taxable_amount >= 0),
    CHECK (total_tax_amount >= 0),
    CHECK (total_return_amount >= 0),
    CHECK (resolution IN ('Refund', 'Replacement', 'Repair', 'Store Credit')),
    CONSTRAINT fk_sales_returns_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_sales_returns_org_id   UNIQUE (organization_id, sales_return_id),
    CONSTRAINT uq_sales_returns_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_sales_returns_sales_order FOREIGN KEY (organization_id, sales_order_id)
        REFERENCES sales_orders (organization_id, sales_order_id) ON DELETE RESTRICT,
    CONSTRAINT fk_sales_returns_customer FOREIGN KEY (organization_id, customer_id)
        REFERENCES customers (organization_id, customer_id) ON DELETE SET NULL,
    CONSTRAINT fk_sales_returns_payment_mode FOREIGN KEY (organization_id, payment_mode_id)
        REFERENCES payment_modes (organization_id, payment_mode_id) ON DELETE SET NULL,
    CONSTRAINT fk_sales_returns_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_sales_returns_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_sales_returns_organization_id ON sales_returns (organization_id);
CREATE INDEX IF NOT EXISTS idx_sales_returns_sales_order     ON sales_returns (sales_order_id);
CREATE INDEX IF NOT EXISTS idx_sales_returns_customer        ON sales_returns (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_returns_return_date     ON sales_returns (organization_id, return_date DESC) WHERE is_deleted = FALSE;

DROP TRIGGER IF EXISTS trg_sales_returns_ts ON sales_returns;
CREATE TRIGGER trg_sales_returns_ts BEFORE INSERT OR UPDATE ON sales_returns
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- ---------------------------------------------------------------------------
-- sales_return_items  (line items for a sales return; captures returned qty,
-- return reason, condition, serial number, remarks, and restocking status)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sales_return_items (
    sales_return_item_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID          NOT NULL,
    sales_return_id       UUID          NOT NULL,
    sales_order_item_id   UUID          NOT NULL,
    item_type             VARCHAR(20)   NOT NULL DEFAULT 'product',
    product_id            UUID,
    spare_part_id         UUID,
    service_type_id       UUID,
    item_name             VARCHAR(255)  NOT NULL,
    sku                   VARCHAR(100),
    hsn                   VARCHAR(15),
    quantity              INTEGER       NOT NULL DEFAULT 1,
    unit_price            NUMERIC(12,2) NOT NULL DEFAULT 0,
    gst_rate              NUMERIC(5,2)  NOT NULL DEFAULT 0,
    taxable_amount        NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount            NUMERIC(12,2) NOT NULL DEFAULT 0,
    return_total          NUMERIC(12,2) NOT NULL DEFAULT 0,
    return_reason         VARCHAR(100)  NOT NULL,
    product_condition     VARCHAR(50)   NOT NULL,
    serial_number         VARCHAR(100),
    inspection_remarks    TEXT,
    inventory_restocked   BOOLEAN       NOT NULL DEFAULT FALSE,
    created_date          BIGINT        NOT NULL,
    updated_date          BIGINT        NOT NULL,
    CHECK (quantity > 0),
    CHECK (unit_price >= 0),
    CHECK (taxable_amount >= 0),
    CHECK (tax_amount >= 0),
    CHECK (return_total >= 0),
    CHECK (item_type IN ('product', 'spare_part', 'service')),
    CONSTRAINT fk_sales_return_items_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE CASCADE,
    CONSTRAINT fk_sales_return_items_sales_return FOREIGN KEY (sales_return_id)
        REFERENCES sales_returns (sales_return_id) ON DELETE CASCADE,
    CONSTRAINT fk_sales_return_items_sales_order_item FOREIGN KEY (sales_order_item_id)
        REFERENCES sales_order_items (sales_order_item_id) ON DELETE RESTRICT,
    CONSTRAINT fk_sales_return_items_product FOREIGN KEY (organization_id, product_id)
        REFERENCES products (organization_id, product_id) ON DELETE SET NULL,
    CONSTRAINT fk_sales_return_items_spare_part FOREIGN KEY (organization_id, spare_part_id)
        REFERENCES spare_parts (organization_id, spare_part_id) ON DELETE SET NULL,
    CONSTRAINT fk_sales_return_items_service_type FOREIGN KEY (organization_id, service_type_id)
        REFERENCES service_types (organization_id, service_type_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_sales_return_items_organization_id ON sales_return_items (organization_id);
CREATE INDEX IF NOT EXISTS idx_sales_return_items_return          ON sales_return_items (sales_return_id);
CREATE INDEX IF NOT EXISTS idx_sales_return_items_so_item         ON sales_return_items (sales_order_item_id);
CREATE INDEX IF NOT EXISTS idx_sales_return_items_product         ON sales_return_items (organization_id, product_id) WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_return_items_spare_part      ON sales_return_items (organization_id, spare_part_id) WHERE spare_part_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_sales_return_items_ts ON sales_return_items;
CREATE TRIGGER trg_sales_return_items_ts BEFORE INSERT OR UPDATE ON sales_return_items
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- ===========================================================================
-- Inventory Management Schema (Stock Adjustments & Inventory Transactions)
-- Module: Inventory & Warehouse (Service 360 ERP)
-- Tables: stock_adjustments, inventory_transactions
-- Sequence Code Prefix: SA (e.g. SA-0001)
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. stock_adjustments (one row per damaged/lost/correction inventory event)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_adjustments (
    stock_adjustment_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id               UUID          NOT NULL,
    adjustment_number             VARCHAR(50)   NOT NULL,
    item_type                     VARCHAR(20)   NOT NULL DEFAULT 'product',
    product_id                    UUID,
    spare_part_id                 UUID,
    adjustment_type               VARCHAR(50)   NOT NULL DEFAULT 'DAMAGED',
    quantity                      INTEGER       NOT NULL DEFAULT 0,
    reason                        VARCHAR(255)  NOT NULL,
    remarks                       TEXT,
    attachment_url                VARCHAR(500),
    previous_on_hand_quantity     INTEGER       NOT NULL DEFAULT 0,
    new_on_hand_quantity          INTEGER       NOT NULL DEFAULT 0,
    previous_available_quantity   INTEGER       NOT NULL DEFAULT 0,
    new_available_quantity        INTEGER       NOT NULL DEFAULT 0,
    previous_damaged_quantity     INTEGER       NOT NULL DEFAULT 0,
    new_damaged_quantity          INTEGER       NOT NULL DEFAULT 0,
    status                        VARCHAR(30)   NOT NULL DEFAULT 'COMPLETED',
    created_by                    UUID,
    approved_by                   UUID,
    created_date                  BIGINT        NOT NULL,
    updated_date                  BIGINT        NOT NULL,
    CHECK (quantity >= 0),
    CHECK (item_type IN ('product', 'spare_part')),
    CHECK (product_id IS NOT NULL OR spare_part_id IS NOT NULL),
    CONSTRAINT fk_stock_adjustments_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_stock_adjustments_org_id     UNIQUE (organization_id, stock_adjustment_id),
    CONSTRAINT uq_stock_adjustments_org_number UNIQUE (organization_id, adjustment_number),
    CONSTRAINT fk_stock_adjustments_product FOREIGN KEY (product_id)
        REFERENCES products (product_id) ON DELETE RESTRICT,
    CONSTRAINT fk_stock_adjustments_spare_part FOREIGN KEY (spare_part_id)
        REFERENCES spare_parts (spare_part_id) ON DELETE RESTRICT,
    CONSTRAINT fk_stock_adjustments_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_stock_adjustments_approved_by FOREIGN KEY (approved_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);

-- Indexes for stock_adjustments
CREATE INDEX IF NOT EXISTS idx_stock_adjustments_organization_id ON stock_adjustments (organization_id);
CREATE INDEX IF NOT EXISTS idx_stock_adjustments_product         ON stock_adjustments (organization_id, product_id) WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_stock_adjustments_spare_part      ON stock_adjustments (organization_id, spare_part_id) WHERE spare_part_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_stock_adjustments_created_date    ON stock_adjustments (organization_id, created_date DESC);
CREATE INDEX IF NOT EXISTS idx_stock_adjustments_adjustment_type ON stock_adjustments (organization_id, adjustment_type);

-- Trigger to maintain created_date / updated_date
DROP TRIGGER IF EXISTS trg_stock_adjustments_ts ON stock_adjustments;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_set_master_timestamps') THEN
        CREATE TRIGGER trg_stock_adjustments_ts BEFORE INSERT OR UPDATE ON stock_adjustments
            FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();
    END IF;
END $$;


-- ---------------------------------------------------------------------------
-- 2. inventory_transactions (complete audit trail & stock movement ledger)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS inventory_transactions (
    transaction_id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id               UUID          NOT NULL,
    product_id                    UUID,
    spare_part_id                 UUID,
    reference_id                  UUID,
    reference_type                VARCHAR(50)   NOT NULL,
    transaction_type              VARCHAR(50)   NOT NULL,
    quantity_in                   INTEGER       NOT NULL DEFAULT 0,
    quantity_out                  INTEGER       NOT NULL DEFAULT 0,
    previous_balance              INTEGER       NOT NULL,
    new_balance                   INTEGER       NOT NULL,
    remarks                       TEXT,
    created_by                    UUID,
    transaction_date              BIGINT        NOT NULL,
    CHECK (quantity_in >= 0),
    CHECK (quantity_out >= 0),
    CHECK (product_id IS NOT NULL OR spare_part_id IS NOT NULL),
    CONSTRAINT fk_inventory_transactions_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE CASCADE,
    CONSTRAINT fk_inventory_transactions_product FOREIGN KEY (product_id)
        REFERENCES products (product_id) ON DELETE SET NULL,
    CONSTRAINT fk_inventory_transactions_spare_part FOREIGN KEY (spare_part_id)
        REFERENCES spare_parts (spare_part_id) ON DELETE SET NULL,
    CONSTRAINT fk_inventory_transactions_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);

-- Indexes for inventory_transactions
CREATE INDEX IF NOT EXISTS idx_inventory_transactions_organization_id ON inventory_transactions (organization_id);
CREATE INDEX IF NOT EXISTS idx_inventory_transactions_product         ON inventory_transactions (organization_id, product_id) WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_inventory_transactions_spare_part      ON inventory_transactions (organization_id, spare_part_id) WHERE spare_part_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_inventory_transactions_reference       ON inventory_transactions (reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_inventory_transactions_date            ON inventory_transactions (organization_id, transaction_date DESC);


-- ===========================================================================
-- Stored Procedure: seed default master rows for a newly-created organization.
--
-- Inserts default rows for implemented master tables owned by POSTGRES_DB.sql:
--   colors, brands, units, locations, customer_categories, customer_types,
--   customer_tags, lead_sources, lead_statuses, follow_up_types,
--   follow_up_results, priorities, lost_reasons, product_categories, taxes,
--   warranty_types, service_types, complaint_types, service_statuses, skills,
--   visit_types, stock_adjustment_reasons, quotation_statuses, sales_statuses,
--   expense_categories, amc_plans, warranties, suppliers, payment_modes,
--   products, spare_parts.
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

    -- brands: no pre-filled seed data (user-managed)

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

    -- locations & customer_categories: no pre-filled seed data (user-managed)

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

    -- lost_reasons (no color/is_default in seed)
    INSERT INTO lost_reasons (organization_id, code, name, description, display_order, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'LSR001','Price','Too expensive',10,TRUE,v_now,v_now),
        (p_organization_id,'LSR002','Competitor','Chose competitor',20,TRUE,v_now,v_now),
        (p_organization_id,'LSR003','Timing','Not the right time',30,TRUE,v_now,v_now),
        (p_organization_id,'LSR004','No Budget','Budget constraints',40,TRUE,v_now,v_now),
        (p_organization_id,'LSR005','No Need','Requirement dropped',50,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- product_categories: no pre-filled seed data (user-managed)

    -- taxes
    INSERT INTO taxes (organization_id, code, name, description, rate, cgst, sgst, igst, display_order, color, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'TAX001','GST 0%','Exempt',0,0,0,0,10,'#94A3B8',FALSE,TRUE,v_now,v_now),
        (p_organization_id,'TAX002','GST 5%','Reduced slab',5,2.5,2.5,5,20,'#10B981',FALSE,TRUE,v_now,v_now),
        (p_organization_id,'TAX003','GST 12%','Standard reduced',12,6,6,12,30,'#F59E0B',FALSE,TRUE,v_now,v_now),
        (p_organization_id,'TAX004','GST 18%','Standard',18,9,9,18,40,'#3B82F6',TRUE,TRUE,v_now,v_now),
        (p_organization_id,'TAX005','GST 28%','Luxury slab',28,14,14,28,50,'#EF4444',FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- warranty_types
    INSERT INTO warranty_types (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'WTY001','Internal Warranty','Company / service center warranty','#3B82F6',10,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'WTY002','Manufacturer Warranty','OEM / brand warranty','#10B981',20,FALSE,TRUE,v_now,v_now)
    ON CONFLICT DO NOTHING;

    -- products, spare_parts, service_types, complaint_types: no pre-filled seed data (user-managed)

    -- service_statuses
    INSERT INTO service_statuses (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'SST001','Open','Newly created','#3B82F6',10,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'SST002','Assigned','Technician assigned','#8B5CF6',20,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'SST003','In Progress','Work started','#F59E0B',30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'SST004','On Hold','Awaiting parts','#EAB308',40,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'SST005','Resolved','Marked resolved','#10B981',50,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'SST006','Closed','Customer signed off','#22C55E',60,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- skills, visit_types, amc_plans, warranties, suppliers: no pre-filled seed data (user-managed)

    -- stock_adjustment_reasons
    INSERT INTO stock_adjustment_reasons (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'SAR001','Broken','Damaged or broken item','#EF4444',10,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'SAR002','Expired','Shelf life or validity expired','#F59E0B',20,FALSE,TRUE,v_now,v_now)
    ON CONFLICT DO NOTHING;

    -- quotation_statuses
    INSERT INTO quotation_statuses (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'QST001','Draft','In preparation','#64748B',10,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'QST002','Sent','Shared with customer','#3B82F6',20,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'QST003','Accepted','Won','#10B981',30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'QST004','Rejected','Lost','#EF4444',40,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'QST005','Expired','Validity lapsed','#F59E0B',50,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- sales_statuses
    INSERT INTO sales_statuses (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'SLS001','Confirmed','PO received','#3B82F6',10,TRUE,TRUE,v_now,v_now),
        (p_organization_id,'SLS002','Dispatched','Shipped','#F59E0B',20,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'SLS003','Delivered','Received by customer','#10B981',30,FALSE,TRUE,v_now,v_now),
        (p_organization_id,'SLS004','Cancelled','Order cancelled','#EF4444',40,FALSE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- payment_modes (only Cash seeded by default)
    INSERT INTO payment_modes (organization_id, code, name, description, payment_type, currency, gateway, charge, ledger_account, instant_settlement, color, display_order, is_default, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'PMD001','Cash','Physical cash','Cash','INR','—',0,'Cash Drawer',TRUE,'#10B981',10,TRUE,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- expense_categories
    INSERT INTO expense_categories (organization_id, code, name, description, display_order, is_active, created_date, updated_date)
    VALUES
        (p_organization_id,'EXC001','Fuel','Vehicle fuel',10,TRUE,v_now,v_now),
        (p_organization_id,'EXC002','Travel','Field travel',20,TRUE,v_now,v_now),
        (p_organization_id,'EXC003','Salaries','Payroll',30,TRUE,v_now,v_now),
        (p_organization_id,'EXC004','Rent','Office & warehouse',40,TRUE,v_now,v_now),
        (p_organization_id,'EXC005','Utilities','Power, internet',50,TRUE,v_now,v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;

    -- Align generated-code sequences with seeded rows (next color is CLR006, etc).
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'locations', 'LOC');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'colors', 'CLR');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'customer_categories', 'CCT');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'customer_types', 'CTP');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'customer_tags', 'TAG');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'lead_sources', 'SRC');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'lead_statuses', 'LST');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'follow_up_types', 'FUT');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'follow_up_results', 'FUR');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'priorities', 'PRI');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'lost_reasons', 'LSR');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'brands', 'BRD');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'units', 'UNT');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'product_categories', 'PCT');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'warranty_types', 'WTY');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'service_types', 'SVT');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'complaint_types', 'CPT');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'service_statuses', 'SST');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'skills', 'SKL');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'visit_types', 'VST');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'stock_adjustment_reasons', 'SAR');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'quotation_statuses', 'QST');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'sales_statuses', 'SLS');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'expense_categories', 'EXC');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'taxes', 'TAX');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'products', 'PRD');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'spare_parts', 'SPR');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'amc_plans', 'AMC');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'warranties', 'WRT');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'suppliers', 'SPL');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'payment_modes', 'PMD');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'customers', 'CUS');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'quotations', 'QT');
    -- No seed rows for staff_members; registers the STF prefix so the first
    -- generated staff code is STF00001.
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'staff_members', 'STF');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'leads', 'LD');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'purchase_orders', 'PO');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'sales_orders', 'INV');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'sales_returns', 'SRTN');
    PERFORM fn_upsert_org_code_sequence(p_organization_id, 'stock_adjustments', 'SA', 'adjustment_number');
    IF to_regclass('public.credit_notes') IS NOT NULL THEN
        PERFORM fn_upsert_org_code_sequence(p_organization_id, 'credit_notes', 'CN-');
    END IF;
END;
$$;

-- Backfill sequences for organizations that already exist when this script is re-run.
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN SELECT organization_id FROM organizations LOOP
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'locations', 'LOC');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'colors', 'CLR');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'customer_categories', 'CCT');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'customer_types', 'CTP');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'customer_tags', 'TAG');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'lead_sources', 'SRC');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'lead_statuses', 'LST');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'follow_up_types', 'FUT');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'follow_up_results', 'FUR');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'priorities', 'PRI');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'lost_reasons', 'LSR');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'brands', 'BRD');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'units', 'UNT');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'product_categories', 'PCT');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'warranty_types', 'WTY');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'service_types', 'SVT');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'complaint_types', 'CPT');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'service_statuses', 'SST');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'skills', 'SKL');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'visit_types', 'VST');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'stock_adjustment_reasons', 'SAR');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'quotation_statuses', 'QST');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'sales_statuses', 'SLS');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'expense_categories', 'EXC');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'taxes', 'TAX');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'products', 'PRD');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'spare_parts', 'SPR');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'amc_plans', 'AMC');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'warranties', 'WRT');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'suppliers', 'SPL');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'payment_modes', 'PMD');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'customers', 'CUS');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'quotations', 'QT');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'staff_members', 'STF');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'leads', 'LD');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'purchase_orders', 'PO');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'sales_orders', 'INV');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'sales_returns', 'SRTN');
        PERFORM fn_upsert_org_code_sequence(r.organization_id, 'stock_adjustments', 'SA', 'adjustment_number');
    END LOOP;
END $$;


-- ===========================================================================
-- Function: per-master-table row counts for a single organization.
--
-- Returns one row per master table with (resource, table_name, count) where
-- `resource` is the API resource key used by the masters module, `table_name`
-- is the physical Postgres table, and `count` is the total number of rows for
-- the given organization with NO active/inactive or other filters — just the
-- organization_id filter. Used by GET /api/masters/counts so the UI can fetch
-- every master table's count in a single round-trip.
--
-- Implemented as a FUNCTION (not a PROCEDURE) because Postgres procedures
-- cannot return a row set to a simple CALL; this is callable via
-- `SELECT * FROM fn_get_organization_master_counts($1)` from TypeORM.
-- ===========================================================================
CREATE OR REPLACE FUNCTION fn_get_organization_master_counts(p_organization_id UUID)
RETURNS TABLE(resource TEXT, table_name TEXT, count BIGINT)
LANGUAGE plpgsql STABLE AS $$
BEGIN
    RETURN QUERY
        SELECT 'colors'::TEXT,                     'colors'::TEXT,                     COUNT(*)::BIGINT FROM colors                     WHERE organization_id = p_organization_id
        UNION ALL SELECT 'customer-categories',    'customer_categories',              COUNT(*) FROM customer_categories              WHERE organization_id = p_organization_id
        UNION ALL SELECT 'customer-types',         'customer_types',                   COUNT(*) FROM customer_types                   WHERE organization_id = p_organization_id
        UNION ALL SELECT 'customer-tags',          'customer_tags',                    COUNT(*) FROM customer_tags                    WHERE organization_id = p_organization_id
        UNION ALL SELECT 'lead-statuses',          'lead_statuses',                    COUNT(*) FROM lead_statuses                    WHERE organization_id = p_organization_id
        UNION ALL SELECT 'follow-up-types',        'follow_up_types',                  COUNT(*) FROM follow_up_types                  WHERE organization_id = p_organization_id
        UNION ALL SELECT 'follow-up-results',      'follow_up_results',                COUNT(*) FROM follow_up_results                WHERE organization_id = p_organization_id
        UNION ALL SELECT 'priorities',             'priorities',                       COUNT(*) FROM priorities                       WHERE organization_id = p_organization_id
        UNION ALL SELECT 'lost-reasons',           'lost_reasons',                     COUNT(*) FROM lost_reasons                     WHERE organization_id = p_organization_id
        UNION ALL SELECT 'brands',                 'brands',                           COUNT(*) FROM brands                           WHERE organization_id = p_organization_id
        UNION ALL SELECT 'units',                  'units',                            COUNT(*) FROM units                            WHERE organization_id = p_organization_id
        UNION ALL SELECT 'warranty-types',         'warranty_types',                   COUNT(*) FROM warranty_types                   WHERE organization_id = p_organization_id
        UNION ALL SELECT 'complaint-types',        'complaint_types',                  COUNT(*) FROM complaint_types                  WHERE organization_id = p_organization_id
        UNION ALL SELECT 'service-statuses',       'service_statuses',                 COUNT(*) FROM service_statuses                 WHERE organization_id = p_organization_id
        UNION ALL SELECT 'skills',                 'skills',                           COUNT(*) FROM skills                           WHERE organization_id = p_organization_id
        UNION ALL SELECT 'visit-types',            'visit_types',                      COUNT(*) FROM visit_types                      WHERE organization_id = p_organization_id
        UNION ALL SELECT 'stock-adjustment-reasons','stock_adjustment_reasons',        COUNT(*) FROM stock_adjustment_reasons        WHERE organization_id = p_organization_id
        UNION ALL SELECT 'quotation-statuses',     'quotation_statuses',               COUNT(*) FROM quotation_statuses               WHERE organization_id = p_organization_id
        UNION ALL SELECT 'sales-statuses',         'sales_statuses',                   COUNT(*) FROM sales_statuses                   WHERE organization_id = p_organization_id
        UNION ALL SELECT 'expense-categories',     'expense_categories',               COUNT(*) FROM expense_categories               WHERE organization_id = p_organization_id;
    RETURN QUERY
        SELECT 'locations'::TEXT,                  'locations'::TEXT,                  COUNT(*)::BIGINT FROM locations                  WHERE organization_id = p_organization_id
        UNION ALL SELECT 'lead-sources',           'lead_sources',                     COUNT(*) FROM lead_sources                     WHERE organization_id = p_organization_id
        UNION ALL SELECT 'product-categories',     'product_categories',               COUNT(*) FROM product_categories               WHERE organization_id = p_organization_id
        UNION ALL SELECT 'service-types',          'service_types',                    COUNT(*) FROM service_types                    WHERE organization_id = p_organization_id
        UNION ALL SELECT 'taxes',                  'taxes',                            COUNT(*) FROM taxes                            WHERE organization_id = p_organization_id
        UNION ALL SELECT 'products',               'products',                         COUNT(*) FROM products                         WHERE organization_id = p_organization_id
        UNION ALL SELECT 'spare-parts',            'spare_parts',                      COUNT(*) FROM spare_parts                      WHERE organization_id = p_organization_id
        UNION ALL SELECT 'amc-plans',              'amc_plans',                        COUNT(*) FROM amc_plans                        WHERE organization_id = p_organization_id
        UNION ALL SELECT 'warranties',             'warranties',                       COUNT(*) FROM warranties                       WHERE organization_id = p_organization_id
        UNION ALL SELECT 'suppliers',              'suppliers',                        COUNT(*) FROM suppliers                        WHERE organization_id = p_organization_id
        UNION ALL SELECT 'payment-modes',          'payment_modes',                    COUNT(*) FROM payment_modes                    WHERE organization_id = p_organization_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- customer_products (Assets & Registered Equipment)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_products (
    customer_product_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id              UUID NOT NULL,
    customer_id                  UUID NOT NULL,
    product_type                 VARCHAR(30) NOT NULL DEFAULT 'catalog', -- 'catalog' | 'existing'
    product_id                   UUID,
    product_name                 VARCHAR(255) NOT NULL,
    brand                        VARCHAR(100),
    model_name                   VARCHAR(150),
    sku                          VARCHAR(100),
    quantity                     INT NOT NULL DEFAULT 1,
    price                        NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    invoice_number               VARCHAR(100),
    serial_number                VARCHAR(100),
    purchase_year                VARCHAR(10),
    purchase_date                VARCHAR(30),
    reference_by                 VARCHAR(100),
    warranty_code                VARCHAR(100),
    warranty_timeline            VARCHAR(50),
    warranty_start_date          VARCHAR(30),
    warranty_end_date            VARCHAR(30),
    first_service_date           VARCHAR(30),
    next_service_date            VARCHAR(30),
    last_completed_service_date  VARCHAR(30),
    next_service_date_updated_at BIGINT,
    next_service_date_updated_by VARCHAR(150),
    service_interval_months      INTEGER,
    installation_required        BOOLEAN NOT NULL DEFAULT FALSE,
    installation_date            VARCHAR(30),
    installation_time_slot       VARCHAR(50),
    installation_technician_id   UUID,
    installation_technician_name VARCHAR(150),
    installation_note            TEXT,
    installation_status          VARCHAR(50) DEFAULT 'Pending',
    registration_status          VARCHAR(50) DEFAULT 'Pending',
    sales_order_id               UUID,
    sales_order_item_id          UUID,
    unit_index                   INT NOT NULL DEFAULT 1,
    status                       VARCHAR(50) NOT NULL DEFAULT 'Active',
    notes                        TEXT,
    image_url                    TEXT,
    is_deleted                   BOOLEAN NOT NULL DEFAULT FALSE,
    created_by                   UUID,
    updated_by                   UUID,
    created_date                 BIGINT NOT NULL,
    updated_date                 BIGINT NOT NULL,
    CONSTRAINT fk_customer_products_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customer_products_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE CASCADE,
    CONSTRAINT fk_customer_products_product FOREIGN KEY (product_id)
        REFERENCES products (product_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_products_sales_order FOREIGN KEY (sales_order_id)
        REFERENCES sales_orders (sales_order_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_customer_products_org_id ON customer_products (organization_id);
CREATE INDEX IF NOT EXISTS idx_customer_products_org_customer ON customer_products (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_products_created_date ON customer_products (organization_id, created_date DESC);
CREATE INDEX IF NOT EXISTS idx_customer_products_serial ON customer_products (organization_id, serial_number);
CREATE INDEX IF NOT EXISTS idx_customer_products_status ON customer_products (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_customer_products_invoice ON customer_products (organization_id, invoice_number);

-- ---------------------------------------------------------------------------
-- customer_warranty_services
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_warranty_services (
    customer_warranty_service_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id              UUID NOT NULL,
    customer_id                  UUID NOT NULL,
    customer_product_id          UUID NOT NULL,
    service_number               VARCHAR(50) NOT NULL,
    sequence_number              INT NOT NULL DEFAULT 1,
    service_type                 VARCHAR(100) NOT NULL DEFAULT 'General Service',
    coverage                     VARCHAR(100) NOT NULL DEFAULT 'Under Warranty',
    scheduled_date               VARCHAR(30) NOT NULL,
    technician_id                UUID,
    technician_name              VARCHAR(150),
    status                       VARCHAR(50) NOT NULL DEFAULT 'Upcoming',
    started_date                 VARCHAR(30),
    completed_date               VARCHAR(30),
    completed_by                 VARCHAR(150),
    completion_notes             TEXT,
    cancellation_reason          TEXT,
    is_deleted                   BOOLEAN NOT NULL DEFAULT FALSE,
    created_by                   UUID,
    updated_by                   UUID,
    created_date                 BIGINT NOT NULL,
    updated_date                 BIGINT NOT NULL,
    CONSTRAINT fk_cust_warranty_srv_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_cust_warranty_srv_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE CASCADE,
    CONSTRAINT fk_cust_warranty_srv_product FOREIGN KEY (customer_product_id)
        REFERENCES customer_products (customer_product_id) ON DELETE CASCADE,
    CONSTRAINT fk_cust_warranty_srv_tech FOREIGN KEY (technician_id)
        REFERENCES staff_members (staff_member_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_cust_warranty_srv_org ON customer_warranty_services (organization_id);
CREATE INDEX IF NOT EXISTS idx_cust_warranty_srv_cust ON customer_warranty_services (customer_id);
CREATE INDEX IF NOT EXISTS idx_cust_warranty_srv_prod ON customer_warranty_services (customer_product_id);
CREATE INDEX IF NOT EXISTS idx_cust_warranty_srv_status ON customer_warranty_services (status);
CREATE INDEX IF NOT EXISTS idx_cust_warranty_srv_sched ON customer_warranty_services (scheduled_date);
CREATE INDEX IF NOT EXISTS idx_cust_warranty_srv_tech ON customer_warranty_services (technician_id);
CREATE INDEX IF NOT EXISTS idx_cust_warranty_srv_created ON customer_warranty_services (created_date DESC);

-- ---------------------------------------------------------------------------
-- customer_spare_parts (Consumables, Filters & Spare Part Tracking)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_spare_parts (
    customer_spare_part_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id             UUID NOT NULL,
    customer_id                 UUID,
    customer_name               VARCHAR(255),
    customer_phone              VARCHAR(30),
    customer_address            TEXT,
    customer_type               VARCHAR(30) NOT NULL DEFAULT 'Onboarded',
    source_type                 VARCHAR(50) NOT NULL DEFAULT 'direct_sale',
    service_request_id          UUID,
    spare_part_id               UUID,
    customer_product_id         UUID,
    sales_order_id              UUID,
    sales_order_item_id         UUID,
    invoice_number              VARCHAR(100),
    part_name                   VARCHAR(255) NOT NULL,
    part_code                   VARCHAR(100),
    sku                         VARCHAR(100),
    part_category               VARCHAR(100) DEFAULT 'General',
    quantity                    INT NOT NULL DEFAULT 1,
    unit_price                  NUMERIC(12, 2) DEFAULT NULL,
    total_price                 NUMERIC(12, 2) DEFAULT NULL,
    warranty_months             INT,
    mapping_type                VARCHAR(50) NOT NULL DEFAULT 'DIRECT_SALE',
    parent_product_name         VARCHAR(255),
    sale_date                   VARCHAR(30) NOT NULL,
    replacement_due_date        VARCHAR(30),
    status                      VARCHAR(50) NOT NULL DEFAULT 'Installed',
    technician_id               UUID,
    technician_name             VARCHAR(150),
    notes                       TEXT,
    is_deleted                  BOOLEAN NOT NULL DEFAULT FALSE,
    created_by                  UUID,
    updated_by                  UUID,
    created_date                BIGINT NOT NULL,
    updated_date                BIGINT NOT NULL,

    CONSTRAINT fk_customer_spare_parts_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customer_spare_parts_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_spare_parts_spare FOREIGN KEY (spare_part_id)
        REFERENCES spare_parts (spare_part_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_spare_parts_product FOREIGN KEY (customer_product_id)
        REFERENCES customer_products (customer_product_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_spare_parts_sales_order FOREIGN KEY (sales_order_id)
        REFERENCES sales_orders (sales_order_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_org ON customer_spare_parts (organization_id);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_cust ON customer_spare_parts (customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_status ON customer_spare_parts (status);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_due ON customer_spare_parts (replacement_due_date);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_order ON customer_spare_parts (sales_order_id);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_cp ON customer_spare_parts (customer_product_id);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_mapping ON customer_spare_parts (mapping_type);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_cust_type ON customer_spare_parts (organization_id, customer_type);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_source ON customer_spare_parts (organization_id, source_type);
CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_created ON customer_spare_parts (created_date DESC);

-- Safe Migration for Existing Deployments
ALTER TABLE customer_spare_parts ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE customer_spare_parts ALTER COLUMN unit_price DROP NOT NULL;
ALTER TABLE customer_spare_parts ALTER COLUMN unit_price DROP DEFAULT;
ALTER TABLE customer_spare_parts ALTER COLUMN total_price DROP NOT NULL;
ALTER TABLE customer_spare_parts ALTER COLUMN total_price DROP DEFAULT;
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS customer_name VARCHAR(255);
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS customer_phone VARCHAR(30);
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS customer_address TEXT;
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS customer_type VARCHAR(30) NOT NULL DEFAULT 'Onboarded';
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS source_type VARCHAR(50) NOT NULL DEFAULT 'direct_sale';
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS service_request_id UUID;
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS customer_product_id UUID;
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS sales_order_item_id UUID;
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS warranty_months INT;
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS mapping_type VARCHAR(50) DEFAULT 'DIRECT_SALE';
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS parent_product_name VARCHAR(255);
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS replacement_due_date VARCHAR(30);
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS technician_id UUID;
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS technician_name VARCHAR(150);
ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE customer_spare_parts DROP CONSTRAINT IF EXISTS fk_customer_spare_parts_customer;
ALTER TABLE customer_spare_parts ADD CONSTRAINT fk_customer_spare_parts_customer
    FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------------
-- invoices (Centralized Unified Billing)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoices (
    invoice_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id         UUID NOT NULL,
    invoice_number          VARCHAR(100) NOT NULL,
    customer_id             UUID,
    customer_name           VARCHAR(255) NOT NULL,
    customer_phone          VARCHAR(50),
    customer_email          VARCHAR(255),
    customer_address        TEXT,
    invoice_category        VARCHAR(50) NOT NULL DEFAULT 'Product Sale',
    source_type             VARCHAR(50) NOT NULL DEFAULT 'sales_order',
    source_id               VARCHAR(100),
    invoice_date            BIGINT NOT NULL,
    due_date                BIGINT,
    subtotal                NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    tax_amount              NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    discount_amount         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    exchange_amount         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    grand_total             NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    amount_paid             NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    balance_due             NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    status                  VARCHAR(50) NOT NULL DEFAULT 'Pending',
    payment_terms           VARCHAR(100),
    notes                   TEXT,
    is_deleted              BOOLEAN NOT NULL DEFAULT FALSE,
    created_by              UUID,
    updated_by              UUID,
    created_date            BIGINT NOT NULL,
    updated_date            BIGINT NOT NULL,

    CONSTRAINT fk_invoices_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_invoices_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT uq_invoices_org_invoice_number UNIQUE (organization_id, invoice_number)
);

CREATE INDEX IF NOT EXISTS idx_invoices_org_id ON invoices (organization_id);
CREATE INDEX IF NOT EXISTS idx_invoices_customer_id ON invoices (customer_id);
CREATE INDEX IF NOT EXISTS idx_invoices_category ON invoices (invoice_category);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices (status);
CREATE INDEX IF NOT EXISTS idx_invoices_balance_due ON invoices (balance_due) WHERE balance_due > 0 AND is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_invoices_due_date ON invoices (due_date);
CREATE INDEX IF NOT EXISTS idx_invoices_created_date ON invoices (created_date DESC);

-- ---------------------------------------------------------------------------
-- invoice_payments (Settlement audit trail)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoice_payments (
    payment_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id         UUID NOT NULL,
    invoice_id              UUID NOT NULL,
    customer_id             UUID,
    payment_mode            VARCHAR(50) NOT NULL DEFAULT 'Cash',
    amount                  NUMERIC(12, 2) NOT NULL,
    payment_date            BIGINT NOT NULL,
    reference_no            VARCHAR(100),
    payment_transaction_id  UUID,
    receipt_number          VARCHAR(50),
    payment_source          VARCHAR(40),
    is_reversed             BOOLEAN NOT NULL DEFAULT FALSE,
    notes                   TEXT,
    created_date            BIGINT NOT NULL,
    updated_date            BIGINT NOT NULL,
    created_by              UUID,
    updated_by              UUID,

    CONSTRAINT fk_invoice_payments_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_invoice_payments_invoice FOREIGN KEY (invoice_id)
        REFERENCES invoices (invoice_id) ON DELETE CASCADE,
    CONSTRAINT fk_invoice_payments_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_invoice_payments_org ON invoice_payments (organization_id);
CREATE INDEX IF NOT EXISTS idx_invoice_payments_inv ON invoice_payments (invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoice_payments_customer ON invoice_payments (customer_id);
CREATE INDEX IF NOT EXISTS idx_invoice_payments_date ON invoice_payments (payment_date DESC);

-- ---------------------------------------------------------------------------
-- due_payments (Collections, Aging & Reminder Audit)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS due_payments (
    due_payment_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id          UUID NOT NULL,
    invoice_id               UUID NOT NULL UNIQUE,
    customer_id              UUID,
    customer_name            VARCHAR(255) NOT NULL,
    customer_phone           VARCHAR(50),
    invoice_category         VARCHAR(50) NOT NULL,
    original_amount          NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    paid_amount              NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    outstanding_amount       NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    due_date                 BIGINT,
    status                   VARCHAR(50) NOT NULL DEFAULT 'Pending',
    reminder_count           INT NOT NULL DEFAULT 0,
    last_reminder_date       BIGINT,
    notes                    TEXT,
    is_deleted               BOOLEAN NOT NULL DEFAULT FALSE,
    created_date             BIGINT NOT NULL,
    updated_date             BIGINT NOT NULL,
    created_by               UUID,
    updated_by               UUID,

    CONSTRAINT fk_due_payments_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_due_payments_invoice FOREIGN KEY (invoice_id)
        REFERENCES invoices (invoice_id) ON DELETE CASCADE,
    CONSTRAINT fk_due_payments_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_due_payments_org ON due_payments (organization_id);
CREATE INDEX IF NOT EXISTS idx_due_payments_cust ON due_payments (customer_id);
CREATE INDEX IF NOT EXISTS idx_due_payments_status ON due_payments (status);
CREATE INDEX IF NOT EXISTS idx_due_payments_due_date ON due_payments (due_date);

-- ---------------------------------------------------------------------------
-- payment_transactions (Master Payment Collection & Unique Receipts)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_transactions (
    payment_transaction_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id          UUID NOT NULL,
    receipt_number           VARCHAR(50) NOT NULL,
    customer_id              UUID,
    customer_name            VARCHAR(255) NOT NULL,
    customer_phone           VARCHAR(50),
    payment_date             BIGINT NOT NULL,
    payment_mode             VARCHAR(50) NOT NULL DEFAULT 'Cash',
    transaction_reference    VARCHAR(100),
    total_amount             NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    allocated_amount         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    unallocated_amount       NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    next_promised_date       BIGINT,
    collected_by             UUID,
    collected_by_name        VARCHAR(255),
    cash_handed_over         NUMERIC(12, 2),
    office_verified_cash     NUMERIC(12, 2),
    cash_shortfall           NUMERIC(12, 2),
    shortfall_reason         VARCHAR(255),
    notes                    TEXT,
    status                   VARCHAR(50) NOT NULL DEFAULT 'Completed',
    reversal_reason          TEXT,
    reversal_date            BIGINT,
    reversed_by              UUID,
    is_deleted               BOOLEAN NOT NULL DEFAULT FALSE,
    created_by               UUID,
    updated_by               UUID,
    created_date             BIGINT NOT NULL,
    updated_date             BIGINT NOT NULL,

    CONSTRAINT fk_payment_transactions_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_payment_transactions_cust FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT uq_payment_transactions_receipt UNIQUE (organization_id, receipt_number),
    CONSTRAINT chk_pt_total_positive CHECK (total_amount > 0),
    CONSTRAINT chk_pt_allocated_non_negative CHECK (allocated_amount >= 0),
    CONSTRAINT chk_pt_unallocated_non_negative CHECK (unallocated_amount >= 0),
    CONSTRAINT chk_pt_status_valid CHECK (status IN ('Completed', 'Reversed', 'Cancelled'))
);

CREATE INDEX IF NOT EXISTS idx_payment_transactions_org ON payment_transactions (organization_id);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_cust ON payment_transactions (customer_id);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_date ON payment_transactions (payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_receipt ON payment_transactions (receipt_number);

-- ---------------------------------------------------------------------------
-- payment_allocations (Invoice Distribution Breakdown)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_allocations (
    allocation_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id          UUID NOT NULL,
    payment_transaction_id   UUID NOT NULL,
    invoice_id               UUID NOT NULL,
    allocated_amount         NUMERIC(12, 2) NOT NULL,
    previous_balance_due     NUMERIC(12, 2) NOT NULL,
    new_balance_due          NUMERIC(12, 2) NOT NULL,
    notes                    TEXT,
    created_date             BIGINT NOT NULL,

    CONSTRAINT fk_allocations_payment FOREIGN KEY (payment_transaction_id)
        REFERENCES payment_transactions (payment_transaction_id) ON DELETE CASCADE,
    CONSTRAINT fk_allocations_invoice FOREIGN KEY (invoice_id)
        REFERENCES invoices (invoice_id) ON DELETE RESTRICT,
    CONSTRAINT uq_allocations_tx_invoice UNIQUE (payment_transaction_id, invoice_id),
    CONSTRAINT chk_pa_allocated_positive CHECK (allocated_amount > 0),
    CONSTRAINT chk_pa_prev_balance_non_neg CHECK (previous_balance_due >= 0),
    CONSTRAINT chk_pa_new_balance_non_neg CHECK (new_balance_due >= 0)
);

CREATE INDEX IF NOT EXISTS idx_allocations_payment ON payment_allocations (payment_transaction_id);
CREATE INDEX IF NOT EXISTS idx_allocations_invoice ON payment_allocations (invoice_id);
CREATE INDEX IF NOT EXISTS idx_allocations_org ON payment_allocations (organization_id);

ALTER TABLE invoices
    ALTER COLUMN customer_id DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS exchange_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00;

ALTER TABLE due_payments
    ALTER COLUMN customer_id DROP NOT NULL;

ALTER TABLE payment_transactions
    ALTER COLUMN customer_id DROP NOT NULL;

ALTER TABLE invoice_payments
    ALTER COLUMN customer_id DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS payment_transaction_id UUID,
    ADD COLUMN IF NOT EXISTS receipt_number VARCHAR(50),
    ADD COLUMN IF NOT EXISTS payment_source VARCHAR(40),
    ADD COLUMN IF NOT EXISTS is_reversed BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_invoice_payments_tx ON invoice_payments (payment_transaction_id);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_invoice_payments_tx') THEN
        ALTER TABLE invoice_payments
            ADD CONSTRAINT fk_invoice_payments_tx FOREIGN KEY (payment_transaction_id)
            REFERENCES payment_transactions (payment_transaction_id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pt_total_positive') THEN
        ALTER TABLE payment_transactions ADD CONSTRAINT chk_pt_total_positive CHECK (total_amount > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pt_allocated_non_negative') THEN
        ALTER TABLE payment_transactions ADD CONSTRAINT chk_pt_allocated_non_negative CHECK (allocated_amount >= 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pt_unallocated_non_negative') THEN
        ALTER TABLE payment_transactions ADD CONSTRAINT chk_pt_unallocated_non_negative CHECK (unallocated_amount >= 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pt_status_valid') THEN
        ALTER TABLE payment_transactions ADD CONSTRAINT chk_pt_status_valid CHECK (status IN ('Completed', 'Reversed', 'Cancelled'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_allocations_tx_invoice') THEN
        ALTER TABLE payment_allocations ADD CONSTRAINT uq_allocations_tx_invoice UNIQUE (payment_transaction_id, invoice_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pa_allocated_positive') THEN
        ALTER TABLE payment_allocations ADD CONSTRAINT chk_pa_allocated_positive CHECK (allocated_amount > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pa_prev_balance_non_neg') THEN
        ALTER TABLE payment_allocations ADD CONSTRAINT chk_pa_prev_balance_non_neg CHECK (previous_balance_due >= 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pa_new_balance_non_neg') THEN
        ALTER TABLE payment_allocations ADD CONSTRAINT chk_pa_new_balance_non_neg CHECK (new_balance_due >= 0);
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- expenses (Operational Claims & Vouchers)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS expenses (
    expense_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID          NOT NULL,
    expense_number       VARCHAR(50)   NOT NULL,
    code                 VARCHAR(50)   NOT NULL,
    expense_date         VARCHAR(20)   NOT NULL,
    expense_category     VARCHAR(100)  NOT NULL,
    expense_for          VARCHAR(50)   NOT NULL DEFAULT 'Office',
    technician_id        UUID,
    technician_name      VARCHAR(100),
    paid_to              VARCHAR(150),
    payment_mode         VARCHAR(50)   NOT NULL DEFAULT 'Cash',
    amount               NUMERIC(12,2) NOT NULL DEFAULT 0,
    paid_by              VARCHAR(100)  NOT NULL,
    description          TEXT,
    receipt_attached     VARCHAR(255),
    receipt_url          VARCHAR(500),
    notes                TEXT,
    created_by           UUID,
    created_date         BIGINT        NOT NULL,
    updated_date         BIGINT        NOT NULL,
    CHECK (amount >= 0),
    CHECK (expense_for IN ('Office', 'Technician', 'Operations')),
    CONSTRAINT fk_expenses_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_expenses_org_id     UNIQUE (organization_id, expense_id),
    CONSTRAINT uq_expenses_org_number UNIQUE (organization_id, expense_number),
    CONSTRAINT uq_expenses_org_code   UNIQUE (organization_id, code),
    CONSTRAINT fk_expenses_technician FOREIGN KEY (technician_id)
        REFERENCES staff_members (staff_member_id) ON DELETE SET NULL,
    CONSTRAINT fk_expenses_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_expenses_organization_id ON expenses (organization_id);
CREATE INDEX IF NOT EXISTS idx_expenses_technician_id ON expenses (technician_id);
CREATE INDEX IF NOT EXISTS idx_expenses_created_date ON expenses (organization_id, created_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_expense_date ON expenses (organization_id, expense_date DESC);

-- ===========================================================================
-- exchange_transactions
-- ===========================================================================
CREATE TABLE IF NOT EXISTS exchange_transactions (
    exchange_transaction_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id             UUID NOT NULL,
    customer_id                 UUID,
    invoice_id                  UUID,
    invoice_number              VARCHAR(100),
    new_product_id              UUID,
    exchange_product_name       VARCHAR(255) NOT NULL,
    offer_price                 NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    exchange_image_url          TEXT,
    status                      VARCHAR(50) NOT NULL DEFAULT 'Received',
    brand                       VARCHAR(100),
    model_number                VARCHAR(100),
    serial_number               VARCHAR(100),
    product_condition           VARCHAR(100),
    notes                       TEXT,
    is_deleted                  BOOLEAN NOT NULL DEFAULT FALSE,
    created_by                  UUID,
    updated_by                  UUID,
    created_date                BIGINT NOT NULL,
    updated_date                BIGINT NOT NULL,

    CONSTRAINT fk_exchange_transactions_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_exchange_transactions_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT fk_exchange_transactions_invoice FOREIGN KEY (invoice_id)
        REFERENCES invoices (invoice_id) ON DELETE SET NULL,
    CONSTRAINT fk_exchange_transactions_product FOREIGN KEY (new_product_id)
        REFERENCES products (product_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_exchange_transactions_org ON exchange_transactions (organization_id);
CREATE INDEX IF NOT EXISTS idx_exchange_transactions_customer ON exchange_transactions (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_exchange_transactions_invoice ON exchange_transactions (organization_id, invoice_id);
CREATE INDEX IF NOT EXISTS idx_exchange_transactions_status ON exchange_transactions (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_exchange_transactions_date ON exchange_transactions (organization_id, created_date DESC);

ALTER TABLE exchange_transactions ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE exchange_transactions DROP CONSTRAINT IF EXISTS fk_exchange_transactions_customer;
ALTER TABLE exchange_transactions ADD CONSTRAINT fk_exchange_transactions_customer
    FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS exchange_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00;

-- Customer Products warranty columns migration
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS warranty_code VARCHAR(100);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS warranty_timeline VARCHAR(50);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS warranty_start_date VARCHAR(30);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS warranty_end_date VARCHAR(30);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS first_service_date VARCHAR(30);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS next_service_date VARCHAR(30);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS last_completed_service_date VARCHAR(30);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS next_service_date_updated_at BIGINT;
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS next_service_date_updated_by VARCHAR(150);



-- ===========================================================================
-- customer_amc_contracts & amc_service_visits (Annual Maintenance Contracts)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS customer_amc_contracts (
    amc_contract_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL,
    contract_number     VARCHAR(50) NOT NULL,
    customer_id         UUID NOT NULL,
    customer_product_id UUID NOT NULL,
    amc_plan_id         UUID NOT NULL,
    invoice_id          UUID,
    start_date          VARCHAR(30) NOT NULL,
    end_date            VARCHAR(30) NOT NULL,
    base_price          NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    tax_amount          NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    discount_amount     NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    grand_total         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    amount_paid         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    balance_due         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    total_visits        INT NOT NULL DEFAULT 4,
    completed_visits    INT NOT NULL DEFAULT 0,
    status              VARCHAR(30) NOT NULL DEFAULT 'Active',
    payment_method      VARCHAR(255),
    due_date            VARCHAR(30),
    next_service_date   VARCHAR(30),
    notes               TEXT,
    is_deleted          BOOLEAN NOT NULL DEFAULT FALSE,
    created_by          UUID,
    updated_by          UUID,
    created_date        BIGINT NOT NULL,
    updated_date        BIGINT NOT NULL,

    CONSTRAINT fk_cust_amc_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_cust_amc_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE CASCADE,
    CONSTRAINT fk_cust_amc_product FOREIGN KEY (customer_product_id)
        REFERENCES customer_products (customer_product_id) ON DELETE CASCADE,
    CONSTRAINT fk_cust_amc_plan FOREIGN KEY (amc_plan_id)
        REFERENCES amc_plans (amc_plan_id) ON DELETE RESTRICT,
    CONSTRAINT fk_cust_amc_invoice FOREIGN KEY (invoice_id)
        REFERENCES invoices (invoice_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_amc_contract_org ON customer_amc_contracts (organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_amc_contract_org_no ON customer_amc_contracts (organization_id, contract_number);
CREATE INDEX IF NOT EXISTS idx_amc_contract_customer ON customer_amc_contracts (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_amc_contract_product ON customer_amc_contracts (organization_id, customer_product_id);
CREATE INDEX IF NOT EXISTS idx_amc_contract_status ON customer_amc_contracts (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_amc_contract_dates ON customer_amc_contracts (organization_id, start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_amc_contract_created ON customer_amc_contracts (created_date DESC);

CREATE TABLE IF NOT EXISTS amc_service_visits (
    amc_service_visit_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID NOT NULL,
    amc_contract_id      UUID NOT NULL,
    customer_id          UUID NOT NULL,
    customer_product_id  UUID,
    visit_number         VARCHAR(30) NOT NULL,
    sequence_number      INT NOT NULL,
    service_type         VARCHAR(50) NOT NULL DEFAULT 'AMC Routine Service',
    coverage             VARCHAR(50) NOT NULL DEFAULT 'Under AMC',
    scheduled_date       VARCHAR(30) NOT NULL,
    technician_id        UUID,
    technician_name      VARCHAR(150),
    status               VARCHAR(30) NOT NULL DEFAULT 'Upcoming',
    started_date         VARCHAR(30),
    completed_date       VARCHAR(30),
    completed_by         VARCHAR(150),
    completion_notes     TEXT,
    cancellation_reason  TEXT,
    is_deleted           BOOLEAN NOT NULL DEFAULT FALSE,
    created_by           UUID,
    updated_by           UUID,
    created_date         BIGINT NOT NULL,
    updated_date         BIGINT NOT NULL,

    CONSTRAINT fk_amc_visit_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_amc_visit_contract FOREIGN KEY (amc_contract_id)
        REFERENCES customer_amc_contracts (amc_contract_id) ON DELETE CASCADE,
    CONSTRAINT fk_amc_visit_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE CASCADE,
    CONSTRAINT fk_amc_visit_product FOREIGN KEY (customer_product_id)
        REFERENCES customer_products (customer_product_id) ON DELETE CASCADE,
    CONSTRAINT fk_amc_visit_tech FOREIGN KEY (technician_id)
        REFERENCES staff_members (staff_member_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_amc_visits_org ON amc_service_visits (organization_id);
CREATE INDEX IF NOT EXISTS idx_amc_visits_contract ON amc_service_visits (organization_id, amc_contract_id);
CREATE INDEX IF NOT EXISTS idx_amc_visits_customer ON amc_service_visits (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_amc_visits_prod ON amc_service_visits (organization_id, customer_product_id);
CREATE INDEX IF NOT EXISTS idx_amc_visits_scheduled ON amc_service_visits (organization_id, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_amc_visits_status ON amc_service_visits (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_amc_visits_tech ON amc_service_visits (technician_id);
CREATE INDEX IF NOT EXISTS idx_amc_visits_created ON amc_service_visits (created_date DESC);

ALTER TABLE customer_warranty_services ADD COLUMN IF NOT EXISTS service_request_id UUID;
ALTER TABLE customer_warranty_services ADD COLUMN IF NOT EXISTS invoice_id UUID;
ALTER TABLE customer_warranty_services ADD COLUMN IF NOT EXISTS invoice_number VARCHAR(100);

ALTER TABLE amc_service_visits ADD COLUMN IF NOT EXISTS service_request_id UUID;
ALTER TABLE amc_service_visits ADD COLUMN IF NOT EXISTS invoice_id UUID;
ALTER TABLE amc_service_visits ADD COLUMN IF NOT EXISTS invoice_number VARCHAR(100);

ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS installed_image_url TEXT;

DO $$ BEGIN
  IF to_regclass('public.support_tickets') IS NOT NULL THEN
    ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS image_url TEXT;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- customer_service_requests (Support tickets, breakdown repairs & scheduled maintenance)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_service_requests (
    service_request_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID NOT NULL,
    request_number       VARCHAR(50) NOT NULL, -- e.g. 'SR-10201'
    customer_id          UUID NOT NULL,
    customer_product_id  UUID,
    service_category     VARCHAR(100) NOT NULL, -- Configured service type from masters / service-types
    service_type         VARCHAR(50) NOT NULL,  -- 'Warranty' | 'Out-of-Warranty' | 'AMC' | 'Paid Service'
    service_location     TEXT NOT NULL,
    scheduled_date       VARCHAR(30) NOT NULL,  -- YYYY-MM-DD
    time_slot            VARCHAR(50) NOT NULL,  -- e.g. 'Afternoon (13:00 - 16:00)'
    priority             VARCHAR(30) NOT NULL DEFAULT 'Medium', -- 'Low' | 'Medium' | 'High' | 'Critical'
    technician_id        UUID,
    technician_name      VARCHAR(150),
    status               VARCHAR(50) NOT NULL DEFAULT 'Assigned', -- 'Scheduled' | 'Assigned' | 'In Progress' | 'Completed' | 'Cancelled'
    complaint_remarks    TEXT,
    internal_notes       TEXT,
    started_date         VARCHAR(30),
    completed_date       VARCHAR(30),
    completed_by         VARCHAR(150),
    completion_notes     TEXT,
    cancellation_reason  TEXT,
    customer_type        VARCHAR(20) NOT NULL DEFAULT 'Existing',
    invoice_id           UUID,
    manual_bill_number   VARCHAR(50),
    bill_date            VARCHAR(30),
    bill_scan_url        TEXT,
    total_charges        NUMERIC(12, 2),
    customer_paid_amount NUMERIC(12, 2),
    customer_balance_due NUMERIC(12, 2),
    payment_mode         VARCHAR(50),
    payment_reference    VARCHAR(150),
    cash_handed_over     NUMERIC(12, 2),
    office_verified_cash NUMERIC(12, 2),
    cash_shortfall       NUMERIC(12, 2),
    shortfall_reason     VARCHAR(100),
    shortfall_settlement_notes TEXT,
    closed_by            VARCHAR(150),
    closure_timestamp    BIGINT,
    agent_feedback_type  VARCHAR(30),
    agent_feedback_note  TEXT,
    agent_requested_date VARCHAR(30),
    agent_feedback_at    BIGINT,
    agent_feedback_by    UUID,
    is_deleted           BOOLEAN NOT NULL DEFAULT FALSE,
    created_by           UUID,
    updated_by           UUID,
    created_date         BIGINT NOT NULL,
    updated_date         BIGINT NOT NULL,

    CONSTRAINT fk_csr_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_csr_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE CASCADE,
    CONSTRAINT fk_csr_customer_product FOREIGN KEY (customer_product_id)
        REFERENCES customer_products (customer_product_id) ON DELETE SET NULL,
    CONSTRAINT fk_csr_technician FOREIGN KEY (technician_id)
        REFERENCES staff_members (staff_member_id) ON DELETE SET NULL
);

-- Safe Migration for Existing Deployments
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS priority VARCHAR(30) NOT NULL DEFAULT 'Medium';
ALTER TABLE customer_service_requests ALTER COLUMN customer_product_id DROP NOT NULL;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS customer_type VARCHAR(20) NOT NULL DEFAULT 'Existing';
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS invoice_id UUID;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS manual_bill_number VARCHAR(50);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS bill_date VARCHAR(30);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS bill_scan_url TEXT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS total_charges NUMERIC(12, 2);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS customer_paid_amount NUMERIC(12, 2);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS customer_balance_due NUMERIC(12, 2);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(50);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS payment_reference VARCHAR(150);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS cash_handed_over NUMERIC(12, 2);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS office_verified_cash NUMERIC(12, 2);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS cash_shortfall NUMERIC(12, 2);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS shortfall_reason VARCHAR(100);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS shortfall_settlement_notes TEXT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS closed_by VARCHAR(150);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS closure_timestamp BIGINT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS payment_status VARCHAR(30) NOT NULL DEFAULT 'not_applicable';
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS collected_at BIGINT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS settled_at BIGINT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS received_by VARCHAR(150);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS received_by_id UUID;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS cancelled_by VARCHAR(150);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS cancelled_by_id UUID;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS started_at BIGINT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) NOT NULL DEFAULT 'approved';
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS direct_office_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS approved_at BIGINT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS approved_by VARCHAR(150);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS approved_by_id UUID;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS next_service_date VARCHAR(30);
ALTER TABLE customer_amc_contracts ADD COLUMN IF NOT EXISTS next_service_date VARCHAR(30);
ALTER TABLE customer_amc_contracts ALTER COLUMN payment_method TYPE VARCHAR(255);

CREATE INDEX IF NOT EXISTS idx_cust_prod_next_service_date
  ON customer_products (organization_id, next_service_date)
  WHERE is_deleted = FALSE;

CREATE TABLE IF NOT EXISTS next_service_date_history (
    history_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL,
    customer_id         UUID NOT NULL,
    customer_product_id UUID NOT NULL,
    service_request_id  UUID,
    amc_contract_id     UUID,
    service_category    VARCHAR(30) NOT NULL,
    previous_date       VARCHAR(30),
    new_date            VARCHAR(30) NOT NULL,
    change_source       VARCHAR(40) NOT NULL,
    reason              TEXT,
    changed_by          VARCHAR(150),
    changed_by_id       UUID,
    changed_at          BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_nsd_history_org_product ON next_service_date_history (organization_id, customer_product_id);
CREATE INDEX IF NOT EXISTS idx_nsd_history_org_customer ON next_service_date_history (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_nsd_history_new_date ON next_service_date_history (organization_id, new_date);
CREATE INDEX IF NOT EXISTS idx_nsd_history_category ON next_service_date_history (organization_id, service_category);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS agent_feedback_type VARCHAR(30);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS agent_feedback_note TEXT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS agent_requested_date VARCHAR(30);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS agent_feedback_at BIGINT;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS agent_feedback_by UUID;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS product_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS barcode_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS barcode_verification_method VARCHAR(30);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS verified_serial_code VARCHAR(120);
ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS barcode_verified_at BIGINT;

CREATE TABLE IF NOT EXISTS service_request_audit_logs (
    audit_log_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id    UUID         NOT NULL,
    service_request_id UUID         NOT NULL,
    action             VARCHAR(60)  NOT NULL,
    from_status        VARCHAR(60),
    to_status          VARCHAR(60),
    notes              TEXT,
    actor_user_id      UUID,
    actor_name         VARCHAR(150),
    created_date       BIGINT       NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sr_audit_org_req ON service_request_audit_logs (organization_id, service_request_id);
CREATE INDEX IF NOT EXISTS idx_sr_audit_created ON service_request_audit_logs (organization_id, created_date DESC);

-- Performance & Multi-Tenant Query Indexes
CREATE INDEX IF NOT EXISTS idx_csr_org ON customer_service_requests (organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_csr_org_reqno ON customer_service_requests (organization_id, request_number);
CREATE INDEX IF NOT EXISTS idx_csr_customer ON customer_service_requests (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_csr_product ON customer_service_requests (organization_id, customer_product_id);
CREATE INDEX IF NOT EXISTS idx_csr_status ON customer_service_requests (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_csr_priority ON customer_service_requests (organization_id, priority);
CREATE INDEX IF NOT EXISTS idx_csr_scheduled ON customer_service_requests (organization_id, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_csr_technician ON customer_service_requests (technician_id);
CREATE INDEX IF NOT EXISTS idx_csr_created ON customer_service_requests (created_date DESC);


-- ---------------------------------------------------------------------------
-- complaints (Customer Support, Field Service Scheduling & Ticketing)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS complaints (
    complaint_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID NOT NULL,
    complaint_number     VARCHAR(50) NOT NULL, -- e.g. 'CMP-10001'
    customer_type        VARCHAR(20) NOT NULL DEFAULT 'Existing', -- 'Existing' | 'Guest'
    customer_id          UUID,                 -- NULL for Guest customers
    customer_name        VARCHAR(150) NOT NULL,
    customer_phone       VARCHAR(50) NOT NULL,
    customer_email       VARCHAR(150),
    customer_address     TEXT,
    subject              TEXT NOT NULL,
    priority             VARCHAR(30) NOT NULL DEFAULT 'Medium', -- 'Low' | 'Medium' | 'High' | 'Critical'
    status               VARCHAR(50) NOT NULL DEFAULT 'Open',   -- 'Open' | 'Assigned' | 'In Progress' | 'Resolved' | 'Cancelled'
    assigned_agent_id    UUID,                 -- references staff_members(staff_member_id)
    assigned_agent_name  VARCHAR(150),
    scheduled_date       VARCHAR(30),
    time_slot            VARCHAR(50),
    remarks              TEXT NOT NULL,
    service_request_id   UUID,                 -- references customer_service_requests(service_request_id)
    history              JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_deleted           BOOLEAN NOT NULL DEFAULT FALSE,
    created_by           UUID,
    updated_by           UUID,
    created_date         BIGINT NOT NULL,
    updated_date         BIGINT NOT NULL,

    CONSTRAINT fk_complaints_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_complaints_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT fk_complaints_technician FOREIGN KEY (assigned_agent_id)
        REFERENCES staff_members (staff_member_id) ON DELETE SET NULL,
    CONSTRAINT fk_complaints_sr FOREIGN KEY (service_request_id)
        REFERENCES customer_service_requests (service_request_id) ON DELETE SET NULL
);

-- Safe Migration for Existing Deployments
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS customer_type VARCHAR(20) NOT NULL DEFAULT 'Existing';
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS scheduled_date VARCHAR(30);
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS time_slot VARCHAR(50);
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS service_request_id UUID;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS history JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Performance & Multi-Tenant Query Indexes
CREATE INDEX IF NOT EXISTS idx_complaints_org ON complaints (organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_complaints_org_num ON complaints (organization_id, complaint_number);
CREATE INDEX IF NOT EXISTS idx_complaints_customer ON complaints (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_complaints_priority ON complaints (organization_id, priority);
CREATE INDEX IF NOT EXISTS idx_complaints_cust_type ON complaints (organization_id, customer_type);
CREATE INDEX IF NOT EXISTS idx_complaints_sr ON complaints (service_request_id);
CREATE INDEX IF NOT EXISTS idx_complaints_created ON complaints (created_date DESC);

-- ===========================================================================
-- Staff Spare Parts & Handheld Trunk Inventory Schema
-- Module: Staff / Field Engineers & Inventory (Service 360 ERP)
-- Tables: staff_spare_parts, staff_spare_transfers
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. staff_spare_parts (Real-time stock held in staff member's handheld trunk)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS staff_spare_parts (
    staff_spare_part_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL,
    staff_member_id     UUID NOT NULL,
    spare_part_id       UUID NOT NULL,
    quantity            INTEGER NOT NULL DEFAULT 0,
    created_date        BIGINT NOT NULL,
    updated_date        BIGINT NOT NULL,
    created_by          UUID,
    updated_by          UUID,
    CHECK (quantity >= 0),
    CONSTRAINT fk_ssp_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE CASCADE,
    CONSTRAINT fk_ssp_staff FOREIGN KEY (organization_id, staff_member_id)
        REFERENCES staff_members (organization_id, staff_member_id) ON DELETE CASCADE,
    CONSTRAINT fk_ssp_spare FOREIGN KEY (organization_id, spare_part_id)
        REFERENCES spare_parts (organization_id, spare_part_id) ON DELETE RESTRICT,
    CONSTRAINT uq_ssp_org_staff_spare UNIQUE (organization_id, staff_member_id, spare_part_id)
);

CREATE INDEX IF NOT EXISTS idx_ssp_org_staff ON staff_spare_parts (organization_id, staff_member_id);
CREATE INDEX IF NOT EXISTS idx_ssp_org_spare ON staff_spare_parts (organization_id, spare_part_id);

-- ---------------------------------------------------------------------------
-- 2. staff_spare_transfers (Movement ledger: Store <-> Trunk transfers & jobs)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS staff_spare_transfers (
    transfer_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL,
    staff_member_id     UUID NOT NULL,
    spare_part_id       UUID NOT NULL,
    transfer_type       VARCHAR(30) NOT NULL, -- 'ISSUE', 'RETURN', 'CONSUME'
    quantity            INTEGER NOT NULL,
    source_balance      INTEGER NOT NULL,     -- store balance before transfer
    target_balance      INTEGER NOT NULL,     -- trunk balance after transfer
    reference_id        UUID,                 -- optional job / service id
    notes               TEXT,
    transfer_date       BIGINT NOT NULL,
    created_by          UUID,
    CHECK (quantity > 0),
    CHECK (transfer_type IN ('ISSUE', 'RETURN', 'CONSUME')),
    CONSTRAINT fk_sst_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE CASCADE,
    CONSTRAINT fk_sst_staff FOREIGN KEY (organization_id, staff_member_id)
        REFERENCES staff_members (organization_id, staff_member_id) ON DELETE CASCADE,
    CONSTRAINT fk_sst_spare FOREIGN KEY (organization_id, spare_part_id)
        REFERENCES spare_parts (organization_id, spare_part_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_sst_staff_date ON staff_spare_transfers (organization_id, staff_member_id, transfer_date DESC);
CREATE INDEX IF NOT EXISTS idx_sst_spare_date ON staff_spare_transfers (organization_id, spare_part_id, transfer_date DESC);

-- ===========================================================================
-- Credit Notes & Line Items Schema
-- Module: Credit Notes, Advance Credits & Invoice Conversion (Service 360 ERP)
-- Tables: credit_notes, credit_note_items
-- Sequence Code Prefix: CN- (e.g. CN-00001)
-- ===========================================================================

CREATE TABLE IF NOT EXISTS credit_notes (
    credit_note_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id           UUID          NOT NULL,
    code                      VARCHAR(50)   NOT NULL,
    customer_id               UUID,
    customer_name             VARCHAR(255)  NOT NULL,
    customer_phone            VARCHAR(20),
    customer_email            VARCHAR(255),
    customer_city             VARCHAR(100),
    customer_gstin            VARCHAR(15),
    customer_address          TEXT,
    issue_date                BIGINT        NOT NULL,
    reason                    VARCHAR(100)  NOT NULL DEFAULT 'Advance received',
    status                    VARCHAR(20)   NOT NULL DEFAULT 'Issued',
    gst_option                VARCHAR(10)   NOT NULL DEFAULT 'Included',
    subtotal_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    bill_discount_type        VARCHAR(10)   NOT NULL DEFAULT 'amount',
    bill_discount_value       NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    taxable_amount            NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount                NUMERIC(12,2) NOT NULL DEFAULT 0,
    grand_total               NUMERIC(12,2) NOT NULL DEFAULT 0,
    credit_amount             NUMERIC(12,2) NOT NULL DEFAULT 0,
    adjusted_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    remaining_credit          NUMERIC(12,2) NOT NULL DEFAULT 0,
    balance_payable           NUMERIC(12,2) NOT NULL DEFAULT 0,
    payment_mode_id           UUID,
    payment_mode              VARCHAR(50),
    reference_no              VARCHAR(100),
    payment_transaction_id    UUID,
    converted_sales_order_id  UUID,
    converted_invoice_id      UUID,
    converted_invoice_number  VARCHAR(100),
    converted_date            BIGINT,
    notes                     TEXT,
    is_deleted                BOOLEAN       NOT NULL DEFAULT FALSE,
    created_date              BIGINT        NOT NULL,
    updated_date              BIGINT        NOT NULL,
    created_by                UUID,
    updated_by                UUID,

    CHECK (subtotal_amount >= 0),
    CHECK (bill_discount_value >= 0),
    CHECK (discount_amount >= 0),
    CHECK (taxable_amount >= 0),
    CHECK (tax_amount >= 0),
    CHECK (grand_total >= 0),
    CHECK (credit_amount >= 0),
    CHECK (adjusted_amount >= 0),
    CHECK (remaining_credit >= 0),
    CHECK (balance_payable >= 0),
    CHECK (adjusted_amount <= credit_amount),
    CHECK (remaining_credit <= credit_amount),
    CHECK (gst_option IN ('Included', 'Excluded')),
    CHECK (bill_discount_type IN ('amount', 'percent')),
    CHECK (status IN ('Draft', 'Issued', 'Adjusted', 'Partially Refunded', 'Refunded', 'Refund Issued', 'Partially Settled', 'Invoiced', 'Cancelled')),

    CONSTRAINT fk_credit_notes_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_credit_notes_org_id   UNIQUE (organization_id, credit_note_id),
    CONSTRAINT uq_credit_notes_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_credit_notes_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_notes_payment_mode FOREIGN KEY (payment_mode_id)
        REFERENCES payment_modes (payment_mode_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_notes_payment_tx FOREIGN KEY (payment_transaction_id)
        REFERENCES payment_transactions (payment_transaction_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_notes_sales_order FOREIGN KEY (converted_sales_order_id)
        REFERENCES sales_orders (sales_order_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_notes_invoice FOREIGN KEY (converted_invoice_id)
        REFERENCES invoices (invoice_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_notes_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_notes_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_credit_notes_org_id ON credit_notes (organization_id);
CREATE INDEX IF NOT EXISTS idx_credit_notes_customer ON credit_notes (organization_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_credit_notes_org_status ON credit_notes (organization_id, status) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_credit_notes_org_issue_date ON credit_notes (organization_id, issue_date DESC) WHERE is_deleted = FALSE;

DROP TRIGGER IF EXISTS trg_credit_notes_ts ON credit_notes;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_set_master_timestamps') THEN
        CREATE TRIGGER trg_credit_notes_ts BEFORE INSERT OR UPDATE ON credit_notes
            FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS credit_note_items (
    credit_note_item_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID          NOT NULL,
    credit_note_id       UUID          NOT NULL,
    line_no              INTEGER       NOT NULL,
    item_type            VARCHAR(20)   NOT NULL DEFAULT 'product',
    product_id           UUID,
    spare_part_id        UUID,
    service_type_id      UUID,
    item_name            VARCHAR(255)  NOT NULL,
    sku                  VARCHAR(100),
    hsn                  VARCHAR(15),
    tax_id               UUID,
    quantity             INTEGER       NOT NULL DEFAULT 1,
    unit_mrp             NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount_type        VARCHAR(10)   NOT NULL DEFAULT 'amount',
    discount_value       NUMERIC(12,2) NOT NULL DEFAULT 0,
    offer_price          NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount_amount      NUMERIC(12,2) NOT NULL DEFAULT 0,
    gst_rate             NUMERIC(5,2)  NOT NULL DEFAULT 0,
    taxable_amount       NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    line_total           NUMERIC(12,2) NOT NULL DEFAULT 0,
    created_date         BIGINT        NOT NULL,
    updated_date         BIGINT        NOT NULL,

    CHECK (line_no >= 1),
    CHECK (quantity >= 1),
    CHECK (unit_mrp >= 0),
    CHECK (discount_value >= 0),
    CHECK (offer_price >= 0),
    CHECK (discount_amount >= 0),
    CHECK (gst_rate >= 0),
    CHECK (taxable_amount >= 0),
    CHECK (tax_amount >= 0),
    CHECK (line_total >= 0),
    CHECK (item_type IN ('product', 'spare_part', 'service')),
    CHECK (discount_type IN ('amount', 'percent')),

    CONSTRAINT fk_credit_note_items_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_credit_note_items_credit_note FOREIGN KEY (credit_note_id)
        REFERENCES credit_notes (credit_note_id) ON DELETE CASCADE,
    CONSTRAINT uq_credit_note_items_line UNIQUE (credit_note_id, line_no),
    CONSTRAINT fk_credit_note_items_product FOREIGN KEY (product_id)
        REFERENCES products (product_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_note_items_spare_part FOREIGN KEY (spare_part_id)
        REFERENCES spare_parts (spare_part_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_note_items_service_type FOREIGN KEY (service_type_id)
        REFERENCES service_types (service_type_id) ON DELETE SET NULL,
    CONSTRAINT fk_credit_note_items_tax FOREIGN KEY (tax_id)
        REFERENCES taxes (tax_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_credit_note_items_org_id ON credit_note_items (organization_id);
CREATE INDEX IF NOT EXISTS idx_credit_note_items_credit_note ON credit_note_items (credit_note_id, line_no);

DROP TRIGGER IF EXISTS trg_credit_note_items_ts ON credit_note_items;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_set_master_timestamps') THEN
        CREATE TRIGGER trg_credit_note_items_ts BEFORE INSERT OR UPDATE ON credit_note_items
            FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();
    END IF;
END $$;

ALTER TABLE credit_notes
    ADD COLUMN IF NOT EXISTS customer_city VARCHAR(100),
    ADD COLUMN IF NOT EXISTS customer_gstin VARCHAR(15),
    ADD COLUMN IF NOT EXISTS customer_address TEXT,
    ADD COLUMN IF NOT EXISTS payment_transaction_id UUID,
    ADD COLUMN IF NOT EXISTS converted_sales_order_id UUID,
    ADD COLUMN IF NOT EXISTS converted_invoice_id UUID,
    ADD COLUMN IF NOT EXISTS converted_invoice_number VARCHAR(100),
    ADD COLUMN IF NOT EXISTS converted_date BIGINT,
    ADD COLUMN IF NOT EXISTS note_type VARCHAR(20) NOT NULL DEFAULT 'product',
    ADD COLUMN IF NOT EXISTS description TEXT,
    ADD COLUMN IF NOT EXISTS customer_product_id UUID,
    ADD COLUMN IF NOT EXISTS source_sales_order_id UUID,
    ADD COLUMN IF NOT EXISTS refunded_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS retained_advance_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS refund_status VARCHAR(30) NOT NULL DEFAULT 'None';

ALTER TABLE credit_notes ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE credit_notes ALTER COLUMN status TYPE VARCHAR(30);

DO $$
DECLARE
    c RECORD;
    has_current_status BOOLEAN;
    has_remaining_inv  BOOLEAN;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'credit_notes'::regclass
          AND conname = 'chk_cn_status'
          AND pg_get_constraintdef(oid) ILIKE '%Refund Issued%'
    ) INTO has_current_status;

    SELECT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'credit_notes'::regclass
          AND conname = 'chk_cn_remaining_invariant'
    ) INTO has_remaining_inv;

    IF NOT (has_current_status AND has_remaining_inv) THEN
        FOR c IN
            SELECT conname
            FROM pg_constraint
            WHERE conrelid = 'credit_notes'::regclass
              AND contype = 'c'
              AND (
                pg_get_constraintdef(oid) ILIKE '%status%'
                OR pg_get_constraintdef(oid) ILIKE '%adjusted_amount <= credit_amount%'
                OR pg_get_constraintdef(oid) ILIKE '%note_type%'
                OR pg_get_constraintdef(oid) ILIKE '%refund_status%'
                OR pg_get_constraintdef(oid) ILIKE '%retained_advance_amount%'
                OR pg_get_constraintdef(oid) ILIKE '%remaining_credit%'
              )
        LOOP
            EXECUTE format('ALTER TABLE credit_notes DROP CONSTRAINT IF EXISTS %I', c.conname);
        END LOOP;

        ALTER TABLE credit_notes
            ADD CONSTRAINT chk_cn_note_type CHECK (note_type IN ('product', 'direct')),
            ADD CONSTRAINT chk_cn_status CHECK (status IN ('Draft', 'Issued', 'Adjusted', 'Partially Refunded', 'Refunded', 'Refund Issued', 'Partially Settled', 'Invoiced', 'Cancelled')),
            ADD CONSTRAINT chk_cn_refund_status CHECK (refund_status IN ('None', 'Partially Refunded', 'Refunded', 'Settled to Advance')),
            ADD CONSTRAINT chk_cn_refunded_non_negative CHECK (refunded_amount >= 0 AND retained_advance_amount >= 0),
            ADD CONSTRAINT chk_cn_allocation_invariant CHECK (adjusted_amount + refunded_amount + retained_advance_amount <= credit_amount),
            ADD CONSTRAINT chk_cn_remaining_invariant CHECK (
                (status IN ('Draft', 'Cancelled') AND remaining_credit = 0)
                OR (
                    status NOT IN ('Draft', 'Cancelled')
                    AND remaining_credit = credit_amount - adjusted_amount - refunded_amount - retained_advance_amount
                )
            );
    END IF;
END $$;

ALTER TABLE credit_note_items
    ADD COLUMN IF NOT EXISTS tax_id UUID,
    ADD COLUMN IF NOT EXISTS hsn VARCHAR(15),
    ADD COLUMN IF NOT EXISTS sku VARCHAR(100),
    ADD COLUMN IF NOT EXISTS customer_product_id UUID;

CREATE TABLE IF NOT EXISTS customer_refunds (
    refund_id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id            UUID          NOT NULL,
    code                       VARCHAR(40)   NOT NULL,
    customer_id                UUID,
    refund_source              VARCHAR(30)   NOT NULL,
    credit_note_id             UUID,
    requested_amount           NUMERIC(12,2) NOT NULL DEFAULT 0,
    refund_amount              NUMERIC(12,2) NOT NULL DEFAULT 0,
    retained_to_advance_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    unsettled_balance_snapshot NUMERIC(12,2) NOT NULL DEFAULT 0,
    eligible_before            NUMERIC(12,2) NOT NULL DEFAULT 0,
    eligible_after             NUMERIC(12,2) NOT NULL DEFAULT 0,
    payment_mode_id            UUID,
    payment_mode               VARCHAR(100)  NOT NULL,
    reference_no               VARCHAR(120),
    refund_date                BIGINT        NOT NULL,
    notes                      TEXT,
    status                     VARCHAR(30)   NOT NULL DEFAULT 'Completed',
    idempotency_key            VARCHAR(100),
    is_deleted                 BOOLEAN       NOT NULL DEFAULT FALSE,
    created_by                 UUID,
    updated_by                 UUID,
    created_date               BIGINT        NOT NULL,
    updated_date               BIGINT        NOT NULL,
    CHECK (requested_amount >= 0),
    CHECK (refund_amount >= 0),
    CHECK (retained_to_advance_amount >= 0),
    CHECK (refund_amount > 0 OR retained_to_advance_amount > 0),
    CHECK (unsettled_balance_snapshot >= 0),
    CHECK (eligible_before >= 0),
    CHECK (eligible_after >= 0),
    CHECK (refund_source IN ('credit_note', 'advance_payment')),
    CHECK (status IN ('Completed', 'Reversed', 'Cancelled')),
    CONSTRAINT fk_customer_refunds_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_customer_refunds_org_id UNIQUE (organization_id, refund_id),
    CONSTRAINT uq_customer_refunds_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_customer_refunds_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT fk_customer_refunds_credit_note FOREIGN KEY (credit_note_id)
        REFERENCES credit_notes (credit_note_id) ON DELETE RESTRICT
);

ALTER TABLE customer_refunds ALTER COLUMN customer_id DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_customer_refunds_org ON customer_refunds (organization_id);
CREATE INDEX IF NOT EXISTS idx_customer_refunds_customer ON customer_refunds (organization_id, customer_id, refund_date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_customer_refunds_cn ON customer_refunds (organization_id, credit_note_id) WHERE credit_note_id IS NOT NULL AND is_deleted = FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_refunds_idempotency
    ON customer_refunds (organization_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND is_deleted = FALSE;

DROP TRIGGER IF EXISTS trg_customer_refunds_ts ON customer_refunds;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_set_master_timestamps') THEN
        CREATE TRIGGER trg_customer_refunds_ts BEFORE INSERT OR UPDATE ON customer_refunds
            FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS customer_refund_allocations (
    allocation_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id        UUID          NOT NULL,
    refund_id              UUID          NOT NULL,
    source_type            VARCHAR(30)   NOT NULL,
    credit_note_id         UUID,
    payment_transaction_id UUID,
    allocated_amount       NUMERIC(12,2) NOT NULL,
    created_date           BIGINT        NOT NULL,
    CHECK (allocated_amount > 0),
    CHECK (source_type IN ('direct_credit_note', 'retained_product_cn', 'unallocated_payment_txn')),
    CONSTRAINT fk_refund_alloc_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_refund_alloc_refund FOREIGN KEY (refund_id)
        REFERENCES customer_refunds (refund_id) ON DELETE CASCADE,
    CONSTRAINT fk_refund_alloc_cn FOREIGN KEY (credit_note_id)
        REFERENCES credit_notes (credit_note_id) ON DELETE RESTRICT,
    CONSTRAINT fk_refund_alloc_ptxn FOREIGN KEY (payment_transaction_id)
        REFERENCES payment_transactions (payment_transaction_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_refund_alloc_org ON customer_refund_allocations (organization_id);
CREATE INDEX IF NOT EXISTS idx_refund_alloc_refund ON customer_refund_allocations (refund_id);
CREATE INDEX IF NOT EXISTS idx_refund_alloc_cn ON customer_refund_allocations (credit_note_id) WHERE credit_note_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_refund_alloc_ptxn ON customer_refund_allocations (payment_transaction_id) WHERE payment_transaction_id IS NOT NULL;

DO $$
DECLARE
    r RECORD;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_upsert_org_code_sequence') THEN
        FOR r IN SELECT organization_id FROM organizations LOOP
            PERFORM fn_upsert_org_code_sequence(r.organization_id, 'credit_notes', 'CN-');
            PERFORM fn_upsert_org_code_sequence(r.organization_id, 'customer_refunds', 'RFD-');
        END LOOP;
    END IF;
END $$;



-- ---------------------------------------------------------------------------
-- media_assets (generic media storage)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS media_assets (
    media_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id   UUID          NOT NULL,
    entity_type       VARCHAR(50)   NOT NULL,
    entity_id         UUID,
    storage_key       VARCHAR(512)  NOT NULL,
    url               TEXT          NOT NULL,
    content_type      VARCHAR(100)  NOT NULL,
    size_bytes        INTEGER       NOT NULL DEFAULT 0,
    original_name     VARCHAR(255),
    category          VARCHAR(100),
    sort_order        INTEGER       NOT NULL DEFAULT 0,
    is_primary        BOOLEAN       NOT NULL DEFAULT FALSE,
    is_deleted        BOOLEAN       NOT NULL DEFAULT FALSE,
    created_by        UUID,
    created_date      BIGINT        NOT NULL,
    updated_date      BIGINT        NOT NULL
);

ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS category VARCHAR(100);

CREATE UNIQUE INDEX IF NOT EXISTS uq_media_assets_storage_key
    ON media_assets (storage_key);

CREATE INDEX IF NOT EXISTS idx_media_assets_entity
    ON media_assets (organization_id, entity_type, entity_id)
    WHERE is_deleted = FALSE;

CREATE INDEX IF NOT EXISTS idx_media_assets_pending
    ON media_assets (created_date)
    WHERE entity_id IS NULL AND is_deleted = FALSE;

-- ===========================================================================
-- Customer Notes & Customer Activity Logs
-- ===========================================================================
CREATE TABLE IF NOT EXISTS customer_notes (
    customer_note_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id   UUID          NOT NULL,
    customer_id       UUID          NOT NULL,
    title             VARCHAR(200),
    description       TEXT          NOT NULL,
    created_by        UUID,
    created_by_name   VARCHAR(150),
    updated_by        UUID,
    is_deleted        BOOLEAN       NOT NULL DEFAULT FALSE,
    created_date      BIGINT        NOT NULL,
    updated_date      BIGINT        NOT NULL,
    CONSTRAINT fk_customer_notes_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customer_notes_customer FOREIGN KEY (organization_id, customer_id)
        REFERENCES customers (organization_id, customer_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_customer_notes_customer
    ON customer_notes (organization_id, customer_id, created_date DESC)
    WHERE is_deleted = FALSE;

CREATE TABLE IF NOT EXISTS customer_activity_logs (
    customer_activity_log_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id          UUID          NOT NULL,
    customer_id              UUID          NOT NULL,
    category                 VARCHAR(50)   NOT NULL,
    title                    VARCHAR(200)  NOT NULL,
    description              TEXT          NOT NULL,
    reference_id             VARCHAR(120),
    performed_by             UUID,
    performed_by_name        VARCHAR(150),
    created_date             BIGINT        NOT NULL,
    CONSTRAINT fk_customer_activity_logs_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_customer_activity_logs_customer FOREIGN KEY (organization_id, customer_id)
        REFERENCES customers (organization_id, customer_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_customer_activity_logs_customer
    ON customer_activity_logs (organization_id, customer_id, created_date DESC);


-- ============================================================
-- Organization Invoice Settings, Document Snapshots, PDF Cache & Share Tokens
-- ============================================================
CREATE TABLE IF NOT EXISTS organization_invoice_settings (
  setting_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL UNIQUE REFERENCES organizations (organization_id) ON DELETE CASCADE,
  selected_template_name VARCHAR(64) NOT NULL DEFAULT 'professional-corporate',
  selected_template_version VARCHAR(32) NOT NULL DEFAULT '1.0.0',
  sales_template_name VARCHAR(64) NOT NULL DEFAULT 'professional-corporate',
  quotation_template_name VARCHAR(64) NOT NULL DEFAULT 'professional-corporate',
  purchase_template_name VARCHAR(64) NOT NULL DEFAULT 'professional-corporate',
  service_template_name VARCHAR(64) NOT NULL DEFAULT 'service-classic',
  invoice_prefix VARCHAR(32) NOT NULL DEFAULT 'INV-',
  default_gst_rate VARCHAR(16) NOT NULL DEFAULT '',
  state_code VARCHAR(16),
  gst_start_date BIGINT,
  company_tagline VARCHAR(255),
  logo_url TEXT,
  show_logo_on_invoice BOOLEAN NOT NULL DEFAULT TRUE,
  logo_height INTEGER NOT NULL DEFAULT 44,
  show_bank_details_on_invoice BOOLEAN NOT NULL DEFAULT TRUE,
  payment_display_mode VARCHAR(32) NOT NULL DEFAULT 'both',
  upi_qr_source_type VARCHAR(32) NOT NULL DEFAULT 'auto_generated',
  custom_upi_qr_url TEXT,
  upi_id VARCHAR(120),
  upi_payee_name VARCHAR(160),
  bank_name VARCHAR(160),
  account_number VARCHAR(64),
  ifsc_code VARCHAR(32),
  branch_name VARCHAR(160),
  account_type VARCHAR(32) NOT NULL DEFAULT '',
  signature_url TEXT,
  signatory_name VARCHAR(160),
  signatory_designation VARCHAR(160),
  show_signature_on_invoice BOOLEAN NOT NULL DEFAULT TRUE,
  stamp_url TEXT,
  show_stamp_on_invoice BOOLEAN NOT NULL DEFAULT TRUE,
  signature_alignment VARCHAR(16) NOT NULL DEFAULT 'right',
  invoice_notes TEXT,
  terms_and_conditions TEXT,
  footer_text TEXT,
  jurisdiction VARCHAR(255),
  invoice_copy_type VARCHAR(120),
  created_date BIGINT NOT NULL,
  updated_date BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS document_snapshots (
  snapshot_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations (organization_id) ON DELETE CASCADE,
  document_type VARCHAR(32) NOT NULL CHECK (document_type IN ('sales_invoice', 'purchase_invoice', 'quotation')),
  document_id VARCHAR(120) NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  template_name VARCHAR(64) NOT NULL,
  template_version VARCHAR(32) NOT NULL DEFAULT '1.0.0',
  branding_snapshot_json JSONB NOT NULL,
  document_data_json JSONB NOT NULL,
  created_date BIGINT NOT NULL,
  CONSTRAINT uq_document_snapshot_version UNIQUE (organization_id, document_type, document_id, version)
);

ALTER TABLE document_snapshots ALTER COLUMN document_id TYPE VARCHAR(120);

CREATE INDEX IF NOT EXISTS idx_document_snapshots_lookup
  ON document_snapshots (organization_id, document_type, document_id, version DESC);

CREATE TABLE IF NOT EXISTS document_pdf_cache (
  cache_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations (organization_id) ON DELETE CASCADE,
  snapshot_id UUID REFERENCES document_snapshots (snapshot_id) ON DELETE SET NULL,
  document_type VARCHAR(32) NOT NULL CHECK (document_type IN ('sales_invoice', 'purchase_invoice', 'quotation')),
  document_id VARCHAR(120) NOT NULL,
  document_version INTEGER NOT NULL DEFAULT 1,
  template_name VARCHAR(64) NOT NULL,
  template_version VARCHAR(32) NOT NULL DEFAULT '1.0.0',
  content_hash VARCHAR(64) NOT NULL,
  storage_key VARCHAR(255) NOT NULL,
  expires_at BIGINT NOT NULL,
  created_date BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_document_pdf_cache_lookup
  ON document_pdf_cache (organization_id, document_type, document_id, template_name, template_version, content_hash);

CREATE INDEX IF NOT EXISTS idx_document_pdf_cache_expires
  ON document_pdf_cache (expires_at);

CREATE TABLE IF NOT EXISTS document_share_tokens (
  token_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations (organization_id) ON DELETE CASCADE,
  document_type VARCHAR(32) NOT NULL CHECK (document_type IN ('sales_invoice', 'purchase_invoice', 'quotation')),
  document_id VARCHAR(120) NOT NULL,
  snapshot_id UUID NOT NULL REFERENCES document_snapshots (snapshot_id) ON DELETE CASCADE,
  token_hash VARCHAR(64) NOT NULL UNIQUE,
  expires_at BIGINT NOT NULL,
  revoked_at BIGINT,
  created_by UUID,
  created_date BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_document_share_tokens_doc
  ON document_share_tokens (organization_id, document_type, document_id, created_date DESC);

-- Unified Org Payments & Ledger Composite Indexes
CREATE INDEX IF NOT EXISTS idx_payment_transactions_org_date
  ON payment_transactions (organization_id, payment_date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_invoice_payments_org_date
  ON invoice_payments (organization_id, payment_date DESC) WHERE is_reversed = FALSE;
CREATE INDEX IF NOT EXISTS idx_purchase_order_payments_org_date
  ON purchase_order_payments (organization_id, payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_order_payments_org_date
  ON sales_order_payments (organization_id, payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_customer_refunds_org_date
  ON customer_refunds (organization_id, refund_date DESC) WHERE is_deleted = FALSE;


-- ===========================================================================
-- follow_ups (Unified Lead, Onboarded Customer & Manual Follow-ups)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS follow_ups (
    follow_up_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id    UUID          NOT NULL,
    code               VARCHAR(50)   NOT NULL,
    source_type        VARCHAR(20)   NOT NULL DEFAULT 'manual',
    lead_id            UUID,
    lead_followup_id   UUID,
    customer_id        UUID,
    converted_lead_id  UUID,
    contact_name       VARCHAR(255)  NOT NULL,
    phone              VARCHAR(30)   NOT NULL,
    product_interest   VARCHAR(255),
    address            TEXT,
    channel            VARCHAR(30)   NOT NULL DEFAULT 'Call',
    scheduled_at       BIGINT        NOT NULL,
    status             VARCHAR(20)   NOT NULL DEFAULT 'Scheduled',
    notes              TEXT,
    outcome            TEXT,
    completed_at       BIGINT,
    is_deleted         BOOLEAN       NOT NULL DEFAULT FALSE,
    created_by         UUID,
    updated_by         UUID,
    created_date       BIGINT        NOT NULL,
    updated_date       BIGINT        NOT NULL,
    CHECK (source_type IN ('lead', 'customer', 'manual')),
    CHECK (status IN ('Scheduled', 'Missed', 'Completed', 'Pending', 'Cancelled')),
    CONSTRAINT fk_follow_ups_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_follow_ups_org_code UNIQUE (organization_id, code),
    CONSTRAINT fk_follow_ups_lead FOREIGN KEY (lead_id)
        REFERENCES leads (lead_id) ON DELETE SET NULL,
    CONSTRAINT fk_follow_ups_lead_followup FOREIGN KEY (lead_followup_id)
        REFERENCES lead_followups (lead_followup_id) ON DELETE SET NULL,
    CONSTRAINT fk_follow_ups_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT fk_follow_ups_converted_lead FOREIGN KEY (converted_lead_id)
        REFERENCES leads (lead_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_follow_ups_org_scheduled
    ON follow_ups (organization_id, scheduled_at DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_follow_ups_lead
    ON follow_ups (organization_id, lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_follow_ups_customer
    ON follow_ups (organization_id, customer_id) WHERE customer_id IS NOT NULL;


-- ===========================================================================
-- calendar_events (Custom Scheduled Events & Dispatch Tasks)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS calendar_events (
    calendar_event_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id    UUID          NOT NULL,
    code               VARCHAR(50)   NOT NULL,
    title              VARCHAR(255)  NOT NULL,
    category           VARCHAR(100)  NOT NULL,
    category_id        UUID,
    date_str           VARCHAR(20)   NOT NULL,
    start_hour         INTEGER       NOT NULL DEFAULT 9,
    duration_hours     INTEGER       NOT NULL DEFAULT 2,
    technician_id      UUID,
    technician_name    VARCHAR(150)  NOT NULL,
    status             VARCHAR(30)   NOT NULL DEFAULT 'Scheduled',
    remarks            TEXT,
    reschedule_reason  TEXT,
    completed_at       BIGINT,
    is_deleted         BOOLEAN       NOT NULL DEFAULT FALSE,
    created_by         UUID,
    updated_by         UUID,
    created_date       BIGINT        NOT NULL,
    updated_date       BIGINT        NOT NULL,
    CHECK (start_hour >= 0 AND start_hour <= 23),
    CHECK (duration_hours >= 1 AND duration_hours <= 24),
    CHECK (status IN ('Pending', 'Scheduled', 'In Progress', 'Completed', 'Cancelled')),
    CONSTRAINT fk_calendar_events_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_calendar_events_org_code UNIQUE (organization_id, code)
);

CREATE INDEX IF NOT EXISTS idx_calendar_events_org_date
    ON calendar_events (organization_id, date_str) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_calendar_events_tech
    ON calendar_events (organization_id, technician_id) WHERE technician_id IS NOT NULL;


-- ===========================================================================
-- referrals & referral_commissions (Enterprise Referral Management)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS referrals (
    referral_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id    UUID          NOT NULL,
    code               VARCHAR(50)   NOT NULL,
    name               VARCHAR(255)  NOT NULL,
    company_name       VARCHAR(255),
    referral_category  VARCHAR(50)   NOT NULL,
    phone              VARCHAR(20)   NOT NULL,
    email              VARCHAR(255),
    address            TEXT,
    city               VARCHAR(100),
    state              VARCHAR(100),
    status             VARCHAR(20)   NOT NULL DEFAULT 'Active',
    remarks            TEXT,
    is_deleted         BOOLEAN       NOT NULL DEFAULT FALSE,
    created_by         UUID,
    updated_by         UUID,
    created_date       BIGINT        NOT NULL,
    updated_date       BIGINT        NOT NULL,
    CHECK (status IN ('Active', 'Inactive')),
    CONSTRAINT fk_referrals_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_referrals_org_code UNIQUE (organization_id, code)
);

CREATE INDEX IF NOT EXISTS idx_referrals_org_status
    ON referrals (organization_id, status) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_referrals_org_phone
    ON referrals (organization_id, phone) WHERE is_deleted = FALSE;

CREATE TABLE IF NOT EXISTS referral_commissions (
    referral_commission_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id           UUID           NOT NULL,
    referral_id               UUID           NOT NULL,
    customer_id               UUID,
    invoice_id                UUID,
    invoice_number            VARCHAR(100),
    customer_product_id       UUID,
    product_id                UUID,
    product_name              VARCHAR(255)   NOT NULL,
    sku                       VARCHAR(100),
    invoice_line_key          VARCHAR(100)   NOT NULL,
    quantity                  NUMERIC(12, 2) NOT NULL DEFAULT 1,
    unit_selling_price        NUMERIC(12, 2) NOT NULL DEFAULT 0,
    taxable_value             NUMERIC(12, 2) NOT NULL DEFAULT 0,
    commission_type           VARCHAR(20)    NOT NULL,
    commission_rate_or_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    commission_amount         NUMERIC(12, 2) NOT NULL DEFAULT 0,
    status                    VARCHAR(20)    NOT NULL DEFAULT 'Pending',
    approved_by               UUID,
    approved_at               BIGINT,
    paid_at                   BIGINT,
    payment_mode              VARCHAR(50),
    payment_reference         VARCHAR(150),
    payment_notes             TEXT,
    reversed_at               BIGINT,
    reversal_reason           TEXT,
    reversed_by               UUID,
    sale_date                 VARCHAR(30)    NOT NULL,
    created_by                UUID,
    updated_by                UUID,
    created_date              BIGINT         NOT NULL,
    updated_date              BIGINT         NOT NULL,
    CHECK (commission_type IN ('Fixed Amount', 'Percentage')),
    CHECK (status IN ('Pending', 'Approved', 'Completed', 'Paid', 'On Hold', 'Reversed')),
    CONSTRAINT fk_ref_comm_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_ref_comm_referral FOREIGN KEY (referral_id)
        REFERENCES referrals (referral_id) ON DELETE RESTRICT,
    CONSTRAINT uq_ref_comm_org_inv_line UNIQUE (organization_id, invoice_id, invoice_line_key)
);

CREATE INDEX IF NOT EXISTS idx_ref_comm_org_referral
    ON referral_commissions (organization_id, referral_id);
CREATE INDEX IF NOT EXISTS idx_ref_comm_org_status
    ON referral_commissions (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_ref_comm_invoice
    ON referral_commissions (organization_id, invoice_id);

CREATE TABLE IF NOT EXISTS referral_payouts (
    referral_payout_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID           NOT NULL,
    referral_id         UUID           NOT NULL,
    payout_code         VARCHAR(40)    NOT NULL,
    amount              NUMERIC(12, 2) NOT NULL DEFAULT 0,
    payment_mode        VARCHAR(50)    NOT NULL DEFAULT 'Bank Transfer',
    payment_reference   VARCHAR(150),
    notes               TEXT,
    paid_at             BIGINT         NOT NULL,
    status              VARCHAR(20)    NOT NULL DEFAULT 'Completed',
    created_by          UUID,
    updated_by          UUID,
    created_date        BIGINT         NOT NULL,
    updated_date        BIGINT         NOT NULL,
    CHECK (amount > 0),
    CHECK (status IN ('Completed', 'Reversed')),
    CONSTRAINT fk_ref_payout_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_ref_payout_referral FOREIGN KEY (referral_id)
        REFERENCES referrals (referral_id) ON DELETE RESTRICT,
    CONSTRAINT uq_ref_payout_org_code UNIQUE (organization_id, payout_code)
);

CREATE INDEX IF NOT EXISTS idx_ref_payout_org_referral
    ON referral_payouts (organization_id, referral_id);
CREATE INDEX IF NOT EXISTS idx_ref_payout_org_paid_at
    ON referral_payouts (organization_id, paid_at);

ALTER TABLE referral_commissions ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(50);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'referral_commissions'::regclass
          AND conname = 'chk_ref_comm_status'
          AND pg_get_constraintdef(oid) ILIKE '%Completed%'
    ) THEN
        UPDATE referral_commissions
           SET status = 'Pending'
         WHERE status IS NULL
            OR status NOT IN ('Pending', 'Approved', 'Completed', 'Paid', 'On Hold', 'Reversed');

        ALTER TABLE referral_commissions DROP CONSTRAINT IF EXISTS referral_commissions_status_check;
        ALTER TABLE referral_commissions DROP CONSTRAINT IF EXISTS chk_ref_comm_status;
        ALTER TABLE referral_commissions
            ADD CONSTRAINT chk_ref_comm_status
            CHECK (status IN ('Pending', 'Approved', 'Completed', 'Paid', 'On Hold', 'Reversed'));
    END IF;
END $$;

ALTER TABLE leads ADD COLUMN IF NOT EXISTS source_type VARCHAR(20) NOT NULL DEFAULT 'lead_source';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS referral_id UUID;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS referrer_name VARCHAR(255);
ALTER TABLE leads ADD COLUMN IF NOT EXISTS referrer_phone VARCHAR(20);
ALTER TABLE leads ALTER COLUMN lead_source_id DROP NOT NULL;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS customer_source_type VARCHAR(20) NOT NULL DEFAULT 'lead_source';
ALTER TABLE customers ADD COLUMN IF NOT EXISTS referral_id UUID;
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS source_type VARCHAR(20);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS lead_source_id UUID;
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS referral_id UUID;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sales_source_type VARCHAR(20);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sales_lead_source_id UUID;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sales_referral_id UUID;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS sales_source_name VARCHAR(255);
ALTER TABLE products ADD COLUMN IF NOT EXISTS referral_commission_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE products ADD COLUMN IF NOT EXISTS referral_reward_type VARCHAR(20);
ALTER TABLE products ADD COLUMN IF NOT EXISTS referral_reward_value NUMERIC(12, 2);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_leads_referral') THEN
        UPDATE leads l SET referral_id = NULL
        WHERE l.referral_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM referrals r WHERE r.referral_id = l.referral_id);
        ALTER TABLE leads ADD CONSTRAINT fk_leads_referral FOREIGN KEY (referral_id) REFERENCES referrals (referral_id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_customers_referral') THEN
        UPDATE customers c SET referral_id = NULL
        WHERE c.referral_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM referrals r WHERE r.referral_id = c.referral_id);
        ALTER TABLE customers ADD CONSTRAINT fk_customers_referral FOREIGN KEY (referral_id) REFERENCES referrals (referral_id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_customer_products_lead_source') THEN
        UPDATE customer_products cp SET lead_source_id = NULL
        WHERE cp.lead_source_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM lead_sources ls WHERE ls.lead_source_id = cp.lead_source_id);
        ALTER TABLE customer_products ADD CONSTRAINT fk_customer_products_lead_source FOREIGN KEY (lead_source_id) REFERENCES lead_sources (lead_source_id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_customer_products_referral') THEN
        UPDATE customer_products cp SET referral_id = NULL
        WHERE cp.referral_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM referrals r WHERE r.referral_id = cp.referral_id);
        ALTER TABLE customer_products ADD CONSTRAINT fk_customer_products_referral FOREIGN KEY (referral_id) REFERENCES referrals (referral_id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_invoices_sales_lead_source') THEN
        UPDATE invoices i SET sales_lead_source_id = NULL
        WHERE i.sales_lead_source_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM lead_sources ls WHERE ls.lead_source_id = i.sales_lead_source_id);
        ALTER TABLE invoices ADD CONSTRAINT fk_invoices_sales_lead_source FOREIGN KEY (sales_lead_source_id) REFERENCES lead_sources (lead_source_id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_invoices_sales_referral') THEN
        UPDATE invoices i SET sales_referral_id = NULL
        WHERE i.sales_referral_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM referrals r WHERE r.referral_id = i.sales_referral_id);
        ALTER TABLE invoices ADD CONSTRAINT fk_invoices_sales_referral FOREIGN KEY (sales_referral_id) REFERENCES referrals (referral_id) ON DELETE SET NULL;
    END IF;
END $$;


-- ===========================================================================
-- Staff Attendance, Breaks & Leave Requests Schema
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

-- ============================================================
-- GST Filing Bundles & Bundle Items
-- ============================================================
ALTER TABLE organization_invoice_settings
    ADD COLUMN IF NOT EXISTS gst_start_date BIGINT;

CREATE TABLE IF NOT EXISTS gst_filing_bundles (
    bundle_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
    bundle_code VARCHAR(60) NOT NULL,
    title VARCHAR(180) NOT NULL,
    segment VARCHAR(20) NOT NULL DEFAULT 'B2C',
    return_period VARCHAR(10) NOT NULL,
    filing_status VARCHAR(20) NOT NULL DEFAULT 'Filed',
    filing_date BIGINT,
    arn_reference VARCHAR(120),
    notes TEXT,
    invoice_count INT NOT NULL DEFAULT 0,
    taxable_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    cgst_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    sgst_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    igst_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    tax_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    grand_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_date BIGINT NOT NULL,
    updated_date BIGINT NOT NULL,
    created_by UUID,
    updated_by UUID,
    CONSTRAINT uq_gst_filing_bundles_org_code UNIQUE (organization_id, bundle_code)
);

CREATE INDEX IF NOT EXISTS idx_gst_filing_bundles_org_period
    ON gst_filing_bundles (organization_id, return_period);

CREATE INDEX IF NOT EXISTS idx_gst_filing_bundles_org_status
    ON gst_filing_bundles (organization_id, filing_status);

CREATE TABLE IF NOT EXISTS gst_filing_bundle_items (
    bundle_item_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
    bundle_id UUID NOT NULL REFERENCES gst_filing_bundles(bundle_id) ON DELETE CASCADE,
    sales_order_id UUID NOT NULL REFERENCES sales_orders(sales_order_id) ON DELETE CASCADE,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_date BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gst_bundle_items_bundle
    ON gst_filing_bundle_items (organization_id, bundle_id);

CREATE INDEX IF NOT EXISTS idx_gst_bundle_items_order
    ON gst_filing_bundle_items (organization_id, sales_order_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_gst_bundle_items_active_order
    ON gst_filing_bundle_items (organization_id, sales_order_id)
    WHERE is_deleted = FALSE;

-- ===========================================================================
-- Staff Targets & User Attribution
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

-- ===========================================================================
-- Security Roles & Micro-Level RBAC Schema (idempotent)
-- Separates Security / RBAC roles from Staff Master roles (`roles` table).
-- ===========================================================================

CREATE TABLE IF NOT EXISTS security_roles (
    security_role_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  UUID NOT NULL REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    code             VARCHAR(60)  NOT NULL,
    name             VARCHAR(100) NOT NULL,
    description      TEXT,
    color            VARCHAR(20)  NOT NULL DEFAULT '#3B82F6',
    is_permanent     BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active        BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date     BIGINT       NOT NULL,
    updated_date     BIGINT       NOT NULL,
    created_by       UUID,
    updated_by       UUID,
    CONSTRAINT uq_security_roles_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_security_roles_org_name UNIQUE (organization_id, name)
);

CREATE INDEX IF NOT EXISTS idx_security_roles_organization_id
    ON security_roles (organization_id);

CREATE TABLE IF NOT EXISTS security_role_permissions (
    security_role_id UUID NOT NULL REFERENCES security_roles (security_role_id) ON DELETE CASCADE,
    permission_id    UUID NOT NULL REFERENCES permissions (permission_id) ON DELETE CASCADE,
    PRIMARY KEY (security_role_id, permission_id)
);

-- Link users to security_roles and optionally to staff_members
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS security_role_id UUID REFERENCES security_roles (security_role_id) ON DELETE RESTRICT;

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS staff_member_id UUID REFERENCES staff_members (staff_member_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_users_security_role_id
    ON users (security_role_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_org_staff_member_id
    ON users (organization_id, staff_member_id)
    WHERE staff_member_id IS NOT NULL;

-- ===========================================================================
-- Micro-level UI & API Permission Catalog (42 keys across 6 modules)
-- ===========================================================================
INSERT INTO permissions (code, name, description, module, created_date) VALUES
    -- Overview
    ('dashboard:view',            'View Dashboard',                    'Access main ERP dashboard KPIs and quick metrics',     'overview',   EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('summary:view',              'View Summary',                      'Access executive summary and operational overview',    'overview',   EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Sales & CRM
    ('leads:view',                'View Leads & Funnel',               'Read CRM leads list, funnel, and lead details',        'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('leads:create',              'Create & Bulk Upload Leads',        'Add new leads and import leads via bulk upload',       'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('leads:edit',                'Edit Leads & Follow-ups',           'Update lead status, notes, and log follow-ups',        'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('leads:convert',             'Convert Leads to Customers',        'Convert qualified leads into customer accounts',       'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('customers:view',            'View Customers & Profiles',         'View customer directory, profiles, and guest lookups', 'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('customers:manage',          'Create/Edit Customers & Products',  'Register/edit customers and add customer products',    'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('quotations:view',           'View Quotations',                   'View sales quotations and line-item proposals',        'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('quotations:create',         'Create & Edit Quotations',          'Draft, edit, and share customer quotations',           'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('quotations:approve_discount','Approve Quotation Discounts',      'Authorize custom discounts above baseline limits',     'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('sales:view',                'View Sales Orders',                 'View sales order list and order statuses',             'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('sales:create',              'Create & Edit Sales Orders',        'Create and update customer sales orders',              'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('referrals:view',            'View Referrals & Commissions',      'View referral partners and commission summaries',      'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('referrals:manage',          'Manage Referrals & Payouts',        'Add referral partners and record payouts',             'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Operations
    ('inventory:view',            'View Inventory & Stock',            'Check product and spare part stock levels',            'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('inventory:adjust',          'Adjust Stock & Catalog',            'Adjust stock quantities and manage products/spares',   'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:view',             'View Service Calls & Parts Tracker','View service requests, service list, and parts tracker','operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:create',           'Create Service Requests',           'Log new installation, maintenance, or repair calls',   'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:assign',           'Dispatch Techs, Calendar & Routes', 'Assign technicians, manage calendar and route plans',  'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:close',            'Execute & Close Service Calls',     'Complete assigned calls, checklists, and closures',    'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Contracts
    ('amc:view',                  'View AMC Contracts',                'View active and expired AMC contracts',                'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('amc:manage',                'Create & Renew AMC Contracts',      'Create, renew, and manage AMC contracts',            'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('warranty:view',             'View Warranties',                   'Check product and spare part warranty coverage',       'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('complaints:view',           'View Complaints',                   'View customer complaints and SLA status',              'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('complaints:manage',         'Create & Resolve Complaints',       'Log, assign, and resolve customer complaints',         'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Finance
    ('billing:view',              'View Invoices & Credit Notes',      'View tax invoices and credit notes',                   'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('billing:create',            'Generate Invoices & Returns',       'Create GST invoices, sales returns, and credit notes', 'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('payments:view',             'View Payments, Dues & EMI',         'Review payment logs, due payments, and EMI schedules', 'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('payments:collect',          'Collect Payments & Settlements',    'Record customer payments and staff cash handovers',    'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('payments:refund',           'Issue Refunds',                     'Process cancellation refunds and settlements',         'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('expenses:view',             'View Expenses',                     'View staff and business expense claims',               'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('expenses:approve',          'Approve Staff Expense Claims',      'Approve or reject submitted expense claims',           'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('purchase:view',             'View Purchases & Suppliers',        'View purchase orders, suppliers, and request orders',  'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('purchase:manage',           'Create/Edit Purchases & Suppliers', 'Create purchase orders, drafts, and manage suppliers', 'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Admin
    ('staff:view',                'View Staff List & Performance',     'View staff directory, attendance, and performance',    'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('staff:manage',              'Create & Edit Staff Profiles',      'Onboard/edit staff, set targets, and manage leaves',   'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('users:view',                'View Users & Roles',                'View registered system users and role assignments',    'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('users:manage',              'Register Users & Reset Passwords',  'Register new users, edit status, and reset passwords', 'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('roles:manage',              'Manage Security Roles & Permissions','Create custom security roles and edit permissions',   'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('masters:view',              'View System Masters',               'View master tables and lookup values',                 'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('masters:manage',            'Edit System Masters',               'Create and edit system master records',                'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('reports:view',              'View GST & Financial Reports',      'Access GST filings and business reports',              'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('reports:export',            'Export Reports to CSV',             'Download filtered report data as CSV files',           'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('audit:view',                'View Audit Trail Logs',             'Inspect system activity and audit trail logs',         'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('settings:manage',           'Modify ERP & Invoice Settings',     'Configure organization, tax, and invoice settings',    'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    module = EXCLUDED.module;

-- ===========================================================================
-- Idempotent Stored Procedure: Seed 6 Permanent Security Roles per Org
-- ===========================================================================
CREATE OR REPLACE PROCEDURE sp_seed_organization_security_roles(p_organization_id UUID)
LANGUAGE plpgsql
AS $$
DECLARE
    v_now BIGINT := EXTRACT(EPOCH FROM NOW())::BIGINT;
    v_admin_id UUID;
    v_branch_mgr_id UUID;
    v_sales_exec_id UUID;
    v_tech_id UUID;
    v_accounts_id UUID;
    v_support_id UUID;
BEGIN
    -- 1. Administrator
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'ADMINISTRATOR', 'Administrator', 'Unrestricted master access to all ERP modules, branch configuration, settings, and staff audit trails.', '#EF4444', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_admin_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'ADMINISTRATOR';

    -- 2. Branch Manager
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'BRANCH_MANAGER', 'Branch Manager', 'End-to-end branch supervisor. Manages local inventory stock level adjustments, service dispatches, and invoicing.', '#3B82F6', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_branch_mgr_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'BRANCH_MANAGER';

    -- 3. Sales Executive
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'SALES_EXECUTIVE', 'Sales Executive', 'Standard CRM lead capture pipeline, quotation generation, and converting leads to accounts.', '#10B981', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_sales_exec_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'SALES_EXECUTIVE';

    -- 4. Service Technician
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'SERVICE_TECHNICIAN', 'Service Technician', 'Workforce field app logins. View assigned installations, upload service checklist reports, and check parts availability.', '#F59E0B', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_tech_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'SERVICE_TECHNICIAN';

    -- 5. Accounts
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'ACCOUNTS', 'Accounts', 'Core billing audits, payment approvals, tracking business expenses, and compiling tax invoices.', '#8B5CF6', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_accounts_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'ACCOUNTS';

    -- 6. Support Agent
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'SUPPORT_AGENT', 'Support Agent', 'Customer service desk logins. Handle client complaints, schedule preventive visits, and check AMC coverage.', '#EC4899', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_support_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'SUPPORT_AGENT';

    -- Seed default permissions only if the role currently has none (preserves admin customizations)
    IF v_admin_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_admin_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_admin_id, permission_id FROM permissions
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_branch_mgr_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_branch_mgr_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_branch_mgr_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view', 'summary:view',
            'leads:view', 'leads:create', 'leads:edit', 'leads:convert',
            'customers:view', 'customers:manage',
            'quotations:view', 'quotations:create', 'quotations:approve_discount',
            'sales:view', 'sales:create',
            'referrals:view', 'referrals:manage',
            'inventory:view', 'inventory:adjust',
            'services:view', 'services:create', 'services:assign', 'services:close',
            'amc:view', 'amc:manage', 'warranty:view', 'complaints:view', 'complaints:manage',
            'billing:view', 'billing:create', 'payments:view', 'payments:collect',
            'expenses:view', 'expenses:approve', 'purchase:view', 'purchase:manage',
            'staff:view', 'staff:manage', 'users:view', 'reports:view', 'audit:view'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_sales_exec_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_sales_exec_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_sales_exec_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view', 'summary:view',
            'leads:view', 'leads:create', 'leads:edit', 'leads:convert',
            'customers:view', 'customers:manage',
            'quotations:view', 'quotations:create',
            'sales:view', 'sales:create',
            'referrals:view', 'inventory:view', 'amc:view', 'warranty:view'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_tech_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_tech_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_tech_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view',
            'customers:view', 'inventory:view',
            'services:view', 'services:close',
            'amc:view', 'warranty:view', 'complaints:view', 'expenses:view'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_accounts_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_accounts_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_accounts_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view', 'summary:view',
            'customers:view', 'sales:view', 'quotations:view',
            'billing:view', 'billing:create',
            'payments:view', 'payments:collect', 'payments:refund',
            'expenses:view', 'expenses:approve',
            'purchase:view', 'purchase:manage',
            'reports:view', 'audit:view'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_support_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_support_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_support_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view',
            'leads:view', 'customers:view',
            'services:view', 'services:create', 'services:assign',
            'amc:view', 'warranty:view', 'complaints:view', 'complaints:manage'
        )
        ON CONFLICT DO NOTHING;
    END IF;
END;
$$;

-- Backfill existing organizations and users
DO $$
DECLARE
    v_org RECORD;
BEGIN
    FOR v_org IN SELECT organization_id FROM organizations LOOP
        CALL sp_seed_organization_security_roles(v_org.organization_id);
    END LOOP;

    -- Only backfill non-staff system admin users; NEVER escalate Staff Portal users (staff_member_id IS NOT NULL)
    UPDATE users u
    SET security_role_id = sr.security_role_id
    FROM security_roles sr
    JOIN roles r ON r.organization_id = sr.organization_id
    WHERE sr.organization_id = u.organization_id
      AND sr.code = 'ADMINISTRATOR'
      AND sr.is_active = TRUE
      AND u.role_id = r.role_id
      AND u.security_role_id IS NULL
      AND u.staff_member_id IS NULL
      AND (r.is_system = TRUE OR UPPER(TRIM(r.name)) IN ('ADMIN', 'ADMINISTRATOR'));

    -- Ensure existing Administrator & Branch Manager roles receive summary:view
    INSERT INTO security_role_permissions (security_role_id, permission_id)
    SELECT sr.security_role_id, p.permission_id
    FROM security_roles sr
    JOIN permissions p ON p.code = 'summary:view'
    WHERE sr.code IN ('ADMINISTRATOR', 'BRANCH_MANAGER', 'ACCOUNTS')
    ON CONFLICT DO NOTHING;
END $$;

CREATE TABLE IF NOT EXISTS staff_cash_handovers (
    handover_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
    staff_member_id  UUID NOT NULL REFERENCES staff_members(staff_member_id) ON DELETE CASCADE,
    submitted_cash   NUMERIC(12, 2) NOT NULL DEFAULT 0,
    submitted_upi    NUMERIC(12, 2) NOT NULL DEFAULT 0,
    upi_reference    VARCHAR(120),
    notes            TEXT,
    status           VARCHAR(20) NOT NULL DEFAULT 'Pending'
        CHECK (status IN ('Pending', 'Approved', 'Rejected')),
    submitted_by     UUID,
    submitted_at     BIGINT NOT NULL,
    verified_by      UUID,
    verified_at      BIGINT,
    rejection_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_staff_cash_handovers_org_staff
    ON staff_cash_handovers (organization_id, staff_member_id);
CREATE INDEX IF NOT EXISTS idx_staff_cash_handovers_status
    ON staff_cash_handovers (organization_id, status);

-- Staff Portal & Payroll Schema (User Password Policy, Staff Fields, Salary Structures, Allowances, Payslips)
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE staff_members
    ADD COLUMN IF NOT EXISTS reports_to TEXT,
    ADD COLUMN IF NOT EXISTS blood_group VARCHAR(20),
    ADD COLUMN IF NOT EXISTS skills JSONB;

CREATE TABLE IF NOT EXISTS staff_salary_structures (
    salary_structure_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
    staff_member_id      UUID NOT NULL REFERENCES staff_members(staff_member_id) ON DELETE CASCADE,
    basic_salary         NUMERIC(12, 2) NOT NULL DEFAULT 0,
    hra                  NUMERIC(12, 2) NOT NULL DEFAULT 0,
    conveyance_allowance NUMERIC(12, 2) NOT NULL DEFAULT 0,
    medical_allowance    NUMERIC(12, 2) NOT NULL DEFAULT 0,
    special_allowance    NUMERIC(12, 2) NOT NULL DEFAULT 0,
    pf_deduction         NUMERIC(12, 2) NOT NULL DEFAULT 0,
    esi_deduction        NUMERIC(12, 2) NOT NULL DEFAULT 0,
    tds_deduction        NUMERIC(12, 2) NOT NULL DEFAULT 0,
    bank_account_number  VARCHAR(64),
    ifsc_code            VARCHAR(32),
    pan_number           VARCHAR(32),
    uan_number           VARCHAR(32),
    created_date         BIGINT NOT NULL,
    updated_date         BIGINT NOT NULL,
    updated_by           UUID
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_salary_structures_org_staff
    ON staff_salary_structures (organization_id, staff_member_id);

CREATE TABLE IF NOT EXISTS staff_allowances (
    allowance_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
    staff_member_id UUID NOT NULL REFERENCES staff_members(staff_member_id) ON DELETE CASCADE,
    title           TEXT NOT NULL,
    category        VARCHAR(30) NOT NULL DEFAULT 'Reimbursement'
        CHECK (category IN ('Fixed', 'Reimbursement', 'Incentive')),
    amount          NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
    month_year      VARCHAR(7) NOT NULL,
    status          VARCHAR(20) NOT NULL DEFAULT 'Pending'
        CHECK (status IN ('Pending', 'Approved', 'Paid', 'Rejected')),
    notes           TEXT,
    approved_by     UUID,
    created_date    BIGINT NOT NULL,
    updated_date    BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_staff_allowances_org_staff_month
    ON staff_allowances (organization_id, staff_member_id, month_year);

CREATE TABLE IF NOT EXISTS staff_payroll_slips (
    payroll_slip_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id   UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
    staff_member_id   UUID NOT NULL REFERENCES staff_members(staff_member_id) ON DELETE CASCADE,
    month_year        VARCHAR(7) NOT NULL,
    working_days      NUMERIC(6, 2) NOT NULL DEFAULT 0,
    present_days      NUMERIC(6, 2) NOT NULL DEFAULT 0,
    leave_days        NUMERIC(6, 2) NOT NULL DEFAULT 0,
    half_days         NUMERIC(6, 2) NOT NULL DEFAULT 0,
    absent_days       NUMERIC(6, 2) NOT NULL DEFAULT 0,
    basic_pay         NUMERIC(12, 2) NOT NULL DEFAULT 0,
    hra               NUMERIC(12, 2) NOT NULL DEFAULT 0,
    allowances_total  NUMERIC(12, 2) NOT NULL DEFAULT 0,
    incentive_amount  NUMERIC(12, 2) NOT NULL DEFAULT 0,
    deductions_total  NUMERIC(12, 2) NOT NULL DEFAULT 0,
    net_pay           NUMERIC(12, 2) NOT NULL DEFAULT 0,
    payment_status    VARCHAR(20) NOT NULL DEFAULT 'Draft'
        CHECK (payment_status IN ('Draft', 'Processed', 'Paid')),
    paid_date         BIGINT,
    payment_reference VARCHAR(120),
    created_date      BIGINT NOT NULL,
    updated_date      BIGINT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_payroll_slips_org_staff_month
    ON staff_payroll_slips (organization_id, staff_member_id, month_year);

-- Concurrency-safe partial unique index for active service requests per customer product
CREATE UNIQUE INDEX IF NOT EXISTS uq_csr_active_customer_product
    ON customer_service_requests (organization_id, customer_id, customer_product_id)
    WHERE is_deleted = FALSE
      AND customer_product_id IS NOT NULL
      AND (
        status IN ('Scheduled', 'Assigned', 'In Progress')
        OR (status = 'Completed' AND COALESCE(approval_status, 'approved') = 'pending')
      );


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

-- ===========================================================================
-- Startup compatibility DDL
-- ===========================================================================

DO $$
      DECLARE
        r RECORD;
      BEGIN
        FOR r IN (
          SELECT c.conname
          FROM pg_constraint c
          JOIN pg_class t ON c.conrelid = t.oid
          JOIN pg_class rt ON c.confrelid = rt.oid
          WHERE t.relname = 'customer_spare_parts'
            AND rt.relname = 'customers'
            AND c.contype = 'f'
        ) LOOP
          EXECUTE format('ALTER TABLE customer_spare_parts DROP CONSTRAINT IF EXISTS %I', r.conname);
        END LOOP;
        ALTER TABLE customer_spare_parts ADD CONSTRAINT fk_customer_spare_parts_customer
          FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;

        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'exchange_transactions'
        ) THEN
          ALTER TABLE exchange_transactions ALTER COLUMN customer_id DROP NOT NULL;
          FOR r IN (
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_class t ON c.conrelid = t.oid
            JOIN pg_class rt ON c.confrelid = rt.oid
            WHERE t.relname = 'exchange_transactions'
              AND rt.relname = 'customers'
              AND c.contype = 'f'
          ) LOOP
            EXECUTE format('ALTER TABLE exchange_transactions DROP CONSTRAINT IF EXISTS %I', r.conname);
          END LOOP;
          ALTER TABLE exchange_transactions ADD CONSTRAINT fk_exchange_transactions_customer
            FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;
        END IF;
      END $$;

ALTER TABLE complaints
        ADD COLUMN IF NOT EXISTS is_remark BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS previous_service_request_id UUID NULL
          REFERENCES customer_service_requests(service_request_id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS previous_agent_id UUID NULL,
        ADD COLUMN IF NOT EXISTS previous_agent_name VARCHAR(150) NULL,
        ADD COLUMN IF NOT EXISTS days_since_last_service INTEGER NULL,
        ADD COLUMN IF NOT EXISTS remark_resolution_type VARCHAR(50) NULL,
        ADD COLUMN IF NOT EXISTS remark_closed_at BIGINT NULL,
        ADD COLUMN IF NOT EXISTS remark_closed_by VARCHAR(150) NULL,
        ADD COLUMN IF NOT EXISTS remark_notes TEXT NULL;

CREATE INDEX IF NOT EXISTS idx_complaints_is_remark
        ON complaints (organization_id, is_remark, created_date);

CREATE INDEX IF NOT EXISTS idx_complaints_prev_agent
        ON complaints (organization_id, previous_agent_id)
        WHERE is_remark = TRUE;

ALTER TABLE organizations
        ADD COLUMN IF NOT EXISTS remark_recycle_days INTEGER NOT NULL DEFAULT 10;

DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'chk_organizations_remark_recycle_days'
        ) THEN
          ALTER TABLE organizations
            ADD CONSTRAINT chk_organizations_remark_recycle_days
            CHECK (remark_recycle_days BETWEEN 1 AND 365);
        END IF;
      END $$;

CREATE INDEX IF NOT EXISTS idx_due_payments_category ON due_payments (invoice_category);

DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'invoices') THEN
          ALTER TABLE invoices ADD COLUMN IF NOT EXISTS exchange_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00;
          ALTER TABLE invoices ALTER COLUMN customer_id DROP NOT NULL;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'due_payments') THEN
          ALTER TABLE due_payments ALTER COLUMN customer_id DROP NOT NULL;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'invoice_payments') THEN
          ALTER TABLE invoice_payments ALTER COLUMN customer_id DROP NOT NULL;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'payment_transactions') THEN
          ALTER TABLE payment_transactions ALTER COLUMN customer_id DROP NOT NULL;
        END IF;
      END $$;

ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS payment_transaction_id UUID;

ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS receipt_number VARCHAR(50);

ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS payment_source VARCHAR(40);

ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS is_reversed BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'purchase_order_payments') THEN
          CREATE INDEX IF NOT EXISTS idx_purchase_order_payments_org_date ON purchase_order_payments (organization_id, payment_date DESC);
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'sales_order_payments') THEN
          CREATE INDEX IF NOT EXISTS idx_sales_order_payments_org_date ON sales_order_payments (organization_id, payment_date DESC);
        END IF;
      END $$;

DO $$
      DECLARE
        r RECORD;
      BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'payment_transactions') THEN
          FOR r IN (
            SELECT conname FROM pg_constraint 
            WHERE conrelid = 'payment_transactions'::regclass AND contype = 'f' AND confrelid = 'customers'::regclass
          ) LOOP
            EXECUTE 'ALTER TABLE payment_transactions DROP CONSTRAINT ' || quote_ident(r.conname);
          END LOOP;
          ALTER TABLE payment_transactions
            ADD CONSTRAINT fk_payment_transactions_customer
            FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;
        END IF;

        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'invoices') THEN
          FOR r IN (
            SELECT conname FROM pg_constraint 
            WHERE conrelid = 'invoices'::regclass AND contype = 'f' AND confrelid = 'customers'::regclass
          ) LOOP
            EXECUTE 'ALTER TABLE invoices DROP CONSTRAINT ' || quote_ident(r.conname);
          END LOOP;
          ALTER TABLE invoices
            ADD CONSTRAINT fk_invoices_customer
            FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;
        END IF;

        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'invoice_payments') THEN
          FOR r IN (
            SELECT conname FROM pg_constraint 
            WHERE conrelid = 'invoice_payments'::regclass AND contype = 'f' AND confrelid = 'customers'::regclass
          ) LOOP
            EXECUTE 'ALTER TABLE invoice_payments DROP CONSTRAINT ' || quote_ident(r.conname);
          END LOOP;
          ALTER TABLE invoice_payments
            ADD CONSTRAINT fk_invoice_payments_customer
            FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;
        END IF;

        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'due_payments') THEN
          FOR r IN (
            SELECT conname FROM pg_constraint 
            WHERE conrelid = 'due_payments'::regclass AND contype = 'f' AND confrelid = 'customers'::regclass
          ) LOOP
            EXECUTE 'ALTER TABLE due_payments DROP CONSTRAINT ' || quote_ident(r.conname);
          END LOOP;
          ALTER TABLE due_payments
            ADD CONSTRAINT fk_due_payments_customer
            FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;
        END IF;
      END $$;

-- ===========================================================================
-- Credit notes
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 4. Register Code Sequence 'CN-' (CN-00001 style) for all organizations
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    r RECORD;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_upsert_org_code_sequence') THEN
        FOR r IN SELECT organization_id FROM organizations LOOP
            PERFORM fn_upsert_org_code_sequence(r.organization_id, 'credit_notes', 'CN-');
        END LOOP;
    END IF;
END $$;

-- ===========================================================================
-- Customer refunds
-- ===========================================================================

DO $$
DECLARE
    r RECORD;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_upsert_org_code_sequence') THEN
        FOR r IN SELECT organization_id FROM organizations LOOP
            PERFORM fn_upsert_org_code_sequence(r.organization_id, 'customer_refunds', 'RFD-');
        END LOOP;
    END IF;
END $$;

-- ===========================================================================
-- Organization invoice settings
-- ===========================================================================

ALTER TABLE organization_invoice_settings ADD COLUMN IF NOT EXISTS sales_template_name VARCHAR(64) NOT NULL DEFAULT 'professional-corporate';

ALTER TABLE organization_invoice_settings ADD COLUMN IF NOT EXISTS quotation_template_name VARCHAR(64) NOT NULL DEFAULT 'professional-corporate';

ALTER TABLE organization_invoice_settings ADD COLUMN IF NOT EXISTS purchase_template_name VARCHAR(64) NOT NULL DEFAULT 'professional-corporate';

ALTER TABLE organization_invoice_settings ADD COLUMN IF NOT EXISTS service_template_name VARCHAR(64) NOT NULL DEFAULT 'service-classic';

-- ===========================================================================
-- Service request work queue
-- ===========================================================================

-- ===========================================================================
-- Service Calls Work-Queue & Payment Settlement Schema
-- Module: Customer Service Requests (Service 360 ERP)
-- ===========================================================================

ALTER TABLE customer_service_requests
    ADD COLUMN IF NOT EXISTS payment_status VARCHAR(30) NOT NULL DEFAULT 'not_applicable',
    ADD COLUMN IF NOT EXISTS collected_at BIGINT,
    ADD COLUMN IF NOT EXISTS settled_at BIGINT,
    ADD COLUMN IF NOT EXISTS received_by VARCHAR(150),
    ADD COLUMN IF NOT EXISTS received_by_id UUID,
    ADD COLUMN IF NOT EXISTS cancelled_by VARCHAR(150),
    ADD COLUMN IF NOT EXISTS cancelled_by_id UUID,
    ADD COLUMN IF NOT EXISTS started_at BIGINT,
    ADD COLUMN IF NOT EXISTS product_verified BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS barcode_verified BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS barcode_verification_method VARCHAR(30),
    ADD COLUMN IF NOT EXISTS verified_serial_code VARCHAR(120),
    ADD COLUMN IF NOT EXISTS barcode_verified_at BIGINT;

ALTER TABLE customer_warranty_services
    ADD COLUMN IF NOT EXISTS service_request_id UUID,
    ADD COLUMN IF NOT EXISTS invoice_id UUID,
    ADD COLUMN IF NOT EXISTS invoice_number VARCHAR(100);

ALTER TABLE amc_service_visits
    ADD COLUMN IF NOT EXISTS service_request_id UUID,
    ADD COLUMN IF NOT EXISTS invoice_id UUID,
    ADD COLUMN IF NOT EXISTS invoice_number VARCHAR(100);

CREATE INDEX IF NOT EXISTS idx_csr_org_payment_status
    ON customer_service_requests (organization_id, payment_status)
    WHERE is_deleted = FALSE;

-- Idempotent backfill for existing Completed service calls where payment_status is still default
UPDATE customer_service_requests
SET payment_status = CASE
      WHEN COALESCE(customer_balance_due, 0) > 0 THEN 'customer_unpaid'
      WHEN COALESCE(customer_paid_amount, 0) > 0
       AND COALESCE(office_verified_cash, cash_handed_over, 0) < COALESCE(customer_paid_amount, 0)
        THEN 'with_technician'
      WHEN COALESCE(customer_paid_amount, 0) > 0 THEN 'settled'
      ELSE 'not_applicable'
    END
WHERE status = 'Completed'
  AND payment_status = 'not_applicable'
  AND (
    COALESCE(customer_balance_due, 0) > 0
    OR COALESCE(customer_paid_amount, 0) > 0
  );

-- ===========================================================================
-- Security roles and rbac
-- ===========================================================================

-- ===========================================================================
-- Micro-level UI & API Permission Catalog (Granular View / Create / Edit)
-- ===========================================================================
INSERT INTO permissions (code, name, description, module, created_date) VALUES
    -- Overview
    ('dashboard:view',            'View Dashboard',                    'Access main ERP dashboard KPIs and quick metrics',     'overview',   EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('summary:view',              'View Summary',                      'Access executive summary and operational overview',    'overview',   EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('notifications:view',        'View & Receive Notifications',      'Receive staff punch-in/out, service completion & support alerts', 'overview', EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Sales & CRM
    ('leads:view',                'View Leads & Funnel',               'Read CRM leads list, funnel, and lead details',        'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('leads:create',              'Create Leads & Bulk Upload',        'Add new leads and import leads via bulk upload',       'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('leads:edit',                'Edit Leads & Follow-ups',           'Update lead status, details, notes, and log follow-ups', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('leads:convert',             'Convert Leads to Customers',        'Convert qualified leads into customer accounts',       'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('customers:view',            'View Customers & Profiles',         'View customer directory, profiles, and guest lookups', 'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('customers:create',          'Create Customers',                  'Create new B2C/B2B customer profiles and add customer products', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('customers:edit',            'Edit Customers',                    'Edit existing customer profiles and customer products', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('quotations:view',           'View Quotations',                   'View sales quotations and line-item proposals',        'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('quotations:create',         'Create Quotations',                 'Draft and share new customer quotations',              'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('quotations:edit',           'Edit Quotations',                   'Modify existing quotations and prices',                'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('quotations:approve_discount','Approve Quotation Discounts',      'Authorize custom discounts above baseline limits',     'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('sales:view',                'View Sales Orders',                 'View sales order list and order statuses',             'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('sales:create',              'Create Sales Orders',               'Create new customer sales orders',                     'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('sales:edit',                'Edit Sales Orders',                 'Modify existing sales orders',                         'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('referrals:view',            'View Referrals & Commissions',      'View referral partners and commission summaries',      'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('referrals:create',          'Create Referrals',                  'Create referral partner records',                      'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('referrals:edit',            'Edit Referrals',                    'Modify referral partner records and record payouts',   'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Operations
    ('inventory:view',            'View Inventory & Stock',            'Check product and spare part stock levels',            'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('inventory:create',          'Create Inventory Items',            'Add new products and spare parts to inventory',        'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('inventory:edit',            'Edit Inventory Items',              'Edit existing products, spares, and adjust stock levels', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('inventory:view_cost',       'View Cost Price & Margins',         'View and edit product/spare cost prices, margins, and inventory value at cost', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:view',             'View Service Calls & Parts Tracker','Read service requests, work queue, service list, and parts tracker','operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:create',           'Create Service Requests',           'Book new installation, maintenance, or repair calls',  'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:edit',             'Edit Service Calls',                'Edit existing service requests and closures',          'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:approve',          'Approve Completed Services',        'Verify & approve or reject pending service closures and settlements', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:assign',           'Dispatch Techs, Calendar & Routes', 'Assign technicians, manage calendar and route plans',  'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:close',            'Execute & Close Service Calls',     'Complete assigned calls, checklists, and closures',    'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Contracts
    ('amc:view',                  'View AMC Contracts',                'View active and expired AMC contracts',                'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('amc:create',                'Create AMC Contracts',              'Enroll new AMC agreements',                            'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('amc:edit',                  'Edit AMC Contracts',                'Modify and renew existing AMC agreements',             'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('warranty:view',             'View Warranties',                   'Check product and spare part warranty coverage',       'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('complaints:view',           'View Complaints',                   'View customer complaints and SLA status',              'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('complaints:create',         'Create Complaints',                 'Raise new customer complaint tickets',                 'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('complaints:edit',           'Edit Complaints',                   'Update and resolve existing complaint tickets',        'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Finance
    ('billing:view',              'View Invoices & Credit Notes',      'View tax invoices and credit notes',                   'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('billing:create',            'Create Invoices & Credit Notes',    'Generate new GST invoices and credit notes',           'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('billing:edit',              'Edit Invoices & Sales Returns',     'Modify existing invoices and process sales returns',   'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('payments:view',             'View Payments, Dues & EMI',         'Read-only access to payments ledger, due payments, and EMI schedules', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('payments:collect',          'Collect Payments & Settlements',    'Record customer payments and staff cash handovers',    'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('payments:refund',           'Issue Refunds',                     'Process cancellation refunds and settlements',         'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('expenses:view',             'View Expenses',                     'View staff and business expense claims',               'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('expenses:create',           'Create Expenses',                   'Submit new expense claims',                            'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('expenses:edit',             'Edit Expenses',                     'Modify existing expense claims',                       'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('expenses:approve',          'Approve Staff Expense Claims',      'Approve or reject submitted expense claims',           'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('purchase:view',             'View Purchases & Suppliers',        'View purchase orders, suppliers, and request orders',  'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('purchase:create',           'Create Purchase Orders',            'Create new supplier purchase orders and drafts',       'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('purchase:edit',             'Edit Purchase Orders',              'Modify purchase orders and manage suppliers',          'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Admin
    ('staff:view',                'View Staff List & Performance',     'View staff directory, attendance, and performance',    'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('staff:create',              'Create Staff Members',              'Onboard new staff profiles',                           'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('staff:edit',                'Edit Staff Members',                'Update staff profiles, salaries, targets, and leaves', 'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('staff:change_password',     'Change Staff Portal Password',      'Change or reset Staff Portal login passwords',         'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('staff_spares:manage',       'Staff Spare Parts Handling',        'Access Staff Spare Parts Handling menu, assign spare parts to field staff, record returns, and view stock reports & movement history', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('masters:view',              'View System Masters',               'View master tables and lookup values',                 'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('masters:create',            'Create Master Records',             'Add new master entries (zones, categories, taxes, etc.)', 'admin',   EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('masters:edit',              'Edit Master Records',               'Modify existing master entries',                       'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('reports:view',              'View GST & Financial Reports',      'Access GST filings and business reports',              'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('reports:export',            'Export Reports to CSV',             'Download filtered report data as CSV files',           'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('audit:view',                'View Audit Trails & Invoice Audits','Access the global Audit Trail and per-invoice Audit History popups (requires at least one Edit permission)', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('settings:manage',           'Modify ERP & Invoice Settings',     'Configure organization, tax, and invoice settings',    'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Users & Roles
    ('users:view',                'View Users & Roles',                'View registered system users and role assignments',    'users',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('users:create',              'Create Users',                      'Create new ERP login accounts',                        'users',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('users:edit',                'Edit Users',                        'Modify user accounts, role assignments, status & reset passwords', 'users', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('roles:manage',              'Manage Security Roles & Permissions','Create custom security roles and edit permissions',   'roles',      EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    module = EXCLUDED.module;

-- Migrate legacy combined *:manage / inventory:adjust role grants to granular :create / :edit keys
INSERT INTO security_role_permissions (security_role_id, permission_id)
SELECT DISTINCT srp.security_role_id, target.permission_id
FROM security_role_permissions srp
JOIN permissions legacy ON legacy.permission_id = srp.permission_id
JOIN (VALUES
    ('customers:manage',  'customers:create'),
    ('customers:manage',  'customers:edit'),
    ('referrals:manage',  'referrals:create'),
    ('referrals:manage',  'referrals:edit'),
    ('inventory:adjust',  'inventory:edit'),
    ('amc:manage',        'amc:create'),
    ('amc:manage',        'amc:edit'),
    ('complaints:manage', 'complaints:create'),
    ('complaints:manage', 'complaints:edit'),
    ('purchase:manage',   'purchase:create'),
    ('purchase:manage',   'purchase:edit'),
    ('staff:manage',      'staff:create'),
    ('staff:manage',      'staff:edit'),
    ('masters:manage',    'masters:create'),
    ('masters:manage',    'masters:edit'),
    ('users:manage',      'users:create'),
    ('users:manage',      'users:edit')
) AS map(old_code, new_code) ON map.old_code = legacy.code
JOIN permissions target ON target.code = map.new_code
ON CONFLICT DO NOTHING;

DELETE FROM permissions
WHERE code IN (
    'customers:manage', 'referrals:manage', 'inventory:adjust',
    'amc:manage', 'complaints:manage', 'purchase:manage',
    'staff:manage', 'masters:manage', 'users:manage',
    'users:read', 'users:update', 'users:delete',
    'roles:create', 'roles:read', 'roles:update', 'roles:delete'
);

-- ===========================================================================
-- Idempotent Stored Procedure: Seed 6 Permanent Security Roles per Org
-- ===========================================================================
CREATE OR REPLACE PROCEDURE sp_seed_organization_security_roles(p_organization_id UUID)
LANGUAGE plpgsql
AS $$
DECLARE
    v_now BIGINT := EXTRACT(EPOCH FROM NOW())::BIGINT;
    v_admin_id UUID;
    v_branch_mgr_id UUID;
    v_sales_exec_id UUID;
    v_tech_id UUID;
    v_accounts_id UUID;
    v_support_id UUID;
BEGIN
    -- 1. Administrator
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'ADMINISTRATOR', 'Administrator', 'Unrestricted master access to all ERP modules, branch configuration, settings, and staff audit trails.', '#EF4444', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_admin_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'ADMINISTRATOR';

    -- 2. Branch Manager
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'BRANCH_MANAGER', 'Branch Manager', 'End-to-end branch supervisor. Manages local inventory stock level adjustments, service dispatches, and invoicing.', '#3B82F6', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_branch_mgr_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'BRANCH_MANAGER';

    -- 3. Sales Executive
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'SALES_EXECUTIVE', 'Sales Executive', 'Standard CRM lead capture pipeline, quotation generation, and converting leads to accounts.', '#10B981', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_sales_exec_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'SALES_EXECUTIVE';

    -- 4. Service Technician
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'SERVICE_TECHNICIAN', 'Service Technician', 'Workforce field app logins. View assigned installations, upload service checklist reports, and check parts availability.', '#F59E0B', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_tech_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'SERVICE_TECHNICIAN';

    -- 5. Accounts
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'ACCOUNTS', 'Accounts', 'Core billing audits, payment approvals, tracking business expenses, and compiling tax invoices.', '#8B5CF6', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_accounts_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'ACCOUNTS';

    -- 6. Support Agent
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'SUPPORT_AGENT', 'Support Agent', 'Customer service desk logins. Handle client complaints, schedule preventive visits, and check AMC coverage.', '#EC4899', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_support_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'SUPPORT_AGENT';

    -- Seed default permissions only if the role currently has none (preserves admin customizations)
    IF v_admin_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_admin_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_admin_id, permission_id FROM permissions
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_branch_mgr_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_branch_mgr_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_branch_mgr_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view', 'summary:view', 'notifications:view',
            'leads:view', 'leads:create', 'leads:edit', 'leads:convert',
            'customers:view', 'customers:create', 'customers:edit',
            'quotations:view', 'quotations:create', 'quotations:edit', 'quotations:approve_discount',
            'sales:view', 'sales:create', 'sales:edit',
            'referrals:view', 'referrals:create', 'referrals:edit',
            'inventory:view', 'inventory:create', 'inventory:edit', 'inventory:view_cost',
            'services:view', 'services:create', 'services:edit', 'services:approve', 'services:assign', 'services:close',
            'amc:view', 'amc:create', 'amc:edit', 'warranty:view',
            'complaints:view', 'complaints:create', 'complaints:edit',
            'billing:view', 'billing:create', 'billing:edit',
            'payments:view', 'payments:collect',
            'expenses:view', 'expenses:create', 'expenses:edit', 'expenses:approve',
            'purchase:view', 'purchase:create', 'purchase:edit',
            'staff:view', 'staff:create', 'staff:edit', 'staff:change_password',
            'users:view', 'reports:view', 'audit:view'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_sales_exec_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_sales_exec_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_sales_exec_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view', 'summary:view',
            'leads:view', 'leads:create', 'leads:edit', 'leads:convert',
            'customers:view', 'customers:create', 'customers:edit',
            'quotations:view', 'quotations:create', 'quotations:edit',
            'sales:view', 'sales:create', 'sales:edit',
            'referrals:view', 'inventory:view', 'amc:view', 'warranty:view'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_tech_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_tech_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_tech_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view',
            'customers:view', 'inventory:view',
            'services:view', 'services:close',
            'amc:view', 'warranty:view', 'complaints:view', 'expenses:view'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_accounts_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_accounts_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_accounts_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view', 'summary:view',
            'customers:view', 'sales:view', 'quotations:view',
            'billing:view', 'billing:create', 'billing:edit',
            'payments:view', 'payments:collect', 'payments:refund',
            'expenses:view', 'expenses:create', 'expenses:edit', 'expenses:approve',
            'purchase:view', 'purchase:create', 'purchase:edit',
            'reports:view', 'audit:view'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_support_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_support_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_support_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view',
            'leads:view', 'customers:view',
            'services:view', 'services:create', 'services:assign',
            'amc:view', 'warranty:view', 'complaints:view', 'complaints:create', 'complaints:edit'
        )
        ON CONFLICT DO NOTHING;
    END IF;
END;
$$;

-- Backfill existing organizations and users
DO $$
DECLARE
    v_org RECORD;
BEGIN
    FOR v_org IN SELECT organization_id FROM organizations LOOP
        CALL sp_seed_organization_security_roles(v_org.organization_id);
    END LOOP;

    -- Backfill system admin users only (never escalate legacy staff to ADMINISTRATOR)
    UPDATE users u
    SET security_role_id = sr.security_role_id
    FROM security_roles sr
    JOIN roles r ON r.organization_id = sr.organization_id
    WHERE sr.organization_id = u.organization_id
      AND sr.code = 'ADMINISTRATOR'
      AND sr.is_active = TRUE
      AND u.role_id = r.role_id
      AND u.security_role_id IS NULL
      AND u.staff_member_id IS NULL
      AND (r.is_system = TRUE OR UPPER(TRIM(r.name)) IN ('ADMIN', 'ADMINISTRATOR'));

    -- Map matching legacy non-system role names to their corresponding seeded security role (non-staff ERP users only)
    UPDATE users u
    SET security_role_id = sr.security_role_id
    FROM roles r
    JOIN security_roles sr ON sr.organization_id = r.organization_id
    WHERE u.role_id = r.role_id
      AND u.organization_id = sr.organization_id
      AND sr.is_active = TRUE
      AND u.security_role_id IS NULL
      AND u.staff_member_id IS NULL
      AND (
        (LOWER(TRIM(r.name)) = 'branch manager' AND sr.code = 'BRANCH_MANAGER') OR
        (LOWER(TRIM(r.name)) = 'sales executive' AND sr.code = 'SALES_EXECUTIVE') OR
        (LOWER(TRIM(r.name)) = 'service technician' AND sr.code = 'SERVICE_TECHNICIAN') OR
        (LOWER(TRIM(r.name)) = 'accounts' AND sr.code = 'ACCOUNTS') OR
        (LOWER(TRIM(r.name)) = 'support agent' AND sr.code = 'SUPPORT_AGENT')
      );

    -- Ensure existing Administrator & Branch Manager roles receive summary:view
    INSERT INTO security_role_permissions (security_role_id, permission_id)
    SELECT sr.security_role_id, p.permission_id
    FROM security_roles sr
    JOIN permissions p ON p.code = 'summary:view'
    WHERE sr.code IN ('ADMINISTRATOR', 'BRANCH_MANAGER', 'ACCOUNTS')
    ON CONFLICT DO NOTHING;
END $$;

-- ===========================================================================
-- Public enquiries
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public_enquiries (
    enquiry_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    enquiry_type      VARCHAR(30)  NOT NULL,
    full_name         VARCHAR(200) NOT NULL,
    organization_name VARCHAR(255),
    email             VARCHAR(255) NOT NULL,
    phone             VARCHAR(30),
    industry          VARCHAR(100),
    team_size         VARCHAR(50),
    subject           VARCHAR(255),
    message           TEXT,
    status            VARCHAR(30)  NOT NULL DEFAULT 'New',
    superadmin_notes  TEXT,
    created_date      BIGINT       NOT NULL
);

ALTER TABLE public_enquiries ADD COLUMN IF NOT EXISTS status VARCHAR(30) NOT NULL DEFAULT 'New';

ALTER TABLE public_enquiries ADD COLUMN IF NOT EXISTS superadmin_notes TEXT;

CREATE INDEX IF NOT EXISTS idx_public_enquiries_created_date
    ON public_enquiries (created_date DESC);

-- ===========================================================================
-- Staff portal and payroll
-- ===========================================================================

ALTER TABLE customer_service_requests
  ADD COLUMN IF NOT EXISTS agent_feedback_type VARCHAR(30),
  ADD COLUMN IF NOT EXISTS agent_feedback_note TEXT,
  ADD COLUMN IF NOT EXISTS agent_requested_date VARCHAR(30),
  ADD COLUMN IF NOT EXISTS agent_feedback_at BIGINT,
  ADD COLUMN IF NOT EXISTS agent_feedback_by UUID;

-- ===========================================================================
-- Superadmin notifications
-- ===========================================================================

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

-- ===========================================================================
-- Support tickets
-- ===========================================================================

CREATE TABLE IF NOT EXISTS support_tickets (
    ticket_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_number          VARCHAR(30)  NOT NULL,
    organization_id        UUID         NOT NULL,
    organization_name      VARCHAR(255),
    submitted_by_user_id   UUID         NOT NULL,
    submitted_by_name      VARCHAR(255) NOT NULL,
    submitted_by_email     VARCHAR(255),
    submitted_by_phone     VARCHAR(30),
    portal_source          VARCHAR(20)  NOT NULL DEFAULT 'admin',
    category               VARCHAR(60)  NOT NULL,
    module_name            VARCHAR(80)  NOT NULL DEFAULT 'General',
    priority               VARCHAR(20)  NOT NULL DEFAULT 'Medium',
    subject                VARCHAR(255) NOT NULL,
    description            TEXT         NOT NULL,
    image_url              TEXT,
    status                 VARCHAR(30)  NOT NULL DEFAULT 'Open',
    superadmin_notes       TEXT,
    resolved_at            BIGINT,
    created_date           BIGINT       NOT NULL,
    updated_date           BIGINT       NOT NULL
);

ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS image_url TEXT;

CREATE INDEX IF NOT EXISTS idx_support_tickets_org_created
    ON support_tickets (organization_id, created_date DESC);

CREATE INDEX IF NOT EXISTS idx_support_tickets_status_created
    ON support_tickets (status, created_date DESC);

-- ===========================================================================
-- Admin notifications
-- ===========================================================================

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

-- ===========================================================================
-- Push notifications
-- ===========================================================================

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

-- ===========================================================================
-- Organization usage monitoring
-- ===========================================================================

-- ===========================================================================
-- Platform Super Admin — Organization Usage, Storage, Activity & Limits
-- ===========================================================================

CREATE TABLE IF NOT EXISTS organization_usage_snapshots (
    organization_id         UUID PRIMARY KEY REFERENCES organizations(organization_id) ON DELETE CASCADE,
    total_users             INTEGER NOT NULL DEFAULT 0,
    active_users            INTEGER NOT NULL DEFAULT 0,
    disabled_users          INTEGER NOT NULL DEFAULT 0,
    total_customers         INTEGER NOT NULL DEFAULT 0,
    total_leads             INTEGER NOT NULL DEFAULT 0,
    total_products          INTEGER NOT NULL DEFAULT 0,
    total_inventory_records INTEGER NOT NULL DEFAULT 0,
    total_invoices          INTEGER NOT NULL DEFAULT 0,
    total_quotations        INTEGER NOT NULL DEFAULT 0,
    total_service_requests  INTEGER NOT NULL DEFAULT 0,
    database_size_bytes     BIGINT  NOT NULL DEFAULT 0,
    customer_db_bytes       BIGINT  NOT NULL DEFAULT 0,
    invoice_db_bytes        BIGINT  NOT NULL DEFAULT 0,
    product_db_bytes        BIGINT  NOT NULL DEFAULT 0,
    service_db_bytes        BIGINT  NOT NULL DEFAULT 0,
    other_db_bytes          BIGINT  NOT NULL DEFAULT 0,
    file_storage_bytes      BIGINT  NOT NULL DEFAULT 0,
    file_count              INTEGER NOT NULL DEFAULT 0,
    calculated_at           BIGINT  NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_org_usage_snapshots_db_bytes
    ON organization_usage_snapshots (database_size_bytes DESC);

CREATE INDEX IF NOT EXISTS idx_org_usage_snapshots_file_bytes
    ON organization_usage_snapshots (file_storage_bytes DESC);

CREATE TABLE IF NOT EXISTS organization_storage_breakdown (
    storage_breakdown_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID         NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
    storage_category     VARCHAR(64)  NOT NULL,
    file_count           INTEGER      NOT NULL DEFAULT 0,
    storage_size_bytes   BIGINT       NOT NULL DEFAULT 0,
    calculated_at        BIGINT       NOT NULL,
    UNIQUE (organization_id, storage_category)
);

CREATE INDEX IF NOT EXISTS idx_org_storage_breakdown_org
    ON organization_storage_breakdown (organization_id, storage_size_bytes DESC);

CREATE TABLE IF NOT EXISTS organization_activity_logs (
    activity_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID         NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
    user_id         UUID,
    actor_name      VARCHAR(255),
    activity_type   VARCHAR(64)  NOT NULL,
    description     TEXT         NOT NULL,
    reference_id    VARCHAR(120),
    created_at      BIGINT       NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_org_activity_logs_org_created
    ON organization_activity_logs (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_org_activity_logs_user_created
    ON organization_activity_logs (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_org_activity_logs_type_created
    ON organization_activity_logs (activity_type, created_at DESC);

CREATE TABLE IF NOT EXISTS organization_usage_limits (
    organization_id        UUID PRIMARY KEY REFERENCES organizations(organization_id) ON DELETE CASCADE,
    max_users              INTEGER,
    max_customers          INTEGER,
    max_invoices           INTEGER,
    max_database_bytes     BIGINT,
    max_file_storage_bytes BIGINT,
    enforce_limits         BOOLEAN NOT NULL DEFAULT FALSE,
    updated_by             UUID,
    updated_at             BIGINT  NOT NULL
);

-- ===========================================================================
-- Audit logs
-- ===========================================================================

-- ===========================================================================
-- Audit Logs (Organization-scoped activity, login/logout, edit diff trail)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS audit_logs (
    audit_log_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID         NOT NULL,
    actor_user_id   UUID,
    actor_name      VARCHAR(150) NOT NULL,
    actor_role      VARCHAR(100),
    staff_id        UUID,
    module          VARCHAR(60)  NOT NULL,
    action          VARCHAR(40)  NOT NULL,
    entity_type     VARCHAR(60)  NOT NULL,
    entity_id       VARCHAR(120),
    entity_label    VARCHAR(255),
    description     TEXT         NOT NULL,
    severity        VARCHAR(20)  NOT NULL DEFAULT 'info',
    status          VARCHAR(20)  NOT NULL DEFAULT 'Success',
    old_value       JSONB,
    new_value       JSONB,
    ip_address      VARCHAR(64),
    user_agent      VARCHAR(255),
    created_date    BIGINT       NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created
    ON audit_logs (organization_id, created_date DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_module_action
    ON audit_logs (organization_id, module, action);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_actor
    ON audit_logs (organization_id, actor_user_id);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_entity
    ON audit_logs (organization_id, entity_type, entity_id, created_date DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_staff
    ON audit_logs (organization_id, staff_id, created_date DESC);

-- ===========================================================================
-- Staff spares handling columns
-- ===========================================================================

-- Extend existing staff_spare_transfers ledger with return condition & idempotency key
ALTER TABLE staff_spare_transfers
  ADD COLUMN IF NOT EXISTS condition VARCHAR(20) DEFAULT 'Good';

ALTER TABLE staff_spare_transfers
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(120);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'staff_spare_transfers'::regclass
      AND conname = 'chk_sst_condition'
  ) THEN
    ALTER TABLE staff_spare_transfers
      ADD CONSTRAINT chk_sst_condition
      CHECK (condition IS NULL OR condition IN ('Good', 'Damaged', 'Defective', 'Scrap'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_sst_org_idempotency
  ON staff_spare_transfers (organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ===========================================================================
-- Spare parts category id
-- ===========================================================================

-- Add category_id to spare_parts (nullable for existing rows; required by API on new creates)
ALTER TABLE spare_parts
  ADD COLUMN IF NOT EXISTS category_id UUID NULL
  REFERENCES product_categories (product_category_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_spare_parts_category
  ON spare_parts (organization_id, category_id)
  WHERE category_id IS NOT NULL;

-- ===========================================================================
-- Customer products category id
-- ===========================================================================

-- Add nullable category_id column to customer_products for manually registered existing products
ALTER TABLE customer_products
  ADD COLUMN IF NOT EXISTS category_id UUID NULL;

-- Ensure FK constraint exists on both fresh and existing databases without duplicating it
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_customer_products_category'
      AND conrelid = 'customer_products'::regclass
  ) THEN
    ALTER TABLE customer_products
      ADD CONSTRAINT fk_customer_products_category
      FOREIGN KEY (category_id)
      REFERENCES product_categories (product_category_id)
      ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_customer_products_category
  ON customer_products (organization_id, category_id)
  WHERE category_id IS NOT NULL;

-- ===========================================================================
-- Customer service requests additional charges
-- ===========================================================================

-- Add additional_charges JSONB column to customer_service_requests
-- Stores dynamic extra charge items added during service completion / office closure:
-- [{ "label": "Extra Pipe Fitting", "amount": 300 }]
ALTER TABLE customer_service_requests
  ADD COLUMN IF NOT EXISTS additional_charges JSONB NOT NULL DEFAULT '[]'::jsonb;

-- ===========================================================================
-- Customer service requests billing breakdown
-- ===========================================================================

-- Persist exact itemized billing breakdown on customer_service_requests
-- Eliminates subtraction guessing across Invoices, Edit Closure, Office Approval, and Staff Portal.
ALTER TABLE customer_service_requests
  ADD COLUMN IF NOT EXISTS labour_fee NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_mode VARCHAR(20) NOT NULL DEFAULT 'included',
  ADD COLUMN IF NOT EXISTS is_full_coverage BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS coverage_waiver_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;

-- ===========================================================================
-- Customer service requests verification notes
-- ===========================================================================

-- Persist office approval verification notes on customer_service_requests
-- so they display in Work Completed details even when there is no cash shortfall.
ALTER TABLE customer_service_requests
  ADD COLUMN IF NOT EXISTS verification_notes TEXT;

-- ===========================================================================
-- Service reporting schema readiness
-- ===========================================================================

-- ===========================================================================
-- Service Reporting & Spare Part Tax/Coverage Snapshot Schema Readiness
-- Enables fast SQL GROUP BY reporting across:
--   • Product-category-wise Service Calls & Payments (Existing + Guest)
--   • AMC vs Warranty vs Paid call counts & free worth given
--   • Covered vs chargeable spare parts & GST snapshots
-- ===========================================================================

-- 1. First-class product category on customer_service_requests (eliminates Guest regex parsing)
ALTER TABLE customer_service_requests
  ADD COLUMN IF NOT EXISTS product_category_id UUID NULL
    REFERENCES product_categories (product_category_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_csr_org_category_type_date
  ON customer_service_requests (organization_id, product_category_id, service_type, scheduled_date)
  WHERE is_deleted = FALSE;

-- 2. Structured coverage & tax snapshot on customer_spare_parts (eliminates free-text parsing)
ALTER TABLE customer_spare_parts
  ADD COLUMN IF NOT EXISTS is_covered BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS coverage_type VARCHAR(30) NULL,
  ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(20) NULL;

CREATE INDEX IF NOT EXISTS idx_csp_org_sr_covered
  ON customer_spare_parts (organization_id, service_request_id, is_covered)
  WHERE is_deleted = FALSE;

-- ===========================================================================
-- Reports category stream readiness
-- ===========================================================================

-- ===========================================================================
-- Product Category, Revenue Stream & Day-Wise Reporting Schema Readiness
-- (Option A + Safe Independent Historical Backfill)
--
-- Canonical revenue_stream values:
--   'service' | 'product_sale' | 'spare_part' | 'amc' | 'warranty' | 'mixed'
-- ===========================================================================

-- 1. Line-level category snapshot on sales_order_items (handles mixed multi-category sales)
ALTER TABLE sales_order_items
  ADD COLUMN IF NOT EXISTS product_category_id UUID NULL
    REFERENCES product_categories (product_category_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_soi_org_category_type
  ON sales_order_items (organization_id, product_category_id, item_type);

-- 2. Stream, category & service_type snapshot on invoices (fast 1-join day-wise & stream reports)
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS revenue_stream VARCHAR(30) NULL,
  ADD COLUMN IF NOT EXISTS product_category_id UUID NULL
    REFERENCES product_categories (product_category_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS service_type VARCHAR(30) NULL;

CREATE INDEX IF NOT EXISTS idx_invoices_org_stream_cat_date
  ON invoices (organization_id, revenue_stream, product_category_id, invoice_date DESC)
  WHERE is_deleted = FALSE;

-- 3. Stream & category snapshot on due_payments (instant category-wise due counts & aging)
ALTER TABLE due_payments
  ADD COLUMN IF NOT EXISTS revenue_stream VARCHAR(30) NULL,
  ADD COLUMN IF NOT EXISTS product_category_id UUID NULL
    REFERENCES product_categories (product_category_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_due_payments_org_cat_status_due
  ON due_payments (organization_id, product_category_id, status, due_date)
  WHERE is_deleted = FALSE;

-- ===========================================================================
-- Safe Idempotent Historical Backfill
-- Each step is isolated so a backfill error never rolls back the ALTER TABLEs above.
-- ===========================================================================
DO $$
BEGIN
  -- A. Backfill sales_order_items.product_category_id from products / spare_parts
  BEGIN
    UPDATE sales_order_items soi
    SET product_category_id = p.category_id
    FROM products p
    WHERE soi.product_category_id IS NULL
      AND soi.product_id IS NOT NULL
      AND p.product_id = soi.product_id
      AND p.organization_id = soi.organization_id
      AND p.category_id IS NOT NULL;

    UPDATE sales_order_items soi
    SET product_category_id = sp.category_id
    FROM spare_parts sp
    WHERE soi.product_category_id IS NULL
      AND soi.spare_part_id IS NOT NULL
      AND sp.spare_part_id = soi.spare_part_id
      AND sp.organization_id = soi.organization_id
      AND sp.category_id IS NOT NULL;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Backfill A (sales_order_items.product_category_id) skipped: %', SQLERRM;
  END;

  -- B. Backfill customer_service_requests.product_category_id from customer_products / products
  BEGIN
    UPDATE customer_service_requests csr
    SET product_category_id = COALESCE(cp.category_id, p.category_id)
    FROM customer_products cp
    LEFT JOIN products p ON p.product_id = cp.product_id AND p.organization_id = cp.organization_id
    WHERE csr.product_category_id IS NULL
      AND csr.customer_product_id IS NOT NULL
      AND cp.customer_product_id = csr.customer_product_id
      AND cp.organization_id = csr.organization_id
      AND COALESCE(cp.category_id, p.category_id) IS NOT NULL;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Backfill B (customer_service_requests.product_category_id) skipped: %', SQLERRM;
  END;

  -- C. Backfill service invoices (revenue_stream, product_category_id, service_type)
  BEGIN
    UPDATE invoices inv
    SET revenue_stream = 'service',
        product_category_id = COALESCE(inv.product_category_id, csr.product_category_id),
        service_type = COALESCE(inv.service_type, csr.service_type)
    FROM customer_service_requests csr
    WHERE inv.source_type IN ('service_booking', 'service_closure', 'service_request')
      AND inv.source_id = csr.service_request_id::text
      AND inv.organization_id = csr.organization_id
      AND (inv.revenue_stream IS NULL OR inv.service_type IS NULL OR inv.product_category_id IS NULL);
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Backfill C (service invoices) skipped: %', SQLERRM;
  END;

  -- D. Backfill sales_order invoices using Option A (mixed if >1 item type or >1 category)
  BEGIN
    WITH so_rollup AS (
      SELECT
        soi.organization_id,
        soi.sales_order_id,
        COUNT(DISTINCT soi.item_type) AS type_count,
        MIN(soi.item_type) AS single_type,
        COUNT(DISTINCT soi.product_category_id) FILTER (WHERE soi.product_category_id IS NOT NULL) AS cat_count,
        MIN(soi.product_category_id::text) FILTER (WHERE soi.product_category_id IS NOT NULL)::uuid AS single_cat
      FROM sales_order_items soi
      GROUP BY soi.organization_id, soi.sales_order_id
    )
    UPDATE invoices inv
    SET revenue_stream = CASE
          WHEN r.cat_count > 1 OR r.type_count > 1 THEN 'mixed'
          WHEN r.single_type = 'product' THEN 'product_sale'
          WHEN r.single_type = 'spare_part' THEN 'spare_part'
          WHEN r.single_type = 'service' THEN 'service'
          ELSE 'mixed'
        END,
        product_category_id = CASE
          WHEN r.cat_count = 1 THEN r.single_cat
          ELSE NULL
        END
    FROM sales_orders so
    JOIN so_rollup r
      ON r.organization_id = so.organization_id
     AND r.sales_order_id = so.sales_order_id
    WHERE inv.revenue_stream IS NULL
      AND inv.organization_id = so.organization_id
      AND inv.source_type IN ('sales_order', 'sales_billing', 'direct_sale')
      AND (inv.source_id = so.sales_order_id::text OR inv.invoice_number = so.code);
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Backfill D (sales_order invoices) skipped: %', SQLERRM;
  END;

  -- E. Backfill remaining AMC / Warranty / Service invoices by invoice_category
  BEGIN
    UPDATE invoices
    SET revenue_stream = CASE
          WHEN LOWER(COALESCE(invoice_category, '')) LIKE '%amc%' THEN 'amc'
          WHEN LOWER(COALESCE(invoice_category, '')) LIKE '%warranty%' THEN 'warranty'
          WHEN LOWER(COALESCE(invoice_category, '')) LIKE '%service%' THEN 'service'
          WHEN LOWER(COALESCE(invoice_category, '')) LIKE '%spare%' THEN 'spare_part'
          ELSE 'product_sale'
        END
    WHERE revenue_stream IS NULL;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Backfill E (remaining invoices) skipped: %', SQLERRM;
  END;

  -- F. Backfill due_payments from their linked invoices
  BEGIN
    UPDATE due_payments dp
    SET revenue_stream = COALESCE(dp.revenue_stream, inv.revenue_stream),
        product_category_id = COALESCE(dp.product_category_id, inv.product_category_id)
    FROM invoices inv
    WHERE dp.invoice_id = inv.invoice_id
      AND dp.organization_id = inv.organization_id
      AND (dp.revenue_stream IS NULL OR (dp.product_category_id IS NULL AND inv.product_category_id IS NOT NULL));
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Backfill F (due_payments) skipped: %', SQLERRM;
  END;
END $$;

-- ===========================================================================
-- Product categories tax id
-- ===========================================================================

-- Add optional default GST (tax_id) reference to product_categories
-- Mirrors hsn so selecting a category in Inventory Products or Spare Parts
-- auto-fills both HSN and GST (user can still override before saving).
ALTER TABLE product_categories
  ADD COLUMN IF NOT EXISTS tax_id UUID NULL
    REFERENCES taxes (tax_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_product_categories_tax
  ON product_categories (organization_id, tax_id);

-- ===========================================================================
-- Sales orders customer segment
-- ===========================================================================

-- Persist customer segment ('B2B' | 'B2C') on sales_orders so guest B2B
-- invoices without a customer profile or GSTIN still display the B2B tag.
ALTER TABLE sales_orders
  ADD COLUMN IF NOT EXISTS customer_segment VARCHAR(10);

-- ===========================================================================
-- Credit note advance invoice trace
-- ===========================================================================

-- Safe, idempotent migration for Credit Note & Advance Payment Invoice Trace
-- 1. Link direct refunds & later advance handover payouts back to the originating invoice
ALTER TABLE customer_refunds
  ADD COLUMN IF NOT EXISTS source_invoice_id UUID NULL
  REFERENCES invoices(invoice_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_customer_refunds_source_invoice
  ON customer_refunds (organization_id, source_invoice_id)
  WHERE source_invoice_id IS NOT NULL AND is_deleted = FALSE;

-- 2. Separate non-cash advance wallet credit applied during Billing / Add Product checkout
ALTER TABLE sales_orders
  ADD COLUMN IF NOT EXISTS advance_applied_amount NUMERIC(12,2) NOT NULL DEFAULT 0;

-- ===========================================================================
-- Credit note payments
-- ===========================================================================

-- Migration: Multi-installment Credit Note deposit payments + invoices.advance_applied_amount
-- Idempotent and safe to re-run on existing environments.

CREATE TABLE IF NOT EXISTS credit_note_payments (
  payment_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  credit_note_id UUID NOT NULL REFERENCES credit_notes(credit_note_id) ON DELETE CASCADE,
  receipt_number VARCHAR(50) NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  payment_mode_id UUID NULL,
  payment_mode VARCHAR(50) NOT NULL,
  reference_no VARCHAR(100) NULL,
  payment_date BIGINT NOT NULL,
  notes TEXT NULL,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID NULL,
  created_date BIGINT NOT NULL,
  updated_by UUID NULL,
  updated_date BIGINT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cnp_org_receipt
  ON credit_note_payments (organization_id, receipt_number);

CREATE INDEX IF NOT EXISTS idx_cnp_org_cn
  ON credit_note_payments (organization_id, credit_note_id)
  WHERE is_deleted = FALSE;

CREATE INDEX IF NOT EXISTS idx_cnp_org_date
  ON credit_note_payments (organization_id, payment_date DESC)
  WHERE is_deleted = FALSE;

-- One-time backfill for existing non-draft, non-cancelled credit notes with credit_amount > 0
-- so legacy records seamlessly appear with their initial deposit row.
-- Isolated in an exception block so backfill anomalies can never roll back DDL above.
DO $$
BEGIN
  INSERT INTO credit_note_payments (
    organization_id,
    credit_note_id,
    receipt_number,
    amount,
    payment_mode_id,
    payment_mode,
    reference_no,
    payment_date,
    notes,
    is_deleted,
    created_by,
    created_date,
    updated_by,
    updated_date
  )
  SELECT
    cn.organization_id,
    cn.credit_note_id,
    'CNP-' || cn.code,
    cn.credit_amount,
    cn.payment_mode_id,
    COALESCE(NULLIF(BTRIM(cn.payment_mode), ''), 'Cash'),
    cn.reference_no,
    CASE
      WHEN cn.issue_date IS NOT NULL AND (cn.issue_date % 86400) <> 0 THEN cn.issue_date
      ELSE COALESCE(cn.created_date, cn.issue_date, EXTRACT(EPOCH FROM NOW())::BIGINT)
    END,
    COALESCE(cn.notes, cn.reason, 'Initial deposit'),
    FALSE,
    cn.created_by,
    COALESCE(cn.created_date, EXTRACT(EPOCH FROM NOW())::BIGINT),
    cn.updated_by,
    COALESCE(cn.updated_date, cn.created_date, EXTRACT(EPOCH FROM NOW())::BIGINT)
  FROM credit_notes cn
  WHERE cn.is_deleted = FALSE
    AND cn.status NOT IN ('Draft', 'Cancelled')
    AND cn.credit_amount > 0
    AND NOT EXISTS (
      SELECT 1
      FROM credit_note_payments cnp
      WHERE cnp.organization_id = cn.organization_id
        AND cnp.credit_note_id = cn.credit_note_id
        AND cnp.is_deleted = FALSE
    )
  ON CONFLICT (organization_id, receipt_number) DO NOTHING;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'credit_note_payments backfill skipped: %', SQLERRM;
END $$;

-- Track customer advance / credit note amount applied directly on invoices
-- so balance_due excludes applied advance (no false due payment).
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS advance_applied_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;

-- ===========================================================================
-- Db hardening indexes and fks
-- ===========================================================================

-- ===========================================================================
-- Low-Severity DB Hardening: Tenant Indexes & Composite FK
-- 1. P3: Add missing organization_id indexes on sales_return_items & notification_preferences
-- 2. P4: Upgrade product_categories.tax_id FK to composite (organization_id, tax_id)
-- ===========================================================================

CREATE INDEX IF NOT EXISTS idx_sales_return_items_org
  ON sales_return_items (organization_id);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'notification_preferences'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_notification_preferences_org
      ON notification_preferences (organization_id);
  END IF;
END $$;

DO $$
DECLARE
  r RECORD;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_taxes_org_id'
  ) THEN
    FOR r IN (
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON c.conrelid = t.oid
      JOIN pg_class rt ON c.confrelid = rt.oid
      WHERE t.relname = 'product_categories'
        AND rt.relname = 'taxes'
        AND c.contype = 'f'
        AND array_length(c.conkey, 1) = 1
    ) LOOP
      EXECUTE format('ALTER TABLE product_categories DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'fk_product_categories_org_tax'
    ) THEN
      ALTER TABLE product_categories
        ADD CONSTRAINT fk_product_categories_org_tax
        FOREIGN KEY (organization_id, tax_id)
        REFERENCES taxes (organization_id, tax_id)
        ON DELETE SET NULL (tax_id);
    END IF;
  END IF;
END $$;

-- ===========================================================================
-- Expense for persons
-- ===========================================================================

-- ===========================================================================
-- Expenses For Master (Operations expense beneficiaries)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS expense_for_persons (
    expense_for_person_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID         NOT NULL,
    code                  VARCHAR(50)  NOT NULL,
    name                  VARCHAR(150) NOT NULL,
    phone                 VARCHAR(20),
    reason_category       VARCHAR(120),
    description           TEXT,
    display_order         INTEGER      NOT NULL DEFAULT 0,
    color                 VARCHAR(20),
    is_default            BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active             BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date          BIGINT       NOT NULL,
    updated_date          BIGINT       NOT NULL,
    created_by            UUID,
    updated_by            UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_efp_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_efp_org_id   UNIQUE (organization_id, expense_for_person_id),
    CONSTRAINT uq_efp_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_efp_org_name UNIQUE (organization_id, name),
    CONSTRAINT fk_efp_created_by FOREIGN KEY (created_by)
        REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT fk_efp_updated_by FOREIGN KEY (updated_by)
        REFERENCES users (user_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_efp_organization_id ON expense_for_persons (organization_id);

CREATE INDEX IF NOT EXISTS idx_efp_is_active       ON expense_for_persons (is_active);

-- Extend expenses table (backward-compatible nullable columns for Operations master / manual entry)
ALTER TABLE expenses
    ADD COLUMN IF NOT EXISTS expense_for_person_id UUID NULL REFERENCES expense_for_persons (expense_for_person_id) ON DELETE SET NULL;

ALTER TABLE expenses
    ADD COLUMN IF NOT EXISTS expense_for_person_name VARCHAR(150) NULL;

ALTER TABLE expenses
    ADD COLUMN IF NOT EXISTS expense_for_person_phone VARCHAR(20) NULL;

ALTER TABLE expenses
    ADD COLUMN IF NOT EXISTS expense_for_person_purpose VARCHAR(150) NULL;

CREATE INDEX IF NOT EXISTS idx_expenses_expense_for_person
    ON expenses (organization_id, expense_for_person_id)
    WHERE expense_for_person_id IS NOT NULL;

-- ===========================================================================
-- Migrate manual next service date
-- ===========================================================================

-- 3. Backfill last_completed_service_date from actual approved completed service requests
UPDATE customer_products cp
SET last_completed_service_date = sub.last_date
FROM (
  SELECT
    csr.customer_product_id,
    MAX(LEFT(COALESCE(csr.completed_date, csr.scheduled_date), 10)) AS last_date
  FROM customer_service_requests csr
  WHERE csr.is_deleted = FALSE
    AND csr.customer_product_id IS NOT NULL
    AND csr.status = 'Completed'
    AND COALESCE(csr.approval_status, 'approved') = 'approved'
    AND LOWER(TRIM(csr.service_category)) <> 'installation'
    AND COALESCE(csr.completed_date, csr.scheduled_date) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
  GROUP BY csr.customer_product_id
) sub
WHERE cp.customer_product_id = sub.customer_product_id
  AND cp.last_completed_service_date IS NULL;

-- 4. Backfill next_service_date only from reliable existing records:
--    (a) earliest open (Scheduled/Assigned/In Progress) service request
--    (b) otherwise explicit first_service_date if no later completed service exists
UPDATE customer_products cp
SET next_service_date = COALESCE(
  (
    SELECT LEFT(csr.scheduled_date, 10)
    FROM customer_service_requests csr
    WHERE csr.organization_id = cp.organization_id
      AND csr.customer_product_id = cp.customer_product_id
      AND csr.is_deleted = FALSE
      AND csr.status IN ('Scheduled', 'Assigned', 'In Progress')
      AND csr.scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
    ORDER BY LEFT(csr.scheduled_date, 10) ASC
    LIMIT 1
  ),
  CASE
    WHEN cp.first_service_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
         AND (cp.last_completed_service_date IS NULL OR cp.first_service_date > cp.last_completed_service_date)
    THEN LEFT(cp.first_service_date, 10)
    ELSE NULL
  END
)
WHERE cp.is_deleted = FALSE
  AND cp.next_service_date IS NULL;

-- 5. Archive unlinked auto-generated future scheduler rows (preserving all completed & linked rows)
UPDATE customer_warranty_services
SET is_deleted = TRUE,
    cancellation_reason = COALESCE(cancellation_reason, 'Retired auto-generated future scheduler card')
WHERE is_deleted = FALSE
  AND status IN ('Upcoming', 'Scheduled')
  AND service_request_id IS NULL;

UPDATE amc_service_visits
SET is_deleted = TRUE,
    cancellation_reason = COALESCE(cancellation_reason, 'Retired auto-generated future scheduler card')
WHERE is_deleted = FALSE
  AND status IN ('Upcoming', 'Scheduled')
  AND service_request_id IS NULL;

-- ===========================================================================
-- Staff referrals and quotation source
-- ===========================================================================

-- ===========================================================================
-- Staff Auto-Referrals, Quotation Referral Attribution & Follow-Ups Unique Index
-- Idempotent migration registered in src/config/db.ts initializeDatabase().
-- ===========================================================================

-- 1. Follow-ups unique partial index preventing duplicate links per lead_followup_id
CREATE UNIQUE INDEX IF NOT EXISTS uq_follow_ups_lead_followup
    ON follow_ups (lead_followup_id)
    WHERE lead_followup_id IS NOT NULL AND is_deleted = FALSE;

-- 2. Referrals <-> Staff Members link column and partial unique index
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS staff_member_id UUID;

CREATE UNIQUE INDEX IF NOT EXISTS uq_referrals_org_staff
    ON referrals (organization_id, staff_member_id)
    WHERE staff_member_id IS NOT NULL AND is_deleted = FALSE;

-- 3. Quotations referral attribution columns & index
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS source_type VARCHAR(20) NOT NULL DEFAULT 'lead_source';

ALTER TABLE quotations ADD COLUMN IF NOT EXISTS referral_id UUID;

ALTER TABLE quotations ALTER COLUMN lead_source_id DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_quotations_referral
    ON quotations (organization_id, referral_id)
    WHERE referral_id IS NOT NULL;

-- 4. Safe isolated backfill for legacy ms timestamps & missing follow_ups rows
DO $$
DECLARE
    rec RECORD;
    v_last_num INTEGER;
    v_code VARCHAR(50);
    v_now BIGINT := FLOOR(EXTRACT(EPOCH FROM NOW()))::BIGINT;
    v_channel VARCHAR(30);
    v_products TEXT;
BEGIN
    UPDATE lead_followups
    SET scheduled_at = FLOOR(scheduled_at / 1000)::BIGINT
    WHERE scheduled_at > 99999999999;

    UPDATE leads
    SET next_follow_up_at = FLOOR(next_follow_up_at / 1000)::BIGINT
    WHERE next_follow_up_at IS NOT NULL AND next_follow_up_at > 99999999999;

    UPDATE follow_ups
    SET scheduled_at = FLOOR(scheduled_at / 1000)::BIGINT
    WHERE scheduled_at > 99999999999;

    FOR rec IN
        SELECT
            lf.lead_followup_id, lf.organization_id, lf.lead_id,
            lf.follow_up_type_id, lf.scheduled_at, lf.status,
            lf.outcome_notes, lf.completed_at, lf.created_by,
            lf.created_date, lf.updated_date,
            l.customer_name, l.phone, l.address, l.initial_note, l.converted_customer_id
        FROM lead_followups lf
        JOIN leads l ON l.lead_id = lf.lead_id AND l.is_deleted = FALSE
        WHERE NOT EXISTS (
            SELECT 1 FROM follow_ups f
            WHERE f.lead_followup_id = lf.lead_followup_id AND f.is_deleted = FALSE
        )
        ORDER BY lf.organization_id, lf.created_date, lf.lead_followup_id
    LOOP
        INSERT INTO organization_code_sequences (
            organization_id, master_table, code_prefix, last_number, created_date, updated_date
        ) VALUES (
            rec.organization_id, 'follow_ups', 'FU', 0, v_now, v_now
        ) ON CONFLICT (organization_id, master_table) DO NOTHING;

        SELECT last_number INTO v_last_num
        FROM organization_code_sequences
        WHERE organization_id = rec.organization_id AND master_table = 'follow_ups'
        FOR UPDATE;

        v_last_num := COALESCE(v_last_num, 0) + 1;
        UPDATE organization_code_sequences
        SET last_number = v_last_num, updated_date = v_now
        WHERE organization_id = rec.organization_id AND master_table = 'follow_ups';
        v_code := 'FU' || LPAD(v_last_num::TEXT, 5, '0');

        SELECT CASE
            WHEN LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%whatsapp%' THEN 'WhatsApp'
            WHEN LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%email%'
              OR LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%mail%' THEN 'Email'
            WHEN LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%in-person%'
              OR LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%in person%'
              OR LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%visit%'
              OR LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%meeting%'
              OR LOWER(COALESCE(ft.name, '') || ' ' || COALESCE(ft.code, '')) LIKE '%demo%' THEN 'In-person'
            ELSE 'Call'
        END INTO v_channel
        FROM follow_up_types ft
        WHERE ft.follow_up_type_id = rec.follow_up_type_id;
        v_channel := COALESCE(v_channel, 'Call');

        SELECT STRING_AGG(
            CASE WHEN lp.quantity > 1 THEN p.name || ' x' || lp.quantity::TEXT ELSE p.name END,
            ', ' ORDER BY lp.created_date
        ) INTO v_products
        FROM lead_products lp
        JOIN products p ON p.product_id = lp.product_id
        WHERE lp.organization_id = rec.organization_id AND lp.lead_id = rec.lead_id;

        INSERT INTO follow_ups (
            organization_id, code, source_type, lead_id, lead_followup_id,
            customer_id, converted_lead_id, contact_name, phone, product_interest,
            address, channel, scheduled_at, status, notes, outcome, completed_at,
            is_deleted, created_by, updated_by, created_date, updated_date
        ) VALUES (
            rec.organization_id, v_code, 'lead', rec.lead_id, rec.lead_followup_id,
            rec.converted_customer_id, NULL, rec.customer_name, rec.phone,
            COALESCE(NULLIF(TRIM(v_products), ''), 'General Inquiry'),
            NULLIF(TRIM(rec.address), ''), v_channel, rec.scheduled_at, rec.status,
            rec.initial_note, rec.outcome_notes, rec.completed_at,
            FALSE, rec.created_by, rec.created_by, rec.created_date, rec.updated_date
        ) ON CONFLICT DO NOTHING;
    END LOOP;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'follow_ups backfill skipped: %', SQLERRM;
END $$;

-- 5. Safe isolated backfill linking/creating referrals for all existing staff_members
DO $$
DECLARE
    rec RECORD;
    v_existing_id UUID;
    v_last_num INTEGER;
    v_code VARCHAR(50);
    v_category VARCHAR(50);
    v_phone VARCHAR(20);
    v_now BIGINT := FLOOR(EXTRACT(EPOCH FROM NOW()))::BIGINT;
BEGIN
    FOR rec IN
        SELECT
            s.staff_member_id, s.organization_id, s.name, s.phone,
            s.email, s.residential_address, s.staff_type, s.is_active,
            s.created_by, s.created_date, s.updated_date
        FROM staff_members s
        WHERE s.is_deleted = FALSE
          AND NOT EXISTS (
              SELECT 1 FROM referrals r
              WHERE r.organization_id = s.organization_id
                AND r.staff_member_id = s.staff_member_id
                AND r.is_deleted = FALSE
          )
        ORDER BY s.organization_id, s.created_date, s.staff_member_id
    LOOP
        v_category := CASE
            WHEN LOWER(COALESCE(rec.staff_type, '')) LIKE '%field%'
              OR LOWER(COALESCE(rec.staff_type, '')) LIKE '%tech%' THEN 'Technician'
            ELSE 'Employee'
        END;
        v_phone := RIGHT(REGEXP_REPLACE(COALESCE(rec.phone, ''), '[^0-9]', '', 'g'), 10);
        IF v_phone IS NULL OR v_phone = '' THEN
            v_phone := COALESCE(NULLIF(TRIM(rec.phone), ''), '0000000000');
        END IF;

        SELECT r.referral_id INTO v_existing_id
        FROM referrals r
        WHERE r.organization_id = rec.organization_id
          AND r.is_deleted = FALSE
          AND r.staff_member_id IS NULL
          AND RIGHT(REGEXP_REPLACE(COALESCE(r.phone, ''), '[^0-9]', '', 'g'), 10) = v_phone
        LIMIT 1;

        IF v_existing_id IS NOT NULL THEN
            UPDATE referrals
            SET staff_member_id = rec.staff_member_id,
                referral_category = v_category,
                status = CASE WHEN rec.is_active THEN 'Active' ELSE 'Inactive' END,
                updated_date = v_now
            WHERE referral_id = v_existing_id;
        ELSE
            INSERT INTO organization_code_sequences (
                organization_id, master_table, code_prefix, last_number, created_date, updated_date
            ) VALUES (
                rec.organization_id, 'referrals', 'REF', 0, v_now, v_now
            ) ON CONFLICT (organization_id, master_table) DO NOTHING;

            SELECT last_number INTO v_last_num
            FROM organization_code_sequences
            WHERE organization_id = rec.organization_id AND master_table = 'referrals'
            FOR UPDATE;

            v_last_num := COALESCE(v_last_num, 0) + 1;
            UPDATE organization_code_sequences
            SET last_number = v_last_num, updated_date = v_now
            WHERE organization_id = rec.organization_id AND master_table = 'referrals';
            v_code := 'REF' || LPAD(v_last_num::TEXT, 5, '0');

            INSERT INTO referrals (
                organization_id, code, name, company_name, referral_category,
                phone, email, address, city, state, status, remarks,
                staff_member_id, is_deleted, created_by, updated_by, created_date, updated_date
            ) VALUES (
                rec.organization_id, v_code, rec.name, NULL, v_category,
                v_phone, NULLIF(TRIM(rec.email), ''), NULLIF(TRIM(rec.residential_address), ''),
                NULL, NULL, CASE WHEN rec.is_active THEN 'Active' ELSE 'Inactive' END,
                'Auto-created from staff profile',
                rec.staff_member_id, FALSE, rec.created_by, rec.created_by,
                COALESCE(rec.created_date, v_now), COALESCE(rec.updated_date, v_now)
            ) ON CONFLICT DO NOTHING;
        END IF;
    END LOOP;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'staff referrals backfill skipped: %', SQLERRM;
END $$;

-- 6. Safe isolated backfill linking auto-created quotation leads to their quotation referral
DO $$
BEGIN
    UPDATE leads l
    SET source_type = 'referral',
        referral_id = q.referral_id,
        lead_source_id = NULL
    FROM quotations q
    WHERE q.lead_id = l.lead_id
      AND q.is_deleted = FALSE
      AND q.referral_id IS NOT NULL
      AND l.is_deleted = FALSE
      AND l.referral_id IS NULL;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'quotation lead referral backfill skipped: %', SQLERRM;
END $$;

-- ===========================================================================
-- Password reset tokens
-- ===========================================================================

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

-- ===========================================================================
-- Geofencing attendance
-- ===========================================================================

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

-- ===========================================================================
-- Expense lookups, due-payment lookup and Remarks permissions
-- ===========================================================================

CREATE INDEX IF NOT EXISTS idx_expenses_category    ON expenses (organization_id, expense_category);
CREATE INDEX IF NOT EXISTS idx_expenses_expense_for ON expenses (organization_id, expense_for);
CREATE INDEX IF NOT EXISTS idx_expenses_technician  ON expenses (organization_id, technician_id) WHERE technician_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_expenses_search      ON expenses (organization_id, code, paid_by);

DROP TRIGGER IF EXISTS trg_expenses_ts ON expenses;
CREATE TRIGGER trg_expenses_ts BEFORE INSERT OR UPDATE ON expenses
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

CREATE INDEX IF NOT EXISTS idx_due_payments_out ON due_payments (outstanding_amount) WHERE outstanding_amount > 0 AND is_deleted = FALSE;

INSERT INTO permissions (code, name, description, module, created_date) VALUES
    ('remarks:view', 'View 10-Day Recall Remarks', 'View post-service recall remarks and staff remark history', 'contracts', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('remarks:edit', 'Manage & Close Remarks', 'Close/classify recall remarks and configure the recycle remark window', 'contracts', EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (code) DO NOTHING;

-- ===========================================================================
-- Product Installation & Annual/Periodic Service Flags + Billing Line Snapshot
-- Defaults to TRUE so existing organizations/products preserve current behavior.
-- ===========================================================================

ALTER TABLE products
    ADD COLUMN IF NOT EXISTS installation_required BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS service_required BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE customer_products
    ADD COLUMN IF NOT EXISTS service_required BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE sales_order_items
    ADD COLUMN IF NOT EXISTS add_to_customer_profile BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_customer_products_service_req
    ON customer_products (organization_id, service_required)
    WHERE is_deleted = FALSE;

-- ===========================================================================
-- Optional Batch-Wise Inventory Configuration (DEFAULT 'normal')
-- Existing organizations & products remain in Normal Inventory mode unless
-- explicitly switched by an authorized administrator.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS organization_inventory_settings (
    setting_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
    tracking_mode VARCHAR(20) NOT NULL DEFAULT 'normal'
        CHECK (tracking_mode IN ('normal', 'batch')),
    default_allocation_strategy VARCHAR(10) NOT NULL DEFAULT 'FEFO'
        CHECK (default_allocation_strategy IN ('FEFO', 'MANUAL')),
    allow_manual_batch_selection BOOLEAN NOT NULL DEFAULT TRUE,
    block_expired_sales BOOLEAN NOT NULL DEFAULT TRUE,
    expiry_alert_days INTEGER NOT NULL DEFAULT 30 CHECK (expiry_alert_days >= 0),
    updated_by UUID NULL REFERENCES users(user_id) ON DELETE SET NULL,
    created_date BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT,
    updated_date BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_org_inventory_settings_org_id
    ON organization_inventory_settings (organization_id);

CREATE TABLE IF NOT EXISTS inventory_batches (
    batch_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
    item_type VARCHAR(20) NOT NULL DEFAULT 'product'
        CHECK (item_type IN ('product', 'spare_part')),
    product_id UUID NULL REFERENCES products(product_id) ON DELETE RESTRICT,
    spare_part_id UUID NULL REFERENCES spare_parts(spare_part_id) ON DELETE RESTRICT,
    batch_number VARCHAR(100) NOT NULL,
    supplier_id UUID NULL REFERENCES suppliers(supplier_id) ON DELETE SET NULL,
    purchase_order_id UUID NULL REFERENCES purchase_orders(purchase_order_id) ON DELETE SET NULL,
    purchase_order_item_id UUID NULL,
    manufacturing_date DATE NULL,
    expiry_date DATE NULL,
    purchase_price NUMERIC(12,2) NOT NULL DEFAULT 0,
    mrp NUMERIC(12,2) NOT NULL DEFAULT 0,
    initial_quantity INTEGER NOT NULL DEFAULT 0 CHECK (initial_quantity >= 0),
    available_quantity INTEGER NOT NULL DEFAULT 0 CHECK (available_quantity >= 0),
    reserved_quantity INTEGER NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0),
    damaged_quantity INTEGER NOT NULL DEFAULT 0 CHECK (damaged_quantity >= 0),
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
        CHECK (status IN ('ACTIVE', 'EXPIRED', 'DEPLETED', 'BLOCKED')),
    notes TEXT NULL,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    created_by UUID NULL REFERENCES users(user_id) ON DELETE SET NULL,
    created_date BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT,
    updated_date BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT,
    CONSTRAINT ck_inventory_batches_item_ref CHECK (
        (item_type = 'product' AND product_id IS NOT NULL AND spare_part_id IS NULL)
        OR (item_type = 'spare_part' AND spare_part_id IS NOT NULL AND product_id IS NULL)
    )
);
CREATE INDEX IF NOT EXISTS idx_inv_batches_org_product_fefo
    ON inventory_batches (organization_id, product_id, expiry_date ASC NULLS LAST, created_date ASC)
    WHERE is_deleted = FALSE AND available_quantity > 0;
CREATE INDEX IF NOT EXISTS idx_inv_batches_org_spare_fefo
    ON inventory_batches (organization_id, spare_part_id, expiry_date ASC NULLS LAST, created_date ASC)
    WHERE is_deleted = FALSE AND available_quantity > 0;
CREATE INDEX IF NOT EXISTS idx_inv_batches_org_expiry
    ON inventory_batches (organization_id, expiry_date)
    WHERE is_deleted = FALSE AND available_quantity > 0;

ALTER TABLE purchase_order_items
    ADD COLUMN IF NOT EXISTS batch_number VARCHAR(100) NULL,
    ADD COLUMN IF NOT EXISTS manufacturing_date DATE NULL,
    ADD COLUMN IF NOT EXISTS expiry_date DATE NULL,
    ADD COLUMN IF NOT EXISTS batch_id UUID NULL REFERENCES inventory_batches(batch_id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS sales_order_item_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
    sales_order_id UUID NOT NULL REFERENCES sales_orders(sales_order_id) ON DELETE CASCADE,
    sales_order_item_id UUID NOT NULL REFERENCES sales_order_items(sales_order_item_id) ON DELETE CASCADE,
    batch_id UUID NOT NULL REFERENCES inventory_batches(batch_id) ON DELETE RESTRICT,
    batch_number VARCHAR(100) NOT NULL,
    manufacturing_date DATE NULL,
    expiry_date DATE NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0,
    created_date BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT
);
CREATE INDEX IF NOT EXISTS idx_soib_org_order ON sales_order_item_batches (organization_id, sales_order_id);
CREATE INDEX IF NOT EXISTS idx_soib_item ON sales_order_item_batches (sales_order_item_id);
CREATE INDEX IF NOT EXISTS idx_soib_batch ON sales_order_item_batches (batch_id);

ALTER TABLE stock_adjustments
    ADD COLUMN IF NOT EXISTS batch_id UUID NULL REFERENCES inventory_batches(batch_id) ON DELETE SET NULL;
ALTER TABLE sales_return_items
    ADD COLUMN IF NOT EXISTS batch_id UUID NULL REFERENCES inventory_batches(batch_id) ON DELETE SET NULL;

INSERT INTO permissions (code, name, description, module, created_date) VALUES
    ('inventory:configure', 'Configure Inventory Tracking Mode', 'Switch organization between Normal and Batch-wise inventory tracking', 'inventory', EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (code) DO NOTHING;

-- ===========================================================================
-- Multi-Layer RBAC Guard: Block implicit Staff -> ADMINISTRATOR escalation
-- Prevents any buggy migration, backfill, or raw UPDATE from silently granting
-- ADMINISTRATOR privileges to a Staff Portal user (staff_member_id IS NOT NULL).
-- ===========================================================================

CREATE OR REPLACE FUNCTION fn_guard_staff_admin_escalation()
RETURNS TRIGGER AS $$
DECLARE
    v_role_code TEXT;
BEGIN
    IF NEW.staff_member_id IS NOT NULL AND NEW.security_role_id IS NOT NULL THEN
        SELECT code INTO v_role_code
        FROM security_roles
        WHERE security_role_id = NEW.security_role_id;

        IF v_role_code = 'ADMINISTRATOR'
           AND COALESCE(current_setting('app.allow_staff_admin', true), 'off') <> 'on' THEN
            RAISE EXCEPTION 'Security policy violation: staff member (%) cannot be escalated to ADMINISTRATOR implicitly.', NEW.staff_member_id;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_staff_admin_escalation ON users;
CREATE TRIGGER trg_guard_staff_admin_escalation
    BEFORE INSERT OR UPDATE OF security_role_id, staff_member_id ON users
    FOR EACH ROW
    EXECUTE FUNCTION fn_guard_staff_admin_escalation();

-- Deduplication log for scheduled daily email jobs (e.g. 10:00 PM IST login digest).
CREATE TABLE IF NOT EXISTS scheduled_email_logs (
    job_key VARCHAR(100) NOT NULL,
    run_date DATE NOT NULL,
    sent_at BIGINT NOT NULL DEFAULT EXTRACT(EPOCH FROM NOW())::BIGINT,
    PRIMARY KEY (job_key, run_date)
);

-- ===========================================================================
-- Bulk CSV Import Tracking Columns (Additive, idempotent, zero impact on live rows)
-- Supports generic migrations (e.g. Tally, Zoho, Excel, Servewell) with
-- idempotent upsert by (organization_id, external_ref) and historical flags.
-- ===========================================================================

ALTER TABLE customers
    ADD COLUMN IF NOT EXISTS import_source VARCHAR(50),
    ADD COLUMN IF NOT EXISTS external_ref  VARCHAR(120);
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_org_external_ref
    ON customers (organization_id, external_ref)
    WHERE external_ref IS NOT NULL;

ALTER TABLE customer_products
    ADD COLUMN IF NOT EXISTS import_source VARCHAR(50),
    ADD COLUMN IF NOT EXISTS external_ref  VARCHAR(120);
CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_products_org_external_ref
    ON customer_products (organization_id, external_ref)
    WHERE external_ref IS NOT NULL;

ALTER TABLE customer_amc_contracts
    ADD COLUMN IF NOT EXISTS import_source VARCHAR(50),
    ADD COLUMN IF NOT EXISTS external_ref  VARCHAR(120),
    ADD COLUMN IF NOT EXISTS is_historical BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS uq_amc_contracts_org_external_ref
    ON customer_amc_contracts (organization_id, external_ref)
    WHERE external_ref IS NOT NULL;

ALTER TABLE invoices
    ADD COLUMN IF NOT EXISTS import_source VARCHAR(50),
    ADD COLUMN IF NOT EXISTS external_ref  VARCHAR(120),
    ADD COLUMN IF NOT EXISTS is_historical BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS historical_line_items JSONB;
CREATE UNIQUE INDEX IF NOT EXISTS uq_invoices_org_external_ref
    ON invoices (organization_id, external_ref)
    WHERE external_ref IS NOT NULL;

ALTER TABLE customer_service_requests
    ADD COLUMN IF NOT EXISTS import_source VARCHAR(50),
    ADD COLUMN IF NOT EXISTS external_ref  VARCHAR(120),
    ADD COLUMN IF NOT EXISTS is_historical BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS uq_csr_org_external_ref
    ON customer_service_requests (organization_id, external_ref)
    WHERE external_ref IS NOT NULL;

ALTER TABLE payment_transactions
    ADD COLUMN IF NOT EXISTS gst_amount    NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS import_source VARCHAR(50),
    ADD COLUMN IF NOT EXISTS external_ref  VARCHAR(120),
    ADD COLUMN IF NOT EXISTS is_historical BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_transactions_org_external_ref
    ON payment_transactions (organization_id, external_ref)
    WHERE external_ref IS NOT NULL;
