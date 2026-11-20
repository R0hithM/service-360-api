-- ===========================================================================
-- Complaints Schema & Lifecycle Tracking
-- Module: Customer Support, Field Service Scheduling & Ticketing (Service 360 ERP)
-- Table: complaints
-- Entity: src/models/entities/complaint.ts
-- Router: src/modules/complaints/complaint.router.ts
-- ===========================================================================

CREATE TABLE IF NOT EXISTS complaints (
    complaint_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID NOT NULL,
    complaint_number     VARCHAR(50) NOT NULL, -- e.g. 'CMP-10001'
    customer_type        VARCHAR(20) NOT NULL DEFAULT 'Existing', -- 'Existing' | 'Guest'
    customer_id          UUID,                 -- NULL for Guest customers
    customer_name        VARCHAR(150) NOT NULL,
    customer_phone       VARCHAR(50) NOT NULL,
    customer_email       VARCHAR(150),
    customer_address     TEXT,
    subject              TEXT NOT NULL,
    priority             VARCHAR(30) NOT NULL DEFAULT 'Medium', -- 'Low' | 'Medium' | 'High' | 'Critical'
    status               VARCHAR(50) NOT NULL DEFAULT 'Open',   -- 'Open' | 'Assigned' | 'In Progress' | 'Resolved' | 'Cancelled'
    assigned_agent_id    UUID,                 -- references staff_members(staff_member_id)
    assigned_agent_name  VARCHAR(150),
    scheduled_date       VARCHAR(30),
    time_slot            VARCHAR(50),
    remarks              TEXT NOT NULL,
    service_request_id   UUID,                 -- references customer_service_requests(service_request_id)
    history              JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_deleted           BOOLEAN NOT NULL DEFAULT FALSE,
    created_by           UUID,
    updated_by           UUID,
    created_date         BIGINT NOT NULL,
    updated_date         BIGINT NOT NULL,

    CONSTRAINT fk_complaints_org FOREIGN KEY (organization_id)
        REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    CONSTRAINT fk_complaints_customer FOREIGN KEY (customer_id)
        REFERENCES customers (customer_id) ON DELETE SET NULL,
    CONSTRAINT fk_complaints_technician FOREIGN KEY (assigned_agent_id)
        REFERENCES staff_members (staff_member_id) ON DELETE SET NULL,
    CONSTRAINT fk_complaints_sr FOREIGN KEY (service_request_id)
        REFERENCES customer_service_requests (service_request_id) ON DELETE SET NULL
);

-- Performance & Multi-Tenant Query Indexes
CREATE INDEX IF NOT EXISTS idx_complaints_org ON complaints (organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_complaints_org_num ON complaints (organization_id, complaint_number);
CREATE INDEX IF NOT EXISTS idx_complaints_customer ON complaints (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_complaints_priority ON complaints (organization_id, priority);
CREATE INDEX IF NOT EXISTS idx_complaints_cust_type ON complaints (organization_id, customer_type);
CREATE INDEX IF NOT EXISTS idx_complaints_sr ON complaints (service_request_id);
CREATE INDEX IF NOT EXISTS idx_complaints_created ON complaints (created_date DESC);

-- Safe Migration for Existing Deployments
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS customer_type VARCHAR(20) NOT NULL DEFAULT 'Existing';
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS scheduled_date VARCHAR(30);
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS time_slot VARCHAR(50);
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS service_request_id UUID;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS history JSONB NOT NULL DEFAULT '[]'::jsonb;
