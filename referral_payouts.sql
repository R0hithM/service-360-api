-- ===========================================================================
-- Referral Payouts Schema (Wallet / Clubbed Commission Redemptions)
-- Module: Referrals (Service 360 ERP)
-- Table: referral_payouts
-- Entity: src/models/entities/referral-payout.ts
-- ===========================================================================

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
