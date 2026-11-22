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
