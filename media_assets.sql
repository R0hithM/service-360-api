-- ===========================================================================
-- Media Assets Schema
-- Module: Media (generic file/image storage backed by Cloudflare R2)
-- Tables: media_assets
-- Source of Truth & Deployment Order:
--   1. POSTGRES_DB.sql (and db.sql) is the canonical full-schema script.
--   2. This file is idempotent and is also executed by src/config/db.ts at startup.
-- Entity: src/models/entities/media-asset.ts
--
-- One row per stored object. Rows are polymorphic over (entity_type, entity_id)
-- so any module (products, customers, damage reports, ...) can own media
-- without schema changes. entity_id IS NULL means "uploaded, not yet attached"
-- (pending); pending rows older than 24h are purged by MediaService.
-- ===========================================================================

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
