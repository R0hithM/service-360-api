CREATE TABLE IF NOT EXISTS public_enquiries (
    enquiry_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    enquiry_type      VARCHAR(30)  NOT NULL,
    full_name         VARCHAR(200) NOT NULL,
    organization_name VARCHAR(255),
    email             VARCHAR(255) NOT NULL,
    phone             VARCHAR(30),
    industry          VARCHAR(100),
    team_size         VARCHAR(50),
    subject           VARCHAR(255),
    message           TEXT,
    status            VARCHAR(30)  NOT NULL DEFAULT 'New',
    superadmin_notes  TEXT,
    created_date      BIGINT       NOT NULL
);

ALTER TABLE public_enquiries ADD COLUMN IF NOT EXISTS status VARCHAR(30) NOT NULL DEFAULT 'New';
ALTER TABLE public_enquiries ADD COLUMN IF NOT EXISTS superadmin_notes TEXT;

CREATE INDEX IF NOT EXISTS idx_public_enquiries_created_date
    ON public_enquiries (created_date DESC);
