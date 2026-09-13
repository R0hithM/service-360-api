-- =============================================================================
-- Service360 — Remaining Master Data Schema (TODO / not yet implemented)
-- File:        masters_schema.sql
-- Target DB:   PostgreSQL 13+
--
-- Implemented masters (DDL, FKs, org seed SP) now live in POSTGRES_DB.sql.
-- Run POSTGRES_DB.sql first. This file only holds remaining tables that do
-- not yet have APIs.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DROP TABLE IF EXISTS number_series CASCADE;
DROP TABLE IF EXISTS invoice_templates CASCADE;
DROP TABLE IF EXISTS templates CASCADE;
DROP TABLE IF EXISTS discounts CASCADE;
DROP TABLE IF EXISTS designations CASCADE;
DROP TABLE IF EXISTS barcodes CASCADE;
DROP TABLE IF EXISTS warehouses CASCADE;
DROP TABLE IF EXISTS product_models CASCADE;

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

-- warehouses [key=warehouse, kind=warehouse]
-- CREATE TABLE warehouses (
--     warehouse_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
--     organization_id UUID NOT NULL,
--     code            VARCHAR(50)  NOT NULL,
--     name            VARCHAR(255) NOT NULL,
--     description     TEXT,
--     address         TEXT,
--     incharge        VARCHAR(150),
--     capacity        VARCHAR(50),
--     display_order   INTEGER      NOT NULL DEFAULT 0,
--     color           VARCHAR(20),
--     is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
--     is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
--     created_date    BIGINT       NOT NULL,
--     updated_date    BIGINT       NOT NULL,
--     created_by      UUID,
--     updated_by      UUID,
--     CHECK (display_order >= 0),
--     CONSTRAINT fk_warehouses_organization FOREIGN KEY (organization_id)
--         REFERENCES organizations (organization_id) ON DELETE RESTRICT,
--     CONSTRAINT uq_warehouses_org_id   UNIQUE (organization_id, warehouse_id),
--     CONSTRAINT uq_warehouses_org_code UNIQUE (organization_id, code)
-- );

-- discounts [key=disc-type, kind=discount]
-- CREATE TABLE discounts (
--     discount_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
--     organization_id UUID NOT NULL,
--     code            VARCHAR(50)  NOT NULL,
--     name            VARCHAR(255) NOT NULL,
--     description     TEXT,
--     discount_type   VARCHAR(20)  NOT NULL DEFAULT 'Percentage',
--     value           NUMERIC(12,2) NOT NULL DEFAULT 0,
--     min_qty         INTEGER      NOT NULL DEFAULT 1,
--     max_amount      NUMERIC(12,2) NOT NULL DEFAULT 0,
--     applies_to      VARCHAR(100),
--     valid_from      BIGINT,
--     valid_to        BIGINT,
--     stackable       BOOLEAN      NOT NULL DEFAULT FALSE,
--     auto_apply      BOOLEAN      NOT NULL DEFAULT FALSE,
--     display_order   INTEGER      NOT NULL DEFAULT 0,
--     color           VARCHAR(20),
--     is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
--     is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
--     created_date    BIGINT       NOT NULL,
--     updated_date    BIGINT       NOT NULL,
--     created_by      UUID,
--     updated_by      UUID
-- );

-- templates [key=tpl-email|tpl-wa, kind=template]
-- CREATE TABLE templates (
--     template_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
--     organization_id UUID NOT NULL,
--     code            VARCHAR(50)  NOT NULL,
--     name            VARCHAR(255) NOT NULL,
--     description     TEXT,
--     channel         VARCHAR(20)  NOT NULL,
--     subject         VARCHAR(255),
--     body            TEXT,
--     language        VARCHAR(30)  NOT NULL DEFAULT 'English',
--     display_order   INTEGER      NOT NULL DEFAULT 0,
--     color           VARCHAR(20),
--     is_default      BOOLEAN      NOT NULL DEFAULT FALSE,
--     is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
--     created_date    BIGINT       NOT NULL,
--     updated_date    BIGINT       NOT NULL,
--     created_by      UUID,
--     updated_by      UUID
-- );

-- invoice_templates [key=inv-tpl, kind=generic]
-- CREATE TABLE invoice_templates (
--     invoice_template_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
--     organization_id     UUID NOT NULL,
--     code                 VARCHAR(50)  NOT NULL,
--     name                 VARCHAR(255) NOT NULL,
--     description          TEXT,
--     template_type        VARCHAR(20),
--     layout               VARCHAR(20),
--     features             JSONB,
--     display_order        INTEGER      NOT NULL DEFAULT 0,
--     color                VARCHAR(20),
--     is_default           BOOLEAN      NOT NULL DEFAULT FALSE,
--     is_active            BOOLEAN      NOT NULL DEFAULT TRUE,
--     created_date         BIGINT       NOT NULL,
--     updated_date         BIGINT       NOT NULL,
--     created_by           UUID,
--     updated_by           UUID
-- );

-- number_series [key=num-series, kind=generic]
-- CREATE TABLE number_series (
--     number_series_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
--     organization_id   UUID NOT NULL,
--     code              VARCHAR(50)  NOT NULL,
--     name              VARCHAR(255) NOT NULL,
--     description       TEXT,
--     invoice_type       VARCHAR(20),
--     prefix            VARCHAR(20),
--     format            VARCHAR(100),
--     display_order     INTEGER      NOT NULL DEFAULT 0,
--     color             VARCHAR(20),
--     is_default        BOOLEAN      NOT NULL DEFAULT FALSE,
--     is_active         BOOLEAN      NOT NULL DEFAULT TRUE,
--     created_date      BIGINT       NOT NULL,
--     updated_date      BIGINT       NOT NULL,
--     created_by        UUID,
--     updated_by        UUID
-- );

-- =============================================================================
-- Remaining unimplemented: warehouses, discounts, templates, invoice_templates,
-- number_series, barcodes, product_models, designations.
-- =============================================================================
