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
-- Micro-level UI & API Permission Catalog (Granular View / Create / Edit)
-- ===========================================================================
INSERT INTO permissions (code, name, description, module, created_date) VALUES
    -- Overview
    ('dashboard:view',            'View Dashboard',                    'Access main ERP dashboard KPIs and quick metrics',     'overview',   EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('summary:view',              'View Summary',                      'Access executive summary and operational overview',    'overview',   EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('notifications:view',        'View & Receive Notifications',      'Receive staff punch-in/out, service completion & support alerts', 'overview', EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Sales & CRM
    ('leads:view',                'View Leads & Funnel',               'Read CRM leads list, funnel, and lead details',        'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('leads:create',              'Create Leads & Bulk Upload',        'Add new leads and import leads via bulk upload',       'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('leads:edit',                'Edit Leads & Follow-ups',           'Update lead status, details, notes, and log follow-ups', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('leads:convert',             'Convert Leads to Customers',        'Convert qualified leads into customer accounts',       'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('customers:view',            'View Customers & Profiles',         'View customer directory, profiles, and guest lookups', 'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('customers:create',          'Create Customers',                  'Create new B2C/B2B customer profiles and add customer products', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('customers:edit',            'Edit Customers',                    'Edit existing customer profiles and customer products', 'crm_sales', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('quotations:view',           'View Quotations',                   'View sales quotations and line-item proposals',        'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('quotations:create',         'Create Quotations',                 'Draft and share new customer quotations',              'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('quotations:edit',           'Edit Quotations',                   'Modify existing quotations and prices',                'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('quotations:approve_discount','Approve Quotation Discounts',      'Authorize custom discounts above baseline limits',     'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('sales:view',                'View Sales Orders',                 'View sales order list and order statuses',             'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('sales:create',              'Create Sales Orders',               'Create new customer sales orders',                     'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('sales:edit',                'Edit Sales Orders',                 'Modify existing sales orders',                         'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('referrals:view',            'View Referrals & Commissions',      'View referral partners and commission summaries',      'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('referrals:create',          'Create Referrals',                  'Create referral partner records',                      'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('referrals:edit',            'Edit Referrals',                    'Modify referral partner records and record payouts',   'crm_sales',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Operations
    ('inventory:view',            'View Inventory & Stock',            'Check product and spare part stock levels',            'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('inventory:create',          'Create Inventory Items',            'Add new products and spare parts to inventory',        'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('inventory:edit',            'Edit Inventory Items',              'Edit existing products, spares, and adjust stock levels', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('inventory:view_cost',       'View Cost Price & Margins',         'View and edit product/spare cost prices, margins, and inventory value at cost', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:view',             'View Service Calls & Parts Tracker','Read service requests, work queue, service list, and parts tracker','operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:create',           'Create Service Requests',           'Book new installation, maintenance, or repair calls',  'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:edit',             'Edit Service Calls',                'Edit existing service requests and closures',          'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:approve',          'Approve Completed Services',        'Verify & approve or reject pending service closures and settlements', 'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:assign',           'Dispatch Techs, Calendar & Routes', 'Assign technicians, manage calendar and route plans',  'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('services:close',            'Execute & Close Service Calls',     'Complete assigned calls, checklists, and closures',    'operations', EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Contracts
    ('amc:view',                  'View AMC Contracts',                'View active and expired AMC contracts',                'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('amc:create',                'Create AMC Contracts',              'Enroll new AMC agreements',                            'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('amc:edit',                  'Edit AMC Contracts',                'Modify and renew existing AMC agreements',             'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('warranty:view',             'View Warranties',                   'Check product and spare part warranty coverage',       'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('complaints:view',           'View Complaints',                   'View customer complaints and SLA status',              'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('complaints:create',         'Create Complaints',                 'Raise new customer complaint tickets',                 'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('complaints:edit',           'Edit Complaints',                   'Update and resolve existing complaint tickets',        'contracts',  EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Finance
    ('billing:view',              'View Invoices & Credit Notes',      'View tax invoices and credit notes',                   'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('billing:create',            'Create Invoices & Credit Notes',    'Generate new GST invoices and credit notes',           'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('billing:edit',              'Edit Invoices & Sales Returns',     'Modify existing invoices and process sales returns',   'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('payments:view',             'View Payments, Dues & EMI',         'Read-only access to payments ledger, due payments, and EMI schedules', 'finance', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('payments:collect',          'Collect Payments & Settlements',    'Record customer payments and staff cash handovers',    'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('payments:refund',           'Issue Refunds',                     'Process cancellation refunds and settlements',         'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('expenses:view',             'View Expenses',                     'View staff and business expense claims',               'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('expenses:create',           'Create Expenses',                   'Submit new expense claims',                            'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('expenses:edit',             'Edit Expenses',                     'Modify existing expense claims',                       'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('expenses:approve',          'Approve Staff Expense Claims',      'Approve or reject submitted expense claims',           'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('purchase:view',             'View Purchases & Suppliers',        'View purchase orders, suppliers, and request orders',  'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('purchase:create',           'Create Purchase Orders',            'Create new supplier purchase orders and drafts',       'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('purchase:edit',             'Edit Purchase Orders',              'Modify purchase orders and manage suppliers',          'finance',    EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Admin
    ('staff:view',                'View Staff List & Performance',     'View staff directory, attendance, and performance',    'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('staff:create',              'Create Staff Members',              'Onboard new staff profiles',                           'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('staff:edit',                'Edit Staff Members',                'Update staff profiles, salaries, targets, and leaves', 'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('staff:change_password',     'Change Staff Portal Password',      'Change or reset Staff Portal login passwords',         'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('staff_spares:manage',       'Staff Spare Parts Handling',        'Access Staff Spare Parts Handling menu, assign spare parts to field staff, record returns, and view stock reports & movement history', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('masters:view',              'View System Masters',               'View master tables and lookup values',                 'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('masters:create',            'Create Master Records',             'Add new master entries (zones, categories, taxes, etc.)', 'admin',   EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('masters:edit',              'Edit Master Records',               'Modify existing master entries',                       'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('reports:view',              'View GST & Financial Reports',      'Access GST filings and business reports',              'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('audit:view',                'View Audit Trails & Invoice Audits','Access the global Audit Trail and per-invoice Audit History popups (requires at least one Edit permission)', 'admin', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('settings:manage',           'Modify ERP & Invoice Settings',     'Configure organization, tax, and invoice settings',    'admin',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    -- Users & Roles
    ('users:view',                'View Users & Roles',                'View registered system users and role assignments',    'users',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('users:create',              'Create Users',                      'Create new ERP login accounts',                        'users',      EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('users:edit',                'Edit Users',                        'Modify user accounts, role assignments, status & reset passwords', 'users', EXTRACT(EPOCH FROM NOW())::BIGINT),
    ('roles:manage',              'Manage Security Roles & Permissions','Create custom security roles and edit permissions',   'roles',      EXTRACT(EPOCH FROM NOW())::BIGINT)
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    module = EXCLUDED.module;

-- Migrate legacy combined *:manage / inventory:adjust role grants to granular :create / :edit keys
INSERT INTO security_role_permissions (security_role_id, permission_id)
SELECT DISTINCT srp.security_role_id, target.permission_id
FROM security_role_permissions srp
JOIN permissions legacy ON legacy.permission_id = srp.permission_id
JOIN (VALUES
    ('customers:manage',  'customers:create'),
    ('customers:manage',  'customers:edit'),
    ('referrals:manage',  'referrals:create'),
    ('referrals:manage',  'referrals:edit'),
    ('inventory:adjust',  'inventory:edit'),
    ('amc:manage',        'amc:create'),
    ('amc:manage',        'amc:edit'),
    ('complaints:manage', 'complaints:create'),
    ('complaints:manage', 'complaints:edit'),
    ('purchase:manage',   'purchase:create'),
    ('purchase:manage',   'purchase:edit'),
    ('staff:manage',      'staff:create'),
    ('staff:manage',      'staff:edit'),
    ('masters:manage',    'masters:create'),
    ('masters:manage',    'masters:edit'),
    ('users:manage',      'users:create'),
    ('users:manage',      'users:edit')
) AS map(old_code, new_code) ON map.old_code = legacy.code
JOIN permissions target ON target.code = map.new_code
ON CONFLICT DO NOTHING;

DELETE FROM permissions
WHERE code IN (
    'customers:manage', 'referrals:manage', 'inventory:adjust',
    'amc:manage', 'complaints:manage', 'purchase:manage',
    'staff:manage', 'masters:manage', 'users:manage',
    'users:read', 'users:update', 'users:delete',
    'roles:create', 'roles:read', 'roles:update', 'roles:delete'
);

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
            'dashboard:view', 'summary:view', 'notifications:view',
            'leads:view', 'leads:create', 'leads:edit', 'leads:convert',
            'customers:view', 'customers:create', 'customers:edit',
            'quotations:view', 'quotations:create', 'quotations:edit', 'quotations:approve_discount',
            'sales:view', 'sales:create', 'sales:edit',
            'referrals:view', 'referrals:create', 'referrals:edit',
            'inventory:view', 'inventory:create', 'inventory:edit', 'inventory:view_cost',
            'services:view', 'services:create', 'services:edit', 'services:approve', 'services:assign', 'services:close',
            'amc:view', 'amc:create', 'amc:edit', 'warranty:view',
            'complaints:view', 'complaints:create', 'complaints:edit',
            'billing:view', 'billing:create', 'billing:edit',
            'payments:view', 'payments:collect',
            'expenses:view', 'expenses:create', 'expenses:edit', 'expenses:approve',
            'purchase:view', 'purchase:create', 'purchase:edit',
            'staff:view', 'staff:create', 'staff:edit', 'staff:change_password',
            'users:view', 'reports:view', 'audit:view'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_sales_exec_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM security_role_permissions WHERE security_role_id = v_sales_exec_id) THEN
        INSERT INTO security_role_permissions (security_role_id, permission_id)
        SELECT v_sales_exec_id, permission_id FROM permissions
        WHERE code IN (
            'dashboard:view', 'summary:view',
            'leads:view', 'leads:create', 'leads:edit', 'leads:convert',
            'customers:view', 'customers:create', 'customers:edit',
            'quotations:view', 'quotations:create', 'quotations:edit',
            'sales:view', 'sales:create', 'sales:edit',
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
            'billing:view', 'billing:create', 'billing:edit',
            'payments:view', 'payments:collect', 'payments:refund',
            'expenses:view', 'expenses:create', 'expenses:edit', 'expenses:approve',
            'purchase:view', 'purchase:create', 'purchase:edit',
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
            'amc:view', 'warranty:view', 'complaints:view', 'complaints:create', 'complaints:edit'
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
