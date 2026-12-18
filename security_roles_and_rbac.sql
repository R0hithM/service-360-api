-- ===========================================================================
-- Security Roles & Micro-Level RBAC Schema (idempotent)
-- Separates Security / RBAC roles from Staff Master roles (`roles` table).
-- ===========================================================================

CREATE TABLE IF NOT EXISTS security_roles (
    security_role_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  UUID NOT NULL REFERENCES organizations (organization_id) ON DELETE RESTRICT,
    code             VARCHAR(60)  NOT NULL,
    name             VARCHAR(100) NOT NULL,
    description      TEXT,
    color            VARCHAR(20)  NOT NULL DEFAULT '#3B82F6',
    is_permanent     BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active        BOOLEAN      NOT NULL DEFAULT TRUE,
    created_date     BIGINT       NOT NULL,
    updated_date     BIGINT       NOT NULL,
    created_by       UUID,
    updated_by       UUID,
    CONSTRAINT uq_security_roles_org_code UNIQUE (organization_id, code),
    CONSTRAINT uq_security_roles_org_name UNIQUE (organization_id, name)
);

CREATE INDEX IF NOT EXISTS idx_security_roles_organization_id
    ON security_roles (organization_id);

CREATE TABLE IF NOT EXISTS security_role_permissions (
    security_role_id UUID NOT NULL REFERENCES security_roles (security_role_id) ON DELETE CASCADE,
    permission_id    UUID NOT NULL REFERENCES permissions (permission_id) ON DELETE CASCADE,
    PRIMARY KEY (security_role_id, permission_id)
);

-- Link users to security_roles and optionally to staff_members
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS security_role_id UUID REFERENCES security_roles (security_role_id) ON DELETE RESTRICT;

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS staff_member_id UUID REFERENCES staff_members (staff_member_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_users_security_role_id
    ON users (security_role_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_org_staff_member_id
    ON users (organization_id, staff_member_id)
    WHERE staff_member_id IS NOT NULL;

-- ===========================================================================
-- Micro-level UI & API Permission Catalog (42 keys across 6 modules)
-- ===========================================================================
INSERT INTO permissions (code, name, description, module, created_date) VALUES
    -- Overview
    ('dashboard:view',            'View Dashboard',                    'Access main ERP dashboard KPIs and quick metrics',     'overview',   EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('summary:view',              'View Summary',                      'Access executive summary and operational overview',    'overview',   EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('notifications:view',        'View & Receive Notifications',      'Receive staff punch-in/out, service completion & support alerts', 'overview', EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Sales & CRM
    ('leads:view',                'View Leads & Funnel',               'Read CRM leads list, funnel, and lead details',        'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('leads:create',              'Create & Bulk Upload Leads',        'Add new leads and import leads via bulk upload',       'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('leads:edit',                'Edit Leads & Follow-ups',           'Update lead status, notes, and log follow-ups',        'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('leads:convert',             'Convert Leads to Customers',        'Convert qualified leads into customer accounts',       'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('customers:view',            'View Customers & Profiles',         'View customer directory, profiles, and guest lookups', 'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('customers:manage',          'Create/Edit Customers & Products',  'Register/edit customers and add customer products',    'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('quotations:view',           'View Quotations',                   'View sales quotations and line-item proposals',        'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('quotations:create',         'Create & Edit Quotations',          'Draft, edit, and share customer quotations',           'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('quotations:approve_discount','Approve Quotation Discounts',      'Authorize custom discounts above baseline limits',     'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('sales:view',                'View Sales Orders',                 'View sales order list and order statuses',             'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('sales:create',              'Create & Edit Sales Orders',        'Create and update customer sales orders',              'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('referrals:view',            'View Referrals & Commissions',      'View referral partners and commission summaries',      'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('referrals:manage',          'Manage Referrals & Payouts',        'Add referral partners and record payouts',             'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Operations
    ('inventory:view',            'View Inventory & Stock',            'Check product and spare part stock levels',            'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('inventory:adjust',          'Adjust Stock & Catalog',            'Adjust stock quantities and manage products/spares',   'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:view',             'View Service Calls & Parts Tracker','View service requests, service list, and parts tracker','operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:create',           'Create Service Requests',           'Log new installation, maintenance, or repair calls',   'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:assign',           'Dispatch Techs, Calendar & Routes', 'Assign technicians, manage calendar and route plans',  'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:close',            'Execute & Close Service Calls',     'Complete assigned calls, checklists, and closures',    'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Contracts
    ('amc:view',                  'View AMC Contracts',                'View active and expired AMC contracts',                'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('amc:manage',                'Create & Renew AMC Contracts',      'Create, renew, and manage AMC contracts',            'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('warranty:view',             'View Warranties',                   'Check product and spare part warranty coverage',       'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('complaints:view',           'View Complaints',                   'View customer complaints and SLA status',              'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('complaints:manage',         'Create & Resolve Complaints',       'Log, assign, and resolve customer complaints',         'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Finance
    ('billing:view',              'View Invoices & Credit Notes',      'View tax invoices and credit notes',                   'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('billing:create',            'Generate Invoices & Returns',       'Create GST invoices, sales returns, and credit notes', 'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('payments:view',             'View Payments, Dues & EMI',         'Review payment logs, due payments, and EMI schedules', 'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('payments:collect',          'Collect Payments & Settlements',    'Record customer payments and staff cash handovers',    'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('payments:refund',           'Issue Refunds',                     'Process cancellation refunds and settlements',         'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('expenses:view',             'View Expenses',                     'View staff and business expense claims',               'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('expenses:approve',          'Approve Staff Expense Claims',      'Approve or reject submitted expense claims',           'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('purchase:view',             'View Purchases & Suppliers',        'View purchase orders, suppliers, and request orders',  'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('purchase:manage',           'Create/Edit Purchases & Suppliers', 'Create purchase orders, drafts, and manage suppliers', 'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Admin
    ('staff:view',                'View Staff List & Performance',     'View staff directory, attendance, and performance',    'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('staff:manage',              'Create & Edit Staff Profiles',      'Onboard/edit staff, set targets, and manage leaves',   'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('users:view',                'View Users & Roles',                'View registered system users and role assignments',    'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('users:manage',              'Register Users & Reset Passwords',  'Register new users, edit status, and reset passwords', 'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('roles:manage',              'Manage Security Roles & Permissions','Create custom security roles and edit permissions',   'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('masters:view',              'View System Masters',               'View master tables and lookup values',                 'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('masters:manage',            'Edit System Masters',               'Create and edit system master records',                'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('reports:view',              'View GST & Financial Reports',      'Access GST filings and business reports',              'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('audit:view',                'View Audit Trail Logs',             'Inspect system activity and audit trail logs',         'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('settings:manage',           'Modify ERP & Invoice Settings',     'Configure organization, tax, and invoice settings',    'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    module = EXCLUDED.module;

-- ===========================================================================
-- Idempotent Stored Procedure: Seed 6 Permanent Security Roles per Org
-- ===========================================================================
CREATE OR REPLACE PROCEDURE sp_seed_organization_security_roles(p_organization_id UUID)
LANGUAGE plpgsql
AS $$
DECLARE
    v_now BIGINT := EXTRACT(EPOCH FROM NOW())::BIGINT;
    v_admin_id UUID;
    v_branch_mgr_id UUID;
    v_sales_exec_id UUID;
    v_tech_id UUID;
    v_accounts_id UUID;
    v_support_id UUID;
BEGIN
    -- 1. Administrator
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'ADMINISTRATOR', 'Administrator', 'Unrestricted master access to all ERP modules, branch configuration, settings, and staff audit trails.', '#EF4444', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_admin_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'ADMINISTRATOR';

    -- 2. Branch Manager
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'BRANCH_MANAGER', 'Branch Manager', 'End-to-end branch supervisor. Manages local inventory stock level adjustments, service dispatches, and invoicing.', '#3B82F6', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_branch_mgr_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'BRANCH_MANAGER';

    -- 3. Sales Executive
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'SALES_EXECUTIVE', 'Sales Executive', 'Standard CRM lead capture pipeline, quotation generation, and converting leads to accounts.', '#10B981', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_sales_exec_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'SALES_EXECUTIVE';

    -- 4. Service Technician
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'SERVICE_TECHNICIAN', 'Service Technician', 'Workforce field app logins. View assigned installations, upload service checklist reports, and check parts availability.', '#F59E0B', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_tech_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'SERVICE_TECHNICIAN';

    -- 5. Accounts
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'ACCOUNTS', 'Accounts', 'Core billing audits, payment approvals, tracking business expenses, and compiling tax invoices.', '#8B5CF6', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_accounts_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'ACCOUNTS';

    -- 6. Support Agent
    INSERT INTO security_roles (organization_id, code, name, description, color, is_permanent, is_active, created_date, updated_date)
    VALUES (p_organization_id, 'SUPPORT_AGENT', 'Support Agent', 'Customer service desk logins. Handle client complaints, schedule preventive visits, and check AMC coverage.', '#EC4899', TRUE, TRUE, v_now, v_now)
    ON CONFLICT (organization_id, code) DO NOTHING;
    SELECT security_role_id INTO v_support_id FROM security_roles WHERE organization_id = p_organization_id AND code = 'SUPPORT_AGENT';

    -- Seed default permissions only if the role currently has none (preserves admin customizations)
    IF v_admin_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_admin_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_admin_id, permission_id FROM permissions
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_branch_mgr_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_branch_mgr_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_branch_mgr_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view', 'summary:view',
            'leads:view', 'leads:create', 'leads:edit', 'leads:convert',
            'customers:view', 'customers:manage',
            'quotations:view', 'quotations:create', 'quotations:approve_discount',
            'sales:view', 'sales:create',
            'referrals:view', 'referrals:manage',
            'inventory:view', 'inventory:adjust',
            'services:view', 'services:create', 'services:assign', 'services:close',
            'amc:view', 'amc:manage', 'warranty:view', 'complaints:view', 'complaints:manage',
            'billing:view', 'billing:create', 'payments:view', 'payments:collect',
            'expenses:view', 'expenses:approve', 'purchase:view', 'purchase:manage',
            'staff:view', 'staff:manage', 'users:view', 'reports:view', 'audit:view', 'notifications:view'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_sales_exec_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_sales_exec_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_sales_exec_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view', 'summary:view',
            'leads:view', 'leads:create', 'leads:edit', 'leads:convert',
            'customers:view', 'customers:manage',
            'quotations:view', 'quotations:create',
            'sales:view', 'sales:create',
            'referrals:view', 'inventory:view', 'amc:view', 'warranty:view'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_tech_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_tech_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_tech_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view',
            'customers:view', 'inventory:view',
            'services:view', 'services:close',
            'amc:view', 'warranty:view', 'complaints:view', 'expenses:view'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_accounts_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_accounts_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_accounts_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view', 'summary:view',
            'customers:view', 'sales:view', 'quotations:view',
            'billing:view', 'billing:create',
            'payments:view', 'payments:collect', 'payments:refund',
            'expenses:view', 'expenses:approve',
            'purchase:view', 'purchase:manage',
            'reports:view', 'audit:view'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_support_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_support_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_support_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view',
            'leads:view', 'customers:view',
            'services:view', 'services:create', 'services:assign',
            'amc:view', 'warranty:view', 'complaints:view', 'complaints:manage'
        )
        ON CONFLICT DO NOTHING;
    END IF;
END;
$$;

-- Backfill existing organizations and users
DO $$
DECLARE
    v_org RECORD;
BEGIN
    FOR v_org IN SELECT organization_id FROM organizations LOOP
        CALL sp_seed_organization_security_roles(v_org.organization_id);
    END LOOP;

    -- Backfill system admin users only (never escalate legacy staff to ADMINISTRATOR)
    UPDATE users u
    SET security_role_id = sr.security_role_id
    FROM security_roles sr
    JOIN roles r ON r.organization_id = sr.organization_id
    WHERE sr.organization_id = u.organization_id
      AND sr.code = 'ADMINISTRATOR'
      AND sr.is_active = TRUE
      AND u.role_id = r.role_id
      AND u.security_role_id IS NULL
      AND u.staff_member_id IS NULL
      AND (r.is_system = TRUE OR UPPER(TRIM(r.name)) IN ('ADMIN', 'ADMINISTRATOR'));

    -- Map matching legacy non-system role names to their corresponding seeded security role
    UPDATE users u
    SET security_role_id = sr.security_role_id
    FROM roles r
    JOIN security_roles sr ON sr.organization_id = r.organization_id
    WHERE u.role_id = r.role_id
      AND u.organization_id = sr.organization_id
      AND sr.is_active = TRUE
      AND u.security_role_id IS NULL
      AND (
        (LOWER(TRIM(r.name)) = 'branch manager' AND sr.code = 'BRANCH_MANAGER') OR
        (LOWER(TRIM(r.name)) = 'sales executive' AND sr.code = 'SALES_EXECUTIVE') OR
        (LOWER(TRIM(r.name)) = 'service technician' AND sr.code = 'SERVICE_TECHNICIAN') OR
        (LOWER(TRIM(r.name)) = 'accounts' AND sr.code = 'ACCOUNTS') OR
        (LOWER(TRIM(r.name)) = 'support agent' AND sr.code = 'SUPPORT_AGENT')
      );

    -- Ensure existing Administrator & Branch Manager roles receive summary:view
    INSERT INTO security_role_permissions (security_role_id, permission_id)
    SELECT sr.security_role_id, p.permission_id
    FROM security_roles sr
    JOIN permissions p ON p.code = 'summary:view'
    WHERE sr.code IN ('ADMINISTRATOR', 'BRANCH_MANAGER', 'ACCOUNTS')
    ON CONFLICT DO NOTHING;
END $$;
