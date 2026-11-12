-- ===========================================================================
-- Expense Management Schema (Expenses & Operational Claims)
-- Module: Finance & Accounting (Service 360 ERP)
-- Table: expenses
-- Entity: src/models/entities/expense.ts
-- Sequence Code Prefix: EXP (e.g. EXP-2026-0001)
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. expenses (one row per employee/technician/office expense voucher)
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

-- Ensure `code` column exists if table was created previously without it
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'expenses' AND column_name = 'code'
    ) THEN
        ALTER TABLE expenses ADD COLUMN code VARCHAR(50);
        UPDATE expenses SET code = expense_number WHERE code IS NULL;
        ALTER TABLE expenses ALTER COLUMN code SET NOT NULL;
        ALTER TABLE expenses ADD CONSTRAINT uq_expenses_org_code UNIQUE (organization_id, code);
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Performance & Multi-Tenant Query Indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_expenses_organization_id ON expenses (organization_id);
CREATE INDEX IF NOT EXISTS idx_expenses_created_date    ON expenses (organization_id, created_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_expense_date    ON expenses (organization_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_category        ON expenses (organization_id, expense_category);
CREATE INDEX IF NOT EXISTS idx_expenses_expense_for     ON expenses (organization_id, expense_for);
CREATE INDEX IF NOT EXISTS idx_expenses_technician      ON expenses (organization_id, technician_id) WHERE technician_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_expenses_search          ON expenses (organization_id, code, paid_by);

-- ---------------------------------------------------------------------------
-- 3. Automatic Timestamps Trigger (created_date / updated_date)
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_expenses_ts ON expenses;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_set_master_timestamps') THEN
        CREATE TRIGGER trg_expenses_ts BEFORE INSERT OR UPDATE ON expenses
            FOR EACH ROW EXECUTE FUNCTION fn_set_master_timestamps();
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Register Code Sequence 'EXP' (EXP-2026-0001 style) for all organizations
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    r RECORD;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_upsert_org_code_sequence') THEN
        FOR r IN SELECT organization_id FROM organizations LOOP
            PERFORM fn_upsert_org_code_sequence(r.organization_id, 'expenses', 'EXP');
        END LOOP;
    END IF;
END $$;
