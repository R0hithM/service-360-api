-- =============================================================================
-- Service360 — Master Data Schema (Multi-Tenant)
-- File:        database/masters_schema.sql
-- Target DB:   PostgreSQL 13+ (pgcrypto, gen_random_uuid(), JSONB, arrays)
-- Source:      src/routes/masters.tsx (MastersPage — every dropdown master)
--
-- CONVENTIONS (match existing organizations/users/roles schema):
--   * PK          : <singular>_id UUID DEFAULT gen_random_uuid()
--   * Timestamps  : created_date / updated_date BIGINT (Unix epoch seconds,
--                   set via EXTRACT(EPOCH FROM NOW())::BIGINT in triggers)
--   * Audit       : created_by / updated_by UUID -> users(user_id) ON DELETE SET NULL
--   * Multi-tenant: organization_id UUID NOT NULL on EVERY table (NO default —
--                   app layer must always supply it). Uniqueness is composite:
--                   UNIQUE (organization_id, code). Cross-table FKs are composite
--                   so a child row can never reference a parent from another tenant.
--   * Active flag : is_active BOOLEAN NOT NULL DEFAULT TRUE
--                   (UI "status"="Active"/"Inactive" -> is_active TRUE/FALSE)
--   * Indexes     : idx_<table>_<col> ; unique -> CREATE UNIQUE INDEX idx_<table>_<col>
--   * FK          : CONSTRAINT fk_<table>_<col> FOREIGN KEY ...
--
-- PRE-REQUISITES (already exist — NOT created/dropped here):
--   organizations, users, roles, permissions, role_permissions, user_permissions
--
-- RE-RUNNABLE: master tables dropped CASCADE in reverse dependency order at top.
--   Core tenant tables are untouched.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Drop existing master tables in reverse dependency order (idempotent re-run).
-- NOTE: locations, colors, customer_categories, customer_types, customer_tags,
--   lead_sources, lead_statuses, follow_up_types, follow_up_results, priorities,
--   lost_reasons, brands, units and master_audit_log are now owned by
--   POSTGRES_DB.sql and are intentionally NOT dropped here.
DROP TABLE IF EXISTS number_series CASCADE;
DROP TABLE IF EXISTS invoice_templates CASCADE;
DROP TABLE IF EXISTS templates CASCADE;
DROP TABLE IF EXISTS expense_categories CASCADE;
DROP TABLE IF EXISTS payment_modes CASCADE;
DROP TABLE IF EXISTS taxes CASCADE;
DROP TABLE IF EXISTS discounts CASCADE;
DROP TABLE IF EXISTS sales_statuses CASCADE;
DROP TABLE IF EXISTS quotation_statuses CASCADE;
DROP TABLE IF EXISTS designations CASCADE;
DROP TABLE IF EXISTS stock_adjustment_reasons CASCADE;
DROP TABLE IF EXISTS barcodes CASCADE;
DROP TABLE IF EXISTS warehouses CASCADE;
DROP TABLE IF EXISTS suppliers CASCADE;
DROP TABLE IF EXISTS warranty_types CASCADE;
DROP TABLE IF EXISTS warranties CASCADE;
DROP TABLE IF EXISTS amc_plans CASCADE;
DROP TABLE IF EXISTS visit_types CASCADE;
DROP TABLE IF EXISTS skills CASCADE;
DROP TABLE IF EXISTS service_statuses CASCADE;
DROP TABLE IF EXISTS complaint_types CASCADE;
DROP TABLE IF EXISTS service_types CASCADE;
DROP TABLE IF EXISTS spare_parts CASCADE;
DROP TABLE IF EXISTS product_models CASCADE;
DROP TABLE IF EXISTS products CASCADE;
DROP TABLE IF EXISTS product_categories CASCADE;

-- Reusable trigger: sets created_date on INSERT, updated_date on UPDATE.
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


-- NOTE: UI "Employee Role Master" (kind=employeeRole) = EXISTING multi-tenant
-- `roles` table. We do NOT create a duplicate employee_roles table.




-- =============================================================================
-- PRODUCT GROUP
-- =============================================================================

-- product_categories [key=prod-cat, kind=productCategory]
--   parent_id is self-referential (composite FK added later via ALTER TABLE).
CREATE TABLE product_categories (
    product_category_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID NOT NULL,
    code                 VARCHAR(50)  NOT NULL,
    name                 VARCHAR(255) NOT NULL,
    description          TEXT,
    parent_id            UUID,
    hsn                  VARCHAR(15),
    default_tax_slab     VARCHAR(10),
    default_services     TEXT,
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
    CHECK (parent_id IS NULL OR parent_id <> product_category_id),
    CONSTRAINT fk_product_categories_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_product_categories_org_id   UNIQUE (organization_id, product_category_id),
    CONSTRAINT uq_product_categories_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_product_categories_organization_id ON product_categories (organization_id);
CREATE INDEX idx_product_categories_is_active        ON product_categories (is_active);
CREATE TRIGGER trg_product_categories_ts BEFORE INSERT OR UPDATE ON product_categories
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- =============================================================================
-- SALES GROUP (taxes created here because products/spare_parts reference it)
-- =============================================================================

-- taxes [key=tax, kind=tax]
CREATE TABLE taxes (
    tax_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  UUID NOT NULL,
    code             VARCHAR(50)  NOT NULL,
    name             VARCHAR(255) NOT NULL,
    description      TEXT,
    rate             NUMERIC(5,2) NOT NULL DEFAULT 0,
    cgst             NUMERIC(5,2) NOT NULL DEFAULT 0,
    sgst             NUMERIC(5,2) NOT NULL DEFAULT 0,
    igst             NUMERIC(5,2) NOT NULL DEFAULT 0,
    tax_type         VARCHAR(20)  NOT NULL DEFAULT 'GST',  -- GST/VAT/Cess/TDS
    hsn              VARCHAR(50),
    effective_from   BIGINT,
    apply_on_shipping BOOLEAN      NOT NULL DEFAULT FALSE,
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
    CHECK (rate   >= 0),
    CHECK (cgst   >= 0),
    CHECK (sgst   >= 0),
    CHECK (igst   >= 0),
    CONSTRAINT fk_taxes_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_taxes_org_id   UNIQUE (organization_id, tax_id),
    CONSTRAINT uq_taxes_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_taxes_organization_id ON taxes (organization_id);
CREATE INDEX idx_taxes_is_active        ON taxes (is_active);
CREATE TRIGGER trg_taxes_ts BEFORE INSERT OR UPDATE ON taxes
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- warranty_types [key=warranty-type, kind=warrantyType]
CREATE TABLE warranty_types (
    warranty_type_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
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
    CONSTRAINT fk_warranty_types_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_warranty_types_org_id   UNIQUE (organization_id, warranty_type_id),
    CONSTRAINT uq_warranty_types_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_warranty_types_organization_id ON warranty_types (organization_id);
CREATE INDEX idx_warranty_types_is_active        ON warranty_types (is_active);
CREATE TRIGGER trg_warranty_types_ts BEFORE INSERT OR UPDATE ON warranty_types
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- products [key=product, kind=product]
--   Composite FKs guarantee brand/category/color/tax belong to the same tenant.
CREATE TABLE products (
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
    warranty_months      INTEGER,
    warramty_type_id     UUID,
    stock                INTEGER      NOT NULL DEFAULT 0,
    reorder_level        INTEGER      NOT NULL DEFAULT 0,
    negative_stock_allowed BOOLEAN      NOT NULL DEFAULT FALSE,
    specs                JSONB,         -- [["Capacity","8 L"], ...]
    barcode_option       VARCHAR(10)  NOT NULL DEFAULT 'auto',  -- auto|manual
    barcode              VARCHAR(50),
    referral_reward_type VARCHAR(20),  -- Fixed Amount|Percentage
    referral_reward_value NUMERIC(12,2),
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
    CHECK (mrp        >= 0),
    CHECK (sell_price  >= 0),
    CHECK (cost        >= 0),
    CHECK (stock       >= 0),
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
    CONSTRAINT fk_products_warranty_type FOREIGN KEY (organization_id, warramty_type_id)
        REFERENCES warranty_types (organization_id, warranty_type_id) ON DELETE SET NULL,
    CONSTRAINT uq_products_org_id   UNIQUE (organization_id, product_id),
    CONSTRAINT uq_products_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_products_org_sku  UNIQUE (organization_id, sku)
);
CREATE INDEX idx_products_organization_id ON products (organization_id);
CREATE INDEX idx_products_is_active        ON products (is_active);
CREATE INDEX idx_products_brand            ON products (organization_id, brand_id);
CREATE INDEX idx_products_category         ON products (organization_id, category_id);
CREATE TRIGGER trg_products_ts BEFORE INSERT OR UPDATE ON products
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- product_models [key=model, kind=productModel]
CREATE TABLE product_models (
    product_model_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  UUID NOT NULL,
    code             VARCHAR(50)  NOT NULL,
    name             VARCHAR(255) NOT NULL,
    description      TEXT,
    product_id       UUID NOT NULL,
    sku              VARCHAR(100),
    price            NUMERIC(12,2) NOT NULL DEFAULT 0,
    capacity         VARCHAR(50),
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
    CHECK (price >= 0),
    CONSTRAINT fk_product_models_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_product_models_product FOREIGN KEY (organization_id, product_id)
        REFERENCES products (organization_id, product_id) ON DELETE CASCADE,
    CONSTRAINT uq_product_models_org_id   UNIQUE (organization_id, product_model_id),
    CONSTRAINT uq_product_models_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_product_models_organization_id ON product_models (organization_id);
CREATE INDEX idx_product_models_is_active        ON product_models (is_active);
CREATE INDEX idx_product_models_product         ON product_models (organization_id, product_id);
CREATE TRIGGER trg_product_models_ts BEFORE INSERT OR UPDATE ON product_models
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- spare_parts [key=spare, kind=sparePart]
CREATE TABLE spare_parts (
    spare_part_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id   UUID NOT NULL,
    parent_product_id UUID,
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
    unit               VARCHAR(20),
    tax_id            UUID,
    hsn               VARCHAR(15),
    barcode_option    VARCHAR(10)  NOT NULL DEFAULT 'auto',  -- auto|manual
    barcode           VARCHAR(50),
    renewal_months    INTEGER,
    renewal_type      VARCHAR(20),   -- Time-based|Usage-based|None
    display_order     INTEGER      NOT NULL DEFAULT 0,
    color             VARCHAR(20),
    icon              VARCHAR(50),
    is_default        BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active         BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date      BIGINT       NOT NULL,
    updated_date      BIGINT       NOT NULL,
    created_by        UUID,
    updated_by        UUID,
    CHECK (display_order >= 0),
    CHECK (sell_price >= 0),
    CHECK (cost >= 0),
    CHECK (stock >= 0),
    CHECK (barcode_option IN ('auto','manual')),
    CONSTRAINT fk_spare_parts_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_products_brand FOREIGN KEY (organization_id, brand_id)
        REFERENCES brands (organization_id, brand_id) ON DELETE RESTRICT,
    CONSTRAINT fk_products_color FOREIGN KEY (organization_id, color_id)
        REFERENCES colors (organization_id, color_id) ON DELETE SET NULL,
    CONSTRAINT fk_spare_parts_tax FOREIGN KEY (organization_id, tax_id)
        REFERENCES taxes (organization_id, tax_id) ON DELETE SET NULL,
    CONSTRAINT uq_spare_parts_org_id   UNIQUE (organization_id, spare_part_id),
    CONSTRAINT uq_spare_parts_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_spare_parts_org_sku  UNIQUE (organization_id, sku)
);
CREATE INDEX idx_spare_parts_organization_id ON spare_parts (organization_id);
CREATE INDEX idx_spare_parts_is_active        ON spare_parts (is_active);
CREATE INDEX idx_spare_parts_parent          ON spare_parts (organization_id, parent_product_id);
CREATE TRIGGER trg_spare_parts_ts BEFORE INSERT OR UPDATE ON spare_parts
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- =============================================================================
-- SERVICE GROUP
-- =============================================================================

-- service_types [key=svc-type, kind=serviceType]
CREATE TABLE service_types (
    service_type_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code             VARCHAR(50)  NOT NULL,
    name             VARCHAR(255) NOT NULL,
    description      TEXT,
    price            NUMERIC(12,2) NOT NULL DEFAULT 0,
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
    CHECK (price >= 0),
    CONSTRAINT fk_service_types_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_service_types_org_id   UNIQUE (organization_id, service_type_id),
    CONSTRAINT uq_service_types_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_service_types_organization_id ON service_types (organization_id);
CREATE INDEX idx_service_types_is_active        ON service_types (is_active);
CREATE TRIGGER trg_service_types_ts BEFORE INSERT OR UPDATE ON service_types
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- complaint_types [key=comp-type, kind=generic]
CREATE TABLE complaint_types (
    complaint_type_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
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
    CONSTRAINT fk_complaint_types_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_complaint_types_org_id   UNIQUE (organization_id, complaint_type_id),
    CONSTRAINT uq_complaint_types_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_complaint_types_organization_id ON complaint_types (organization_id);
CREATE INDEX idx_complaint_types_is_active        ON complaint_types (is_active);
CREATE TRIGGER trg_complaint_types_ts BEFORE INSERT OR UPDATE ON complaint_types
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- service_statuses [key=svc-status, kind=generic]
CREATE TABLE service_statuses (
    service_status_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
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
    CONSTRAINT fk_service_statuses_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_service_statuses_org_id   UNIQUE (organization_id, service_status_id),
    CONSTRAINT uq_service_statuses_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_service_statuses_organization_id ON service_statuses (organization_id);
CREATE INDEX idx_service_statuses_is_active        ON service_statuses (is_active);
CREATE TRIGGER trg_service_statuses_ts BEFORE INSERT OR UPDATE ON service_statuses
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- skills [key=skill, kind=skill]
CREATE TABLE skills (
    skill_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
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
    CONSTRAINT fk_skills_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_skills_org_id   UNIQUE (organization_id, skill_id),
    CONSTRAINT uq_skills_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_skills_organization_id ON skills (organization_id);
CREATE INDEX idx_skills_is_active        ON skills (is_active);
CREATE TRIGGER trg_skills_ts BEFORE INSERT OR UPDATE ON skills
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- visit_types [key=visit-type, kind=generic]
CREATE TABLE visit_types (
    visit_type_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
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
    CONSTRAINT fk_visit_types_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_visit_types_org_id   UNIQUE (organization_id, visit_type_id),
    CONSTRAINT uq_visit_types_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_visit_types_organization_id ON visit_types (organization_id);
CREATE INDEX idx_visit_types_is_active        ON visit_types (is_active);
CREATE TRIGGER trg_visit_types_ts BEFORE INSERT OR UPDATE ON visit_types
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- =============================================================================
-- AMC & WARRANTY GROUP
-- =============================================================================

-- amc_plans [key=amc, kind=amcPlan]
CREATE TABLE amc_plans (
    amc_plan_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID NOT NULL,
    code                 VARCHAR(50)  NOT NULL,
    name                 VARCHAR(255) NOT NULL,
    description          TEXT,
    visits               INTEGER      NOT NULL DEFAULT 0,
    price                NUMERIC(12,2) NOT NULL DEFAULT 0,
    coverage             VARCHAR(50),   -- Spare Parts|Labor|Both
    validity_months      INTEGER      NOT NULL DEFAULT 12,
    include_under_warranty BOOLEAN     NOT NULL DEFAULT TRUE,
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
    CHECK (visits >= 0),
    CHECK (price >= 0),
    CHECK (validity_months > 0),
    CHECK (coverage IS NULL OR coverage IN ('Spare Parts','Labor','Both')),
    CONSTRAINT fk_amc_plans_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_amc_plans_org_id   UNIQUE (organization_id, amc_plan_id),
    CONSTRAINT uq_amc_plans_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_amc_plans_organization_id ON amc_plans (organization_id);
CREATE INDEX idx_amc_plans_is_active        ON amc_plans (is_active);
CREATE TRIGGER trg_amc_plans_ts BEFORE INSERT OR UPDATE ON amc_plans
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- warranties [key=warranty, kind=warranty]
CREATE TABLE warranties (
    warranty_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  UUID NOT NULL,
    code             VARCHAR(50)  NOT NULL,
    name             VARCHAR(255) NOT NULL,
    description      TEXT,
    duration         VARCHAR(30),   -- e.g. "1 year"
    coverage         VARCHAR(50),   -- parts only|labor only|parts plus labor
    visits           INTEGER,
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
    CHECK (visits IS NULL OR visits >= 0),
    CHECK (coverage IS NULL OR coverage IN ('parts only','labor only','parts plus labor')),
    CONSTRAINT fk_warranties_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_warranties_org_id   UNIQUE (organization_id, warranty_id),
    CONSTRAINT uq_warranties_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_warranties_organization_id ON warranties (organization_id);
CREATE INDEX idx_warranties_is_active        ON warranties (is_active);
CREATE TRIGGER trg_warranties_ts BEFORE INSERT OR UPDATE ON warranties
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- =============================================================================
-- INVENTORY GROUP
-- =============================================================================

-- suppliers [key=supplier, kind=supplier]
CREATE TABLE suppliers (
    supplier_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    contact_person  VARCHAR(150),
    phone           VARCHAR(20),
    email           VARCHAR(255),
    address         TEXT,
    gstin           VARCHAR(15),
    supplier_type   VARCHAR(50),   -- Manufacturer|Distributor|Wholesaler|Importer|Sub-contractor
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
    CONSTRAINT fk_suppliers_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_suppliers_org_id   UNIQUE (organization_id, supplier_id),
    CONSTRAINT uq_suppliers_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_suppliers_organization_id ON suppliers (organization_id);
CREATE INDEX idx_suppliers_is_active        ON suppliers (is_active);
CREATE TRIGGER trg_suppliers_ts BEFORE INSERT OR UPDATE ON suppliers
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- warehouses [key=warehouse, kind=warehouse]
CREATE TABLE warehouses (
    warehouse_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    address         TEXT,
    incharge        VARCHAR(150),
    capacity        VARCHAR(50),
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
    CONSTRAINT fk_warehouses_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_warehouses_org_id   UNIQUE (organization_id, warehouse_id),
    CONSTRAINT uq_warehouses_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_warehouses_organization_id ON warehouses (organization_id);
CREATE INDEX idx_warehouses_is_active        ON warehouses (is_active);
CREATE TRIGGER trg_warehouses_ts BEFORE INSERT OR UPDATE ON warehouses
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- barcodes [key=barcode, kind=barcode]
CREATE TABLE barcodes (
    barcode_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    product_sku     VARCHAR(100) NOT NULL,
    barcode         VARCHAR(50)  NOT NULL,
    barcode_type    VARCHAR(20),   -- Auto Generated|Enter Manually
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
    CHECK (barcode_type IS NULL OR barcode_type IN ('Auto Generated','Enter Manually')),
    CONSTRAINT fk_barcodes_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_barcodes_org_id   UNIQUE (organization_id, barcode_id),
    CONSTRAINT uq_barcodes_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_barcodes_org_barcode UNIQUE (organization_id, barcode)
);
CREATE INDEX idx_barcodes_organization_id ON barcodes (organization_id);
CREATE INDEX idx_barcodes_is_active        ON barcodes (is_active);
CREATE TRIGGER trg_barcodes_ts BEFORE INSERT OR UPDATE ON barcodes
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- stock_adjustment_reasons [key=stk-reason, kind=stockAdjustmentReason]
CREATE TABLE stock_adjustment_reasons (
    stock_adjustment_reason_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id            UUID NOT NULL,
    code                       VARCHAR(50)  NOT NULL,
    name                       VARCHAR(255) NOT NULL,
    description                TEXT,
    display_order              INTEGER      NOT NULL DEFAULT 0,
    color                      VARCHAR(20),
    icon                       VARCHAR(50),
    is_default                 BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active                  BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date               BIGINT       NOT NULL,
    updated_date               BIGINT       NOT NULL,
    created_by                 UUID,
    updated_by                 UUID,
    CHECK (display_order >= 0),
    CONSTRAINT fk_stock_adjustment_reasons_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_stock_adjustment_reasons_org_id   UNIQUE (organization_id, stock_adjustment_reason_id),
    CONSTRAINT uq_stock_adjustment_reasons_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_stock_adjustment_reasons_organization_id ON stock_adjustment_reasons (organization_id);
CREATE INDEX idx_stock_adjustment_reasons_is_active        ON stock_adjustment_reasons (is_active);
CREATE TRIGGER trg_stock_adjustment_reasons_ts BEFORE INSERT OR UPDATE ON stock_adjustment_reasons
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- =============================================================================
-- SALES GROUP (taxes already created above)
-- =============================================================================

-- discounts [key=disc-type, kind=discount]
CREATE TABLE discounts (
    discount_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    discount_type   VARCHAR(20)  NOT NULL DEFAULT 'Percentage', -- Percentage|Flat|Bulk
    value           NUMERIC(12,2) NOT NULL DEFAULT 0,
    min_qty         INTEGER      NOT NULL DEFAULT 1,
    max_amount      NUMERIC(12,2) NOT NULL DEFAULT 0,
    applies_to      VARCHAR(100),  -- All Products|Water Purifier|HVAC|...
    valid_from      BIGINT,
    valid_to        BIGINT,
    stackable       BOOLEAN      NOT NULL DEFAULT FALSE,
    auto_apply      BOOLEAN      NOT NULL DEFAULT FALSE,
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
    CHECK (value >= 0),
    CHECK (min_qty >= 1),
    CHECK (max_amount >= 0),
    CHECK (discount_type IN ('Percentage','Flat','Bulk')),
    CONSTRAINT fk_discounts_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_discounts_org_id   UNIQUE (organization_id, discount_id),
    CONSTRAINT uq_discounts_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_discounts_organization_id ON discounts (organization_id);
CREATE INDEX idx_discounts_is_active        ON discounts (is_active);
CREATE TRIGGER trg_discounts_ts BEFORE INSERT OR UPDATE ON discounts
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- quotation_statuses [key=quot-status, kind=generic]
CREATE TABLE quotation_statuses (
    quotation_status_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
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
    CONSTRAINT fk_quotation_statuses_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_quotation_statuses_org_id   UNIQUE (organization_id, quotation_status_id),
    CONSTRAINT uq_quotation_statuses_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_quotation_statuses_organization_id ON quotation_statuses (organization_id);
CREATE INDEX idx_quotation_statuses_is_active        ON quotation_statuses (is_active);
CREATE TRIGGER trg_quotation_statuses_ts BEFORE INSERT OR UPDATE ON quotation_statuses
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- sales_statuses [key=sales-status, kind=generic]
CREATE TABLE sales_statuses (
    sales_status_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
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
    CONSTRAINT fk_sales_statuses_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_sales_statuses_org_id   UNIQUE (organization_id, sales_status_id),
    CONSTRAINT uq_sales_statuses_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_sales_statuses_organization_id ON sales_statuses (organization_id);
CREATE INDEX idx_sales_statuses_is_active        ON sales_statuses (is_active);
CREATE TRIGGER trg_sales_statuses_ts BEFORE INSERT OR UPDATE ON sales_statuses
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- =============================================================================
-- FINANCE GROUP
-- =============================================================================

-- payment_modes [key=pay-mode, kind=paymentMode]
CREATE TABLE payment_modes (
    payment_mode_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL,
    code                VARCHAR(50)  NOT NULL,
    name                VARCHAR(255) NOT NULL,   -- Cash|UPI|Bank|Card
    description         TEXT,
    payment_type        VARCHAR(20)  NOT NULL,  -- Cash|UPI|Bank|Card
    name_optional       VARCHAR(150),
    currency            VARCHAR(10)  NOT NULL DEFAULT 'INR',
    upi_id              VARCHAR(100),
    bank_name           VARCHAR(150),
    account_no          VARCHAR(50),
    ifsc                VARCHAR(20),
    gateway             VARCHAR(50),
    charge              NUMERIC(5,2) NOT NULL DEFAULT 0,
    ledger_account      VARCHAR(100),
    instant_settlement  BOOLEAN      NOT NULL DEFAULT FALSE,
    display_order       INTEGER      NOT NULL DEFAULT 0,
    color               VARCHAR(20),
    icon                VARCHAR(50),
    is_default          BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active           BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date        BIGINT       NOT NULL,
    updated_date        BIGINT       NOT NULL,
    created_by          UUID,
    updated_by          UUID,
    CHECK (display_order >= 0),
    CHECK (charge >= 0),
    CHECK (payment_type IN ('Cash','UPI','Bank','Card')),
    CONSTRAINT fk_payment_modes_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_payment_modes_org_id   UNIQUE (organization_id, payment_mode_id),
    CONSTRAINT uq_payment_modes_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_payment_modes_organization_id ON payment_modes (organization_id);
CREATE INDEX idx_payment_modes_is_active        ON payment_modes (is_active);
CREATE TRIGGER trg_payment_modes_ts BEFORE INSERT OR UPDATE ON payment_modes
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- expense_categories [key=exp-cat, kind=expenseCategory]
CREATE TABLE expense_categories (
    expense_category_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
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
    CONSTRAINT fk_expense_categories_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_expense_categories_org_id   UNIQUE (organization_id, expense_category_id),
    CONSTRAINT uq_expense_categories_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_expense_categories_organization_id ON expense_categories (organization_id);
CREATE INDEX idx_expense_categories_is_active        ON expense_categories (is_active);
CREATE TRIGGER trg_expense_categories_ts BEFORE INSERT OR UPDATE ON expense_categories
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- =============================================================================
-- COMMUNICATION GROUP
-- =============================================================================

-- templates [key=tpl-email|tpl-wa, kind=template]
--   Covers both Email Template Master and WhatsApp Template Master.
CREATE TABLE templates (
    template_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    code            VARCHAR(50)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    channel         VARCHAR(20)  NOT NULL,   -- Email|SMS|WhatsApp
    subject         VARCHAR(255),
    body            TEXT,
    language        VARCHAR(30)  NOT NULL DEFAULT 'English',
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
    CHECK (channel IN ('Email','SMS','WhatsApp')),
    CONSTRAINT fk_templates_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_templates_org_id   UNIQUE (organization_id, template_id),
    CONSTRAINT uq_templates_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_templates_organization_id ON templates (organization_id);
CREATE INDEX idx_templates_is_active        ON templates (is_active);
CREATE TRIGGER trg_templates_ts BEFORE INSERT OR UPDATE ON templates
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- =============================================================================
-- DOCUMENT GROUP
-- =============================================================================

-- invoice_templates [key=inv-tpl, kind=generic]
CREATE TABLE invoice_templates (
    invoice_template_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL,
    code                 VARCHAR(50)  NOT NULL,
    name                 VARCHAR(255) NOT NULL,
    description          TEXT,
    template_type        VARCHAR(20),   -- Sales|Quotation|Purchase
    layout               VARCHAR(20),   -- A4|Thermal|Letter
    features             JSONB,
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
    CHECK (template_type IS NULL OR template_type IN ('Sales','Quotation','Purchase')),
    CHECK (layout IS NULL OR layout IN ('A4','Thermal','Letter')),
    CONSTRAINT fk_invoice_templates_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_invoice_templates_org_id   UNIQUE (organization_id, invoice_template_id),
    CONSTRAINT uq_invoice_templates_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_invoice_templates_organization_id ON invoice_templates (organization_id);
CREATE INDEX idx_invoice_templates_is_active        ON invoice_templates (is_active);
CREATE TRIGGER trg_invoice_templates_ts BEFORE INSERT OR UPDATE ON invoice_templates
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();

-- number_series [key=num-series, kind=generic]
CREATE TABLE number_series (
    number_series_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id   UUID NOT NULL,
    code              VARCHAR(50)  NOT NULL,
    name              VARCHAR(255) NOT NULL,
    description       TEXT,
    invoice_type       VARCHAR(20),   -- Invoice|Quotation|Service|Purchase
    prefix            VARCHAR(20),
    format            VARCHAR(100),  -- e.g. INV/2026/####
    display_order     INTEGER      NOT NULL DEFAULT 0,
    color             VARCHAR(20),
    icon              VARCHAR(50),
    is_default        BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active         BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date      BIGINT       NOT NULL,
    updated_date      BIGINT       NOT NULL,
    created_by        UUID,
    updated_by        UUID,
    CHECK (display_order >= 0),
    CHECK (invoice_type IS NULL OR invoice_type IN ('Invoice','Quotation','Service','Purchase')),
    CONSTRAINT fk_number_series_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_number_series_org_id   UNIQUE (organization_id, number_series_id),
    CONSTRAINT uq_number_series_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_number_series_organization_id ON number_series (organization_id);
CREATE INDEX idx_number_series_is_active        ON number_series (is_active);
CREATE TRIGGER trg_number_series_ts BEFORE INSERT OR UPDATE ON number_series
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();


-- =============================================================================
-- DESIGNATIONS (referenced in form components, kind=designation)
-- =============================================================================
CREATE TABLE designations (
    designation_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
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
    CONSTRAINT fk_designations_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT uq_designations_org_id   UNIQUE (organization_id, designation_id),
    CONSTRAINT uq_designations_org_code UNIQUE (organization_id, code)
);
CREATE INDEX idx_designations_organization_id ON designations (organization_id);
CREATE INDEX idx_designations_is_active        ON designations (is_active);
CREATE TRIGGER trg_designations_ts BEFORE INSERT OR UPDATE ON designations
    FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();



-- product_categories self-reference (parent must be in same org)
ALTER TABLE product_categories
    ADD CONSTRAINT fk_product_categories_parent
        FOREIGN KEY (organization_id, parent_id)
        REFERENCES product_categories (organization_id, product_category_id)
        ON DELETE RESTRICT;


-- =============================================================================
-- SEED DATA
--   A demo organization is inserted first (id captured in a variable) so the
--   seed rows are tenant-scoped. Replace the demo org id / created_by user id
--   with real values in production. All timestamps use EXTRACT(EPOCH)::BIGINT.
--
--   NOTE: Seed uses ON CONFLICT DO NOTHING on the composite (organization_id, code)
--   unique constraint so re-running is safe.
-- =============================================================================

-- Demo organization (skip if you already have one — change this id as needed).
INSERT INTO organizations (organization_id, name, slug, is_active, created_date, updated_date)
VALUES ('11111111-1111-1111-1111-111111111111', 'Service360 Demo Org', 'service360-demo', TRUE,
        EXTRACT(EPOCH FROM NOW())::BIGINT, EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id) DO NOTHING;

-- colors
INSERT INTO colors (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','CLR001','White','Standard clean white','#FFFFFF',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','CLR002','Black','Matte black finish','#000000',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','CLR003','Silver','Brushed metallic silver','#C0C0C0',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','CLR004','Blue','Royal blue tone','#0000FF',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','CLR005','Red','Signal red tone','#FF0000',50,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- brands
INSERT INTO brands (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','BRD001','Kent','Water purifiers','#EF4444',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','BRD002','Livpure','Water purifiers','#3B82F6',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','BRD003','Aquaguard','Water purifiers','#10B981',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','BRD004','Daikin','HVAC / AC','#F59E0B',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','BRD005','Hikvision','CCTV / surveillance','#EC4899',50,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;


-- units
INSERT INTO units (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','unit001','PCS','Pieces','#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','unit002','BOX','Box',NULL,20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','unit003','KG','Kilogram',NULL,30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','unit004','LTR','Litre',NULL,40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','unit005','MTR','Metre',NULL,50,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','unit006','SET','Set',NULL,60,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- taxes
INSERT INTO taxes (organization_id, code, name, description, rate, cgst, sgst, igst, tax_type, hsn, display_order, color, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','TAX001','GST 0%','Exempt',0,0,0,0,'GST','—',10,'#94A3B8',FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','TAX002','GST 5%','Reduced slab',5,2.5,2.5,5,'GST','Various',20,'#10B981',FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','TAX003','GST 12%','Standard reduced',12,6,6,12,'GST','Various',30,'#F59E0B',FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','TAX004','GST 18%','Standard',18,9,9,18,'GST','Various',40,'#3B82F6',TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','TAX005','GST 28%','Luxury slab',28,14,14,28,'GST','Various',50,'#EF4444',FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- product_categories
INSERT INTO product_categories (organization_id, code, name, description, hsn, default_tax_slab, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','PCT001','Water Purifier','RO / UV / UF','8421','18%','#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','PCT002','Solar','Panels & inverters','8541','12%','#F59E0B',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','PCT003','HVAC','AC & ventilation','8415','28%','#10B981',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','PCT004','CCTV','Cameras & DVR/NVR','8525','18%','#8B5CF6',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;


-- products (FK lookups via subqueries on composite code within the same org)
INSERT INTO products (organization_id, code, name, description, sku, brand_id, category_id, color_id, mrp, sell_price, cost, tax_id, hsn, unit_id, warranty_months, stock, reorder_level, specs, barcode_option, barcode, referral_reward_type, referral_reward_value, color, display_order, is_default, is_active, created_date, updated_date)
SELECT '11111111-1111-1111-1111-111111111111', 'PRD001', 'AquaPure X7', 'RO+UV 8L purifier', 'AP-X7-8L',
    b.brand_id, c.product_category_id, col.color_id, 22500, 18500, 12200, t.tax_id, '8421', u.unit_id, 12, 42, 10,
    '[["Capacity","8 L"],["Purification","RO+UV+UF"],["Power","60 W"]]'::jsonb, 'auto', 'BC098371928371', 'Fixed Amount', 500, '#3B82F6', 10, TRUE, TRUE,
    EXTRACT(EPOCH FROM NOW())::BIGINT, EXTRACT(EPOCH FROM NOW())::BIGINT
FROM brands b, product_categories c, colors col, taxes t, units u
WHERE b.organization_id='11111111-1111-1111-1111-111111111111' AND b.code='BRD001'
  AND c.organization_id='11111111-1111-1111-1111-111111111111' AND c.code='PCT001'
  AND col.organization_id='11111111-1111-1111-1111-111111111111' AND col.code='CLR001'
  AND t.organization_id='11111111-1111-1111-1111-111111111111' AND t.code='TAX004'
  AND u.organization_id='11111111-1111-1111-1111-111111111111' AND u.code='unit001'
ON CONFLICT (organization_id, code) DO NOTHING;

INSERT INTO products (organization_id, code, name, description, sku, brand_id, category_id, color_id, mrp, sell_price, cost, tax_id, hsn, unit_id, warranty_months, stock, reorder_level, specs, barcode_option, barcode, referral_reward_type, referral_reward_value, color, display_order, is_default, is_active, created_date, updated_date)
SELECT '11111111-1111-1111-1111-111111111111', 'PRD002', 'SolarMax 3kW', '3 kW rooftop kit', 'SM-3K',
    b.brand_id, c.product_category_id, col.color_id, 218000, 189000, 142000, t.tax_id, '8541', u.unit_id, 60, 8, 3,
    '[["Peak","3 kW"],["Panels","8 × 375W"],["Inverter","Grid-tie"]]'::jsonb, 'auto', 'BC082739281729', 'Percentage', 5, '#F59E0B', 20, FALSE, TRUE,
    EXTRACT(EPOCH FROM NOW())::BIGINT, EXTRACT(EPOCH FROM NOW())::BIGINT
FROM brands b, product_categories c, colors col, taxes t, units u
WHERE b.organization_id='11111111-1111-1111-1111-111111111111' AND b.code='BRD001'
  AND c.organization_id='11111111-1111-1111-1111-111111111111' AND c.code='PCT002'
  AND col.organization_id='11111111-1111-1111-1111-111111111111' AND col.code='CLR003'
  AND t.organization_id='11111111-1111-1111-1111-111111111111' AND t.code='TAX003'
  AND u.organization_id='11111111-1111-1111-1111-111111111111' AND u.code='unit006'
ON CONFLICT (organization_id, code) DO NOTHING;

INSERT INTO products (organization_id, code, name, description, sku, brand_id, category_id, color_id, mrp, sell_price, cost, tax_id, hsn, unit_id, warranty_months, stock, reorder_level, specs, barcode_option, barcode, referral_reward_type, referral_reward_value, color, display_order, is_default, is_active, created_date, updated_date)
SELECT '11111111-1111-1111-1111-111111111111', 'PRD003', 'ChillPro 1.5T Inverter', '1.5-ton inverter split AC', 'CP-1.5T-INV',
    b.brand_id, c.product_category_id, col.color_id, 52000, 44900, 33200, t.tax_id, '8415', u.unit_id, 12, 24, 6,
    '[["Tonnage","1.5 T"],["Star","5★"],["Refrigerant","R32"]]'::jsonb, 'auto', 'BC091283749817', 'Fixed Amount', 1200, '#10B981', 30, FALSE, TRUE,
    EXTRACT(EPOCH FROM NOW())::BIGINT, EXTRACT(EPOCH FROM NOW())::BIGINT
FROM brands b, product_categories c, colors col, taxes t, units u
WHERE b.organization_id='11111111-1111-1111-1111-111111111111' AND b.code='BRD004'
  AND c.organization_id='11111111-1111-1111-1111-111111111111' AND c.code='PCT003'
  AND col.organization_id='11111111-1111-1111-1111-111111111111' AND col.code='CLR004'
  AND t.organization_id='11111111-1111-1111-1111-111111111111' AND t.code='TAX005'
  AND u.organization_id='11111111-1111-1111-1111-111111111111' AND u.code='unit001'
ON CONFLICT (organization_id, code) DO NOTHING;

INSERT INTO products (organization_id, code, name, description, sku, brand_id, category_id, color_id, mrp, sell_price, cost, tax_id, hsn, unit_id, warranty_months, stock, reorder_level, specs, barcode_option, barcode, referral_reward_type, referral_reward_value, color, display_order, is_default, is_active, created_date, updated_date)
SELECT '11111111-1111-1111-1111-111111111111', 'PRD004', 'SecureCam Dome 4MP', '4MP indoor dome', 'SCD-4MP',
    b.brand_id, c.product_category_id, col.color_id, 5600, 4200, 2600, t.tax_id, '8525', u.unit_id, 24, 156, 30,
    '[["Resolution","4 MP"],["Lens","2.8 mm"],["IR","30 m"]]'::jsonb, 'auto', 'BC072635481928', 'Percentage', 10, '#8B5CF6', 40, FALSE, TRUE,
    EXTRACT(EPOCH FROM NOW())::BIGINT, EXTRACT(EPOCH FROM NOW())::BIGINT
FROM brands b, product_categories c, colors col, taxes t, units u
WHERE b.organization_id='11111111-1111-1111-1111-111111111111' AND b.code='BRD005'
  AND c.organization_id='11111111-1111-1111-1111-111111111111' AND c.code='PCT004'
  AND col.organization_id='11111111-1111-1111-1111-111111111111' AND col.code='CLR005'
  AND t.organization_id='11111111-1111-1111-1111-111111111111' AND t.code='TAX004'
  AND u.organization_id='11111111-1111-1111-1111-111111111111' AND u.code='unit001'
ON CONFLICT (organization_id, code) DO NOTHING;


-- product_models (parent product lookup by code)
INSERT INTO product_models (organization_id, code, name, description, product_id, sku, price, capacity, color, display_order, is_default, is_active, created_date, updated_date)
SELECT '11111111-1111-1111-1111-111111111111','MDL001','X7-Std','Standard variant',p.product_id,'AP-X7-STD',18500,'8 L','#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT
FROM products p WHERE p.organization_id='11111111-1111-1111-1111-111111111111' AND p.code='PRD001'
ON CONFLICT (organization_id, code) DO NOTHING;

INSERT INTO product_models (organization_id, code, name, description, product_id, sku, price, capacity, color, display_order, is_default, is_active, created_date, updated_date)
SELECT '11111111-1111-1111-1111-111111111111','MDL002','X7-Pro','Alkaline + TDS controller',p.product_id,'AP-X7-PRO',21500,'8 L','#10B981',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT
FROM products p WHERE p.organization_id='11111111-1111-1111-1111-111111111111' AND p.code='PRD001'
ON CONFLICT (organization_id, code) DO NOTHING;

INSERT INTO product_models (organization_id, code, name, description, product_id, sku, price, capacity, color, display_order, is_default, is_active, created_date, updated_date)
SELECT '11111111-1111-1111-1111-111111111111','MDL003','X7-Max','Copper + hot & cold',p.product_id,'AP-X7-MAX',26500,'10 L','#F59E0B',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT
FROM products p WHERE p.organization_id='11111111-1111-1111-1111-111111111111' AND p.code='PRD001'
ON CONFLICT (organization_id, code) DO NOTHING;

-- spare_parts (parent product + tax lookup)
INSERT INTO spare_parts (organization_id, code, name, description, parent_product_id, sku, mrp, sell_price, cost, stock, unit, tax_id, hsn, barcode_option, barcode, color, display_order, is_active, created_date, updated_date)
SELECT '11111111-1111-1111-1111-111111111111','SPR001','RO Membrane 75GPD','Water — replaceable',p.product_id,'SPR-ROM-75',850,850,520,320,'PCS',t.tax_id,'8421','auto','BC019283746528','#3B82F6',10,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT
FROM products p, taxes t
WHERE p.organization_id='11111111-1111-1111-1111-111111111111' AND p.code='PRD001'
  AND t.organization_id='11111111-1111-1111-1111-111111111111' AND t.code='TAX004'
ON CONFLICT (organization_id, code) DO NOTHING;

INSERT INTO spare_parts (organization_id, code, name, description, parent_product_id, sku, mrp, sell_price, cost, stock, unit, tax_id, hsn, barcode_option, barcode, color, display_order, is_active, created_date, updated_date)
SELECT '11111111-1111-1111-1111-111111111111','SPR002','Sediment Filter','Pre-filter',p.product_id,'SPR-SED',220,220,140,480,'PCS',t.tax_id,'8421','auto','BC028374619283','#10B981',20,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT
FROM products p, taxes t
WHERE p.organization_id='11111111-1111-1111-1111-111111111111' AND p.code='PRD001'
  AND t.organization_id='11111111-1111-1111-1111-111111111111' AND t.code='TAX004'
ON CONFLICT (organization_id, code) DO NOTHING;

INSERT INTO spare_parts (organization_id, code, name, description, parent_product_id, sku, mrp, sell_price, cost, stock, unit, tax_id, hsn, barcode_option, barcode, color, display_order, is_active, created_date, updated_date)
SELECT '11111111-1111-1111-1111-111111111111','SPR003','Compressor 1.5T','HVAC critical spare',p.product_id,'SPR-CMP-15T',14500,14500,9800,18,'PCS',t.tax_id,'8415','auto','BC039485726192','#F59E0B',30,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT
FROM products p, taxes t
WHERE p.organization_id='11111111-1111-1111-1111-111111111111' AND p.code='PRD003'
  AND t.organization_id='11111111-1111-1111-1111-111111111111' AND t.code='TAX005'
ON CONFLICT (organization_id, code) DO NOTHING;

INSERT INTO spare_parts (organization_id, code, name, description, parent_product_id, sku, mrp, sell_price, cost, stock, unit, tax_id, hsn, barcode_option, barcode, color, display_order, is_active, created_date, updated_date)
SELECT '11111111-1111-1111-1111-111111111111','SPR004','Battery 12V 7Ah','CCTV backup',p.product_id,'SPR-BAT-12V',1200,1200,780,92,'PCS',t.tax_id,'8507','auto','BC048572619283','#8B5CF6',40,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT
FROM products p, taxes t
WHERE p.organization_id='11111111-1111-1111-1111-111111111111' AND p.code='PRD004'
  AND t.organization_id='11111111-1111-1111-1111-111111111111' AND t.code='TAX004'
ON CONFLICT (organization_id, code) DO NOTHING;


-- locations
INSERT INTO locations (organization_id, code, name, description, main_areas, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','LOC001','North Zone','Delhi NCR + Punjab + Haryana',ARRAY['Delhi NCR','Punjab','Haryana'],'#3B82F6',10,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','LOC002','South Zone','KA + TN + KL + AP + TG',ARRAY['KA','TN','KL','AP','TG'],'#10B981',20,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','LOC003','West Zone','MH + GJ + GA',ARRAY['MH','GJ','GA'],'#F59E0B',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','LOC004','East Zone','WB + OD + Northeast',ARRAY['WB','OD','Northeast'],'#EC4899',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- customer_categories
INSERT INTO customer_categories (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','CCT001','Residential','Home customers','#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','CCT002','Commercial','Shops, offices, SMB','#10B981',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','CCT003','Industrial','Factories, plants','#F59E0B',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','CCT004','Government','Public sector & PSU','#EC4899',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- customer_types
INSERT INTO customer_types (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','CTP001','Individual','B2C walk-in customer','#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','CTP002','Business','B2B / GST-registered','#10B981',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','CTP003','Dealer','Reseller channel','#F59E0B',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','CTP004','Distributor','Regional distributor','#8B5CF6',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- customer_tags
INSERT INTO customer_tags (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','TAG001','VIP','High-value / priority','#EF4444',10,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','TAG002','Repeat Buyer','3+ orders in 12 months','#10B981',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','TAG003','At Risk','Payment or churn concern','#F59E0B',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','TAG004','New Lead','Onboarded < 30 days','#3B82F6',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- lead_sources
INSERT INTO lead_sources (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','SRC001','Website','Inbound web form','#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SRC002','Referral','Existing customer referral','#10B981',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SRC003','Google Ads','Paid search','#F59E0B',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SRC004','Walk-in','Store walk-in','#8B5CF6',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SRC005','Cold Call','Outbound cold outreach','#64748B',50,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;


-- lead_statuses
INSERT INTO lead_statuses (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','LST001','New','Newly captured','#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','LST002','Contacted','First contact made','#8B5CF6',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','LST003','Qualified','Meets ICP','#10B981',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','LST004','Proposal','Quotation shared','#F59E0B',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','LST005','Won','Converted to customer','#22C55E',50,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','LST006','Lost','Closed lost','#EF4444',60,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- follow_up_types
INSERT INTO follow_up_types (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','FUT001','Call','Phone call','#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','FUT002','Email','Email follow-up','#8B5CF6',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','FUT003','Meeting','In-person meeting','#F59E0B',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','FUT004','WhatsApp','WA chat','#10B981',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- follow_up_results
INSERT INTO follow_up_results (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','FUR001','Interested','Positive response','#10B981',10,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','FUR002','Not Interested','Not a fit','#EF4444',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','FUR003','Call Back Later','Reschedule','#F59E0B',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','FUR004','No Response','Unreachable','#64748B',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- priorities
INSERT INTO priorities (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','PRI001','Low','SLA relaxed','#64748B',10,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','PRI002','Medium','Standard SLA','#3B82F6',20,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','PRI003','High','Fast-track','#F59E0B',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','PRI004','Critical','P0 — immediate','#EF4444',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- lost_reasons
INSERT INTO lost_reasons (organization_id, code, name, description, display_order, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','LSR001','Price','Too expensive',10,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','LSR002','Competitor','Chose competitor',20,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','LSR003','Timing','Not the right time',30,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','LSR004','No Budget','Budget constraints',40,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','LSR005','No Need','Requirement dropped',50,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;


-- service_types
INSERT INTO service_types (organization_id, code, name, description, price, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','SVT001','Installation','New unit installation',800,'#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SVT002','Preventive Maintenance','Scheduled visit',400,'#10B981',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SVT003','Breakdown','Reactive repair',600,'#EF4444',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SVT004','AMC Visit','Under contract',0,'#F59E0B',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SVT005','Warranty','Under warranty',0,'#8B5CF6',50,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- complaint_types
INSERT INTO complaint_types (organization_id, code, name, description, display_order, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','CPT001','No Water Flow','RO / plumbing',10,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','CPT002','Leakage','Any product',20,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','CPT003','Not Cooling','HVAC / refrigeration',30,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','CPT004','Camera Offline','CCTV',40,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','CPT005','Noise','Motor / compressor',50,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- service_statuses
INSERT INTO service_statuses (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','SST001','Open','Newly created','#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SST002','Assigned','Technician assigned','#8B5CF6',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SST003','In Progress','Work started','#F59E0B',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SST004','On Hold','Awaiting parts','#EAB308',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SST005','Resolved','Marked resolved','#10B981',50,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SST006','Closed','Customer signed off','#22C55E',60,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- skills
INSERT INTO skills (organization_id, code, name, description, display_order, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','SKL001','RO Certified','Water purifier trained',10,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SKL002','HVAC L2','Split & VRF',20,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SKL003','Solar Installer','Rooftop kits',30,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SKL004','CCTV Networking','IP + NVR config',40,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- visit_types
INSERT INTO visit_types (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','VST001','On-site','Technician visits','#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','VST002','Remote','Phone/video support','#10B981',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','VST003','Pickup','Unit collected','#F59E0B',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;


-- amc_plans
INSERT INTO amc_plans (organization_id, code, name, description, visits, price, coverage, validity_months, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','AMC001','Silver — 2 Visits/yr','Labor only',2,2400,'Labor',12,'#94A3B8',10,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','AMC002','Gold — 4 Visits/yr','Labor + minor parts',4,4800,'Both',12,'#F59E0B',20,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','AMC003','Platinum — 6 Visits/yr','Labor + all parts',6,8400,'Both',12,'#8B5CF6',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- warranties
INSERT INTO warranties (organization_id, code, name, description, duration, coverage, visits, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','WRT001','1 Year Standard','Manufacturer default','1 year','parts plus labor',4,'#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','WRT002','2 Year Extended','Paid extended cover','2 years','parts plus labor',6,'#10B981',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','WRT003','3 Year Comprehensive','Parts + labor','3 years','parts plus labor',8,'#F59E0B',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- warranty_types
INSERT INTO warranty_types (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','WTY001','Manufacturer','OEM covered','#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','WTY002','Extended','Paid add-on','#10B981',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','WTY003','Comprehensive','Parts + labor','#8B5CF6',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- suppliers
INSERT INTO suppliers (organization_id, code, name, description, contact_person, phone, email, address, gstin, supplier_type, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','SPL001','A-1 Purifier Spares','OEM spare parts manufacturer','Ramesh Sharma','9876543210','sales@a1purifiers.com','Peenya Industrial Area, Bengaluru','29AAAAA1111A1Z1','Manufacturer','#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SPL002','Supreme Solar Systems','Solar water heaters & panels supplier','Anil K.','9900112233','info@supremesolar.in','Electronic City, Bengaluru','29BBBBB2222B2Z2','Distributor','#F59E0B',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SPL003','Daikin India Pvt Ltd','AC Units & compressors','Vikram Malhotra','9811223344','support@daikinindia.com','Gurugram, Haryana','06CCCCC3333C3Z3','Manufacturer','#10B981',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- warehouses
INSERT INTO warehouses (organization_id, code, name, description, address, incharge, capacity, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','WHS001','BLR-Main','Bengaluru main godown','Peenya Industrial, Bengaluru 560058','Ravi K.','12,000 sqft','#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','WHS002','HYD-Regional','Hyderabad regional','Balanagar, Hyderabad 500037','Sita R.','5,400 sqft','#8B5CF6',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','WHS003','CHN-Regional','Chennai regional','Ambattur, Chennai 600058','Muthu S.','4,800 sqft','#EC4899',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','WHS004','Van-01','Field service van 01','Mobile — BLR South','Rahul S.','80 sqft','#F59E0B',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;


-- barcodes
INSERT INTO barcodes (organization_id, code, name, description, product_sku, barcode, barcode_type, color, display_order, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','BCM001','RO Membrane 100 GPD','Water purifier spare','RM100','890123456789','Auto Generated','#3B82F6',10,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','BCM002','Sediment Filter 20in','Pre-filtration filter','SF20I','890123456790','Auto Generated','#10B981',20,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','BCM003','AquaPure X7','RO+UV 8L purifier','AP-X7-8L','890123456791','Auto Generated','#8B5CF6',30,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','BCM004','SecureCam Dome 4MP','Surveillance dome camera','SCD-4MP','890123456792','Enter Manually','#EC4899',40,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- stock_adjustment_reasons
INSERT INTO stock_adjustment_reasons (organization_id, code, name, description, display_order, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','SAR001','Damaged','Physical damage',10,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SAR002','Lost','Missing units',20,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SAR003','Return to Vendor','RMA',30,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SAR004','Cycle Count','Audit correction',40,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- discounts
INSERT INTO discounts (organization_id, code, name, description, discount_type, value, min_qty, max_amount, applies_to, valid_from, valid_to, stackable, auto_apply, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','DSC001','Festive 10%','Percentage off line total','Percentage',10,1,5000,'All Products',EXTRACT(EPOCH FROM '2026-04-01'::TIMESTAMP)::BIGINT,EXTRACT(EPOCH FROM '2026-06-30'::TIMESTAMP)::BIGINT,FALSE,FALSE,'#10B981',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','DSC002','Bulk Flat Rs.500','Fixed amount off','Flat',500,5,500,'HVAC',EXTRACT(EPOCH FROM '2026-01-01'::TIMESTAMP)::BIGINT,EXTRACT(EPOCH FROM '2026-12-31'::TIMESTAMP)::BIGINT,FALSE,FALSE,'#3B82F6',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','DSC003','Slab (10+ pcs)','Quantity-slab based','Bulk',15,10,20000,'Water Purifier',EXTRACT(EPOCH FROM '2026-01-01'::TIMESTAMP)::BIGINT,EXTRACT(EPOCH FROM '2026-12-31'::TIMESTAMP)::BIGINT,FALSE,FALSE,'#F59E0B',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- quotation_statuses
INSERT INTO quotation_statuses (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','QST001','Draft','In preparation','#64748B',10,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','QST002','Sent','Shared with customer','#3B82F6',20,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','QST003','Accepted','Won','#10B981',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','QST004','Rejected','Lost','#EF4444',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','QST005','Expired','Validity lapsed','#F59E0B',50,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- sales_statuses
INSERT INTO sales_statuses (organization_id, code, name, description, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','SLS001','Confirmed','PO received','#3B82F6',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SLS002','Dispatched','Shipped','#F59E0B',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SLS003','Delivered','Received by customer','#10B981',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','SLS004','Cancelled','Order cancelled','#EF4444',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;


-- payment_modes
INSERT INTO payment_modes (organization_id, code, name, description, payment_type, currency, gateway, charge, ledger_account, instant_settlement, color, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','PMD001','Cash','Physical cash','Cash','INR','—',0,'Cash Drawer',TRUE,'#10B981',10,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','PMD002','UPI','PhonePe/GPay/Paytm','UPI','INR','Razorpay UPI',0,'HDFC 4421',TRUE,'#8B5CF6',20,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','PMD003','Card','Credit / debit','Card','INR','Razorpay',1.8,'HDFC 4421',TRUE,'#3B82F6',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','PMD004','Bank Transfer','NEFT / RTGS / IMPS','Bank','INR','Direct Bank',0,'ICICI 8817',FALSE,'#F59E0B',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','PMD005','Cheque','Bank cheque','Bank','INR','—',0,'HDFC 4421',FALSE,'#64748B',50,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- expense_categories
INSERT INTO expense_categories (organization_id, code, name, description, display_order, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','EXC001','Fuel','Vehicle fuel',10,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','EXC002','Travel','Field travel',20,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','EXC003','Salaries','Payroll',30,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','EXC004','Rent','Office & warehouse',40,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','EXC005','Utilities','Power, internet',50,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- templates (Email + WhatsApp)
INSERT INTO templates (organization_id, code, name, description, channel, subject, body, language, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','EML001','Quotation Email','Sent with quote PDF','Email','Your quotation from Nexus','Hi {{customer}}, please find the attached quotation...','English',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','EML002','Invoice Email','Sent with invoice','Email','Invoice {{invoice_no}}','Hi {{customer}}, your invoice is enclosed...','English',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','WAT001','Ticket Assigned','Technician + ETA','WhatsApp','—','Hi {{customer}}, {{tech}} will visit at {{eta}}.','English',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','WAT002','Feedback Request','Post-service NPS','WhatsApp','—','How was your service? Rate 1–5.','English',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- number_series
INSERT INTO number_series (organization_id, code, name, description, invoice_type, prefix, format, display_order, is_default, is_active, created_date, updated_date)
VALUES
    ('11111111-1111-1111-1111-111111111111','NUM001','Invoice — INV/2026/####','Fiscal-year reset','Invoice','INV','INV/2026/####',10,TRUE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','NUM002','Quotation — QT/2026/####','Fiscal-year reset','Quotation','QT','QT/2026/####',20,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','NUM003','Service — SR/2026/####','Rolling','Service','SR','SR/2026/####',30,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('11111111-1111-1111-1111-111111111111','NUM004','Purchase — PO/2026/####','Rolling','Purchase','PO','PO/2026/####',40,FALSE,TRUE,EXTRACT(EPOCH FROM NOW())::BIGINT,EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (organization_id, code) DO NOTHING;

-- =============================================================================
-- END OF masters_schema.sql
-- Summary: Remaining (not-yet-implemented) master tables, all multi-tenant via
--   organization_id, with composite FKs to prevent cross-tenant references.
--   The 13 "ready" master tables (locations, colors, customer_categories,
--   customer_types, customer_tags, lead_sources, lead_statuses, follow_up_types,
--   follow_up_results, priorities, lost_reasons, brands, units) plus
--   master_audit_log and the fn_set_master_timestamps() trigger function have
--   been MOVED to POSTGRES_DB.sql and are intentionally NOT dropped/recreated
--   here. Run POSTGRES_DB.sql first on a fresh DB, then this file for the
--   remaining masters. Re-runnable (drops + ON CONFLICT DO NOTHING). Seed uses
--   demo org 11111111-1111-1111-1111-111111111111 — replace with a real org id
--   in prod.
-- =============================================================================


