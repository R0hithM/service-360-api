-- ===========================================================================
-- Migration: Manual Next Service Date Workflow (Warranty, AMC & Paid Services)
-- Safe, idempotent migration preserving real service history while retiring
-- auto-generated future scheduler cards.
-- ===========================================================================

BEGIN;

-- 1. Add tracking columns to existing tables
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS next_service_date VARCHAR(30);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS last_completed_service_date VARCHAR(30);
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS next_service_date_updated_at BIGINT;
ALTER TABLE customer_products ADD COLUMN IF NOT EXISTS next_service_date_updated_by VARCHAR(150);

ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS next_service_date VARCHAR(30);
ALTER TABLE customer_amc_contracts ADD COLUMN IF NOT EXISTS next_service_date VARCHAR(30);
ALTER TABLE customer_amc_contracts ALTER COLUMN payment_method TYPE VARCHAR(255);

CREATE INDEX IF NOT EXISTS idx_cust_prod_next_service_date
  ON customer_products (organization_id, next_service_date)
  WHERE is_deleted = FALSE;

-- 2. Create Next Service Date History table
CREATE TABLE IF NOT EXISTS next_service_date_history (
    history_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL,
    customer_id         UUID NOT NULL,
    customer_product_id UUID NOT NULL,
    service_request_id  UUID,
    amc_contract_id     UUID,
    service_category    VARCHAR(30) NOT NULL,
    previous_date       VARCHAR(30),
    new_date            VARCHAR(30) NOT NULL,
    change_source       VARCHAR(40) NOT NULL,
    reason              TEXT,
    changed_by          VARCHAR(150),
    changed_by_id       UUID,
    changed_at          BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nsd_history_org_product ON next_service_date_history (organization_id, customer_product_id);
CREATE INDEX IF NOT EXISTS idx_nsd_history_org_customer ON next_service_date_history (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_nsd_history_new_date ON next_service_date_history (organization_id, new_date);
CREATE INDEX IF NOT EXISTS idx_nsd_history_category ON next_service_date_history (organization_id, service_category);

-- 3. Backfill last_completed_service_date from actual approved completed service requests
UPDATE customer_products cp
SET last_completed_service_date = sub.last_date
FROM (
  SELECT
    csr.customer_product_id,
    MAX(LEFT(COALESCE(csr.completed_date, csr.scheduled_date), 10)) AS last_date
  FROM customer_service_requests csr
  WHERE csr.is_deleted = FALSE
    AND csr.customer_product_id IS NOT NULL
    AND csr.status = 'Completed'
    AND COALESCE(csr.approval_status, 'approved') = 'approved'
    AND LOWER(TRIM(csr.service_category)) <> 'installation'
    AND COALESCE(csr.completed_date, csr.scheduled_date) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
  GROUP BY csr.customer_product_id
) sub
WHERE cp.customer_product_id = sub.customer_product_id
  AND cp.last_completed_service_date IS NULL;

-- 4. Backfill next_service_date only from reliable existing records:
--    (a) earliest open (Scheduled/Assigned/In Progress) service request
--    (b) otherwise explicit first_service_date if no later completed service exists
UPDATE customer_products cp
SET next_service_date = COALESCE(
  (
    SELECT LEFT(csr.scheduled_date, 10)
    FROM customer_service_requests csr
    WHERE csr.organization_id = cp.organization_id
      AND csr.customer_product_id = cp.customer_product_id
      AND csr.is_deleted = FALSE
      AND csr.status IN ('Scheduled', 'Assigned', 'In Progress')
      AND csr.scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
    ORDER BY LEFT(csr.scheduled_date, 10) ASC
    LIMIT 1
  ),
  CASE
    WHEN cp.first_service_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
         AND (cp.last_completed_service_date IS NULL OR cp.first_service_date > cp.last_completed_service_date)
    THEN LEFT(cp.first_service_date, 10)
    ELSE NULL
  END
)
WHERE cp.is_deleted = FALSE
  AND cp.next_service_date IS NULL;

-- 5. Archive unlinked auto-generated future scheduler rows (preserving all completed & linked rows)
UPDATE customer_warranty_services
SET is_deleted = TRUE,
    cancellation_reason = COALESCE(cancellation_reason, 'Retired auto-generated future scheduler card')
WHERE is_deleted = FALSE
  AND status IN ('Upcoming', 'Scheduled')
  AND service_request_id IS NULL;

UPDATE amc_service_visits
SET is_deleted = TRUE,
    cancellation_reason = COALESCE(cancellation_reason, 'Retired auto-generated future scheduler card')
WHERE is_deleted = FALSE
  AND status IN ('Upcoming', 'Scheduled')
  AND service_request_id IS NULL;

COMMIT;
