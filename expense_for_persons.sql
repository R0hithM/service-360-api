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
