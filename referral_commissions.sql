-- ===========================================================================
-- Referral Commissions Schema (Transaction-Level Product Commission Ledger)
-- Module: Referrals (Service 360 ERP)
-- Table: referral_commissions
-- Entity: src/models/entities/referral-commission.ts
-- ===========================================================================

CREATE TABLE IF NOT EXISTS referral_commissions (
    referral_commission_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id          UUID           NOT NULL,
    referral_id              UUID           NOT NULL,
    customer_id              UUID,
    invoice_id               UUID,
    invoice_number           VARCHAR(100),
    customer_product_id      UUID,
    product_id               UUID,
    product_name             VARCHAR(255)   NOT NULL,
    sku                      VARCHAR(100),
    invoice_line_key         VARCHAR(100)   NOT NULL,
    quantity                 NUMERIC(12, 2) NOT NULL DEFAULT 1,
    unit_selling_price       NUMERIC(12, 2) NOT NULL DEFAULT 0,
    taxable_value            NUMERIC(12, 2) NOT NULL DEFAULT 0,
    commission_type          VARCHAR(20)    NOT NULL,
    commission_rate_or_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    commission_amount        NUMERIC(12, 2) NOT NULL DEFAULT 0,
    status                   VARCHAR(20)    NOT NULL DEFAULT 'Pending',
    approved_by              UUID,
    approved_at              BIGINT,
    paid_at                  BIGINT,
    payment_mode             VARCHAR(50),
    payment_reference        VARCHAR(150),
    payment_notes            TEXT,
    reversed_at              BIGINT,
    reversal_reason          TEXT,
    reversed_by              UUID,
    sale_date                VARCHAR(30)    NOT NULL,
    created_by               UUID,
    updated_by               UUID,
    created_date             BIGINT         NOT NULL,
    updated_date             BIGINT         NOT NULL,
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

-- ---------------------------------------------------------------------------
-- Idempotent migration snippet for existing databases
-- ---------------------------------------------------------------------------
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
