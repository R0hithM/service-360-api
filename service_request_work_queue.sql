-- ===========================================================================
-- Service Calls Work-Queue & Payment Settlement Schema
-- Module: Customer Service Requests (Service 360 ERP)
-- ===========================================================================

ALTER TABLE customer_service_requests
    ADD COLUMN IF NOT EXISTS payment_status VARCHAR(30) NOT NULL DEFAULT 'not_applicable',
    ADD COLUMN IF NOT EXISTS collected_at BIGINT,
    ADD COLUMN IF NOT EXISTS settled_at BIGINT,
    ADD COLUMN IF NOT EXISTS received_by VARCHAR(150),
    ADD COLUMN IF NOT EXISTS received_by_id UUID,
    ADD COLUMN IF NOT EXISTS cancelled_by VARCHAR(150),
    ADD COLUMN IF NOT EXISTS cancelled_by_id UUID,
    ADD COLUMN IF NOT EXISTS started_at BIGINT,
    ADD COLUMN IF NOT EXISTS product_verified BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS barcode_verified BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS barcode_verification_method VARCHAR(30),
    ADD COLUMN IF NOT EXISTS verified_serial_code VARCHAR(120),
    ADD COLUMN IF NOT EXISTS barcode_verified_at BIGINT;

ALTER TABLE customer_warranty_services
    ADD COLUMN IF NOT EXISTS service_request_id UUID,
    ADD COLUMN IF NOT EXISTS invoice_id UUID,
    ADD COLUMN IF NOT EXISTS invoice_number VARCHAR(100);

ALTER TABLE amc_service_visits
    ADD COLUMN IF NOT EXISTS service_request_id UUID,
    ADD COLUMN IF NOT EXISTS invoice_id UUID,
    ADD COLUMN IF NOT EXISTS invoice_number VARCHAR(100);

ALTER TABLE customer_products
    ADD COLUMN IF NOT EXISTS installed_image_url TEXT;

CREATE INDEX IF NOT EXISTS idx_csr_org_payment_status
    ON customer_service_requests (organization_id, payment_status)
    WHERE is_deleted = FALSE;

-- Idempotent backfill for existing Completed service calls where payment_status is still default
UPDATE customer_service_requests
SET payment_status = CASE
      WHEN COALESCE(customer_balance_due, 0) > 0 THEN 'customer_unpaid'
      WHEN COALESCE(customer_paid_amount, 0) > 0
       AND COALESCE(office_verified_cash, cash_handed_over, 0) < COALESCE(customer_paid_amount, 0)
        THEN 'with_technician'
      WHEN COALESCE(customer_paid_amount, 0) > 0 THEN 'settled'
      ELSE 'not_applicable'
    END
WHERE status = 'Completed'
  AND payment_status = 'not_applicable'
  AND (
    COALESCE(customer_balance_due, 0) > 0
    OR COALESCE(customer_paid_amount, 0) > 0
  );

CREATE TABLE IF NOT EXISTS service_request_audit_logs (
    audit_log_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id    UUID         NOT NULL,
    service_request_id UUID         NOT NULL,
    action             VARCHAR(60)  NOT NULL,
    from_status        VARCHAR(60),
    to_status          VARCHAR(60),
    notes              TEXT,
    actor_user_id      UUID,
    actor_name         VARCHAR(150),
    created_date       BIGINT       NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sr_audit_org_req
    ON service_request_audit_logs (organization_id, service_request_id);

CREATE INDEX IF NOT EXISTS idx_sr_audit_created
    ON service_request_audit_logs (organization_id, created_date DESC);
