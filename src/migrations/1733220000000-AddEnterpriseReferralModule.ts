import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEnterpriseReferralModule1733220000000 implements MigrationInterface {
  name = 'AddEnterpriseReferralModule1733220000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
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
        CONSTRAINT chk_ref_comm_status CHECK (status IN ('Pending', 'Approved', 'Completed', 'Paid', 'On Hold', 'Reversed')),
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
      UPDATE products
         SET referral_commission_enabled = TRUE
       WHERE referral_reward_value IS NOT NULL AND referral_reward_value > 0;

      UPDATE leads l
         SET referral_id = NULL
       WHERE l.referral_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM referrals r WHERE r.referral_id = l.referral_id);

      UPDATE customers c
         SET referral_id = NULL
       WHERE c.referral_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM referrals r WHERE r.referral_id = c.referral_id);

      UPDATE customer_products cp
         SET lead_source_id = NULL
       WHERE cp.lead_source_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM lead_sources ls WHERE ls.lead_source_id = cp.lead_source_id);

      UPDATE customer_products cp
         SET referral_id = NULL
       WHERE cp.referral_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM referrals r WHERE r.referral_id = cp.referral_id);

      UPDATE invoices i
         SET sales_lead_source_id = NULL
       WHERE i.sales_lead_source_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM lead_sources ls WHERE ls.lead_source_id = i.sales_lead_source_id);

      UPDATE invoices i
         SET sales_referral_id = NULL
       WHERE i.sales_referral_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM referrals r WHERE r.referral_id = i.sales_referral_id);

      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_leads_referral') THEN
          ALTER TABLE leads
            ADD CONSTRAINT fk_leads_referral FOREIGN KEY (referral_id)
            REFERENCES referrals (referral_id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_customers_referral') THEN
          ALTER TABLE customers
            ADD CONSTRAINT fk_customers_referral FOREIGN KEY (referral_id)
            REFERENCES referrals (referral_id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_customer_products_lead_source') THEN
          ALTER TABLE customer_products
            ADD CONSTRAINT fk_customer_products_lead_source FOREIGN KEY (lead_source_id)
            REFERENCES lead_sources (lead_source_id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_customer_products_referral') THEN
          ALTER TABLE customer_products
            ADD CONSTRAINT fk_customer_products_referral FOREIGN KEY (referral_id)
            REFERENCES referrals (referral_id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_invoices_sales_lead_source') THEN
          ALTER TABLE invoices
            ADD CONSTRAINT fk_invoices_sales_lead_source FOREIGN KEY (sales_lead_source_id)
            REFERENCES lead_sources (lead_source_id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_invoices_sales_referral') THEN
          ALTER TABLE invoices
            ADD CONSTRAINT fk_invoices_sales_referral FOREIGN KEY (sales_referral_id)
            REFERENCES referrals (referral_id) ON DELETE SET NULL;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE invoices DROP CONSTRAINT IF EXISTS fk_invoices_sales_referral;
      ALTER TABLE invoices DROP CONSTRAINT IF EXISTS fk_invoices_sales_lead_source;
      ALTER TABLE customer_products DROP CONSTRAINT IF EXISTS fk_customer_products_referral;
      ALTER TABLE customer_products DROP CONSTRAINT IF EXISTS fk_customer_products_lead_source;
      ALTER TABLE customers DROP CONSTRAINT IF EXISTS fk_customers_referral;
      ALTER TABLE leads DROP CONSTRAINT IF EXISTS fk_leads_referral;

      DROP TABLE IF EXISTS referral_payouts;
      DROP TABLE IF EXISTS referral_commissions;
      DROP TABLE IF EXISTS referrals;

      ALTER TABLE products DROP COLUMN IF EXISTS referral_reward_value;
      ALTER TABLE products DROP COLUMN IF EXISTS referral_reward_type;
      ALTER TABLE products DROP COLUMN IF EXISTS referral_commission_enabled;

      ALTER TABLE invoices DROP COLUMN IF EXISTS sales_source_name;
      ALTER TABLE invoices DROP COLUMN IF EXISTS sales_referral_id;
      ALTER TABLE invoices DROP COLUMN IF EXISTS sales_lead_source_id;
      ALTER TABLE invoices DROP COLUMN IF EXISTS sales_source_type;

      ALTER TABLE customer_products DROP COLUMN IF EXISTS referral_id;
      ALTER TABLE customer_products DROP COLUMN IF EXISTS lead_source_id;
      ALTER TABLE customer_products DROP COLUMN IF EXISTS source_type;

      ALTER TABLE customers DROP COLUMN IF EXISTS referral_id;
      ALTER TABLE customers DROP COLUMN IF EXISTS customer_source_type;

      ALTER TABLE leads DROP COLUMN IF EXISTS referrer_phone;
      ALTER TABLE leads DROP COLUMN IF EXISTS referrer_name;
      ALTER TABLE leads DROP COLUMN IF EXISTS referral_id;
      ALTER TABLE leads DROP COLUMN IF EXISTS source_type;

      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM leads WHERE lead_source_id IS NULL) THEN
          ALTER TABLE leads ALTER COLUMN lead_source_id SET NOT NULL;
        END IF;
      END $$;
    `);
  }
}
