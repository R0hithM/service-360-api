-- ===========================================================================
-- Referrals Schema (Referral Partners, Advocates & Profiles)
-- Module: Referrals (Service 360 ERP)
-- Table: referrals
-- Entity: src/models/entities/referral.ts
-- Sequence Code Prefix: REF (e.g. REF00001)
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
    staff_member_id    UUID,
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
CREATE UNIQUE INDEX IF NOT EXISTS uq_referrals_org_staff
    ON referrals (organization_id, staff_member_id) WHERE staff_member_id IS NOT NULL AND is_deleted = FALSE;
