-- Staff Portal & Payroll Schema (Salary Structures, Allowances, Payslips)
-- Idempotent: safe to run repeatedly on startup.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE staff_members
  ADD COLUMN IF NOT EXISTS reports_to TEXT,
  ADD COLUMN IF NOT EXISTS blood_group VARCHAR(20),
  ADD COLUMN IF NOT EXISTS skills JSONB;

CREATE TABLE IF NOT EXISTS staff_salary_structures (
  salary_structure_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
  staff_member_id UUID NOT NULL REFERENCES staff_members(staff_member_id) ON DELETE CASCADE,
  basic_salary NUMERIC(12, 2) NOT NULL DEFAULT 0,
  hra NUMERIC(12, 2) NOT NULL DEFAULT 0,
  conveyance_allowance NUMERIC(12, 2) NOT NULL DEFAULT 0,
  medical_allowance NUMERIC(12, 2) NOT NULL DEFAULT 0,
  special_allowance NUMERIC(12, 2) NOT NULL DEFAULT 0,
  pf_deduction NUMERIC(12, 2) NOT NULL DEFAULT 0,
  esi_deduction NUMERIC(12, 2) NOT NULL DEFAULT 0,
  tds_deduction NUMERIC(12, 2) NOT NULL DEFAULT 0,
  bank_account_number VARCHAR(64),
  ifsc_code VARCHAR(32),
  pan_number VARCHAR(32),
  uan_number VARCHAR(32),
  created_date BIGINT NOT NULL,
  updated_date BIGINT NOT NULL,
  updated_by UUID
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_salary_structures_org_staff
  ON staff_salary_structures (organization_id, staff_member_id);

CREATE TABLE IF NOT EXISTS staff_allowances (
  allowance_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
  staff_member_id UUID NOT NULL REFERENCES staff_members(staff_member_id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category VARCHAR(30) NOT NULL DEFAULT 'Reimbursement'
    CHECK (category IN ('Fixed', 'Reimbursement', 'Incentive')),
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  month_year VARCHAR(7) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'Pending'
    CHECK (status IN ('Pending', 'Approved', 'Paid', 'Rejected')),
  notes TEXT,
  approved_by UUID,
  created_date BIGINT NOT NULL,
  updated_date BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_staff_allowances_org_staff_month
  ON staff_allowances (organization_id, staff_member_id, month_year);

CREATE TABLE IF NOT EXISTS staff_payroll_slips (
  payroll_slip_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
  staff_member_id UUID NOT NULL REFERENCES staff_members(staff_member_id) ON DELETE CASCADE,
  month_year VARCHAR(7) NOT NULL,
  working_days NUMERIC(6, 2) NOT NULL DEFAULT 0,
  present_days NUMERIC(6, 2) NOT NULL DEFAULT 0,
  leave_days NUMERIC(6, 2) NOT NULL DEFAULT 0,
  half_days NUMERIC(6, 2) NOT NULL DEFAULT 0,
  absent_days NUMERIC(6, 2) NOT NULL DEFAULT 0,
  basic_pay NUMERIC(12, 2) NOT NULL DEFAULT 0,
  hra NUMERIC(12, 2) NOT NULL DEFAULT 0,
  allowances_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  incentive_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  deductions_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  net_pay NUMERIC(12, 2) NOT NULL DEFAULT 0,
  payment_status VARCHAR(20) NOT NULL DEFAULT 'Draft'
    CHECK (payment_status IN ('Draft', 'Processed', 'Paid')),
  paid_date BIGINT,
  payment_reference VARCHAR(120),
  created_date BIGINT NOT NULL,
  updated_date BIGINT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_payroll_slips_org_staff_month
  ON staff_payroll_slips (organization_id, staff_member_id, month_year);

ALTER TABLE customer_service_requests
  ADD COLUMN IF NOT EXISTS agent_feedback_type VARCHAR(30),
  ADD COLUMN IF NOT EXISTS agent_feedback_note TEXT,
  ADD COLUMN IF NOT EXISTS agent_requested_date VARCHAR(30),
  ADD COLUMN IF NOT EXISTS agent_feedback_at BIGINT,
  ADD COLUMN IF NOT EXISTS agent_feedback_by UUID;

CREATE TABLE IF NOT EXISTS staff_cash_handovers (
  handover_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(organization_id) ON DELETE CASCADE,
  staff_member_id UUID NOT NULL REFERENCES staff_members(staff_member_id) ON DELETE CASCADE,
  submitted_cash NUMERIC(12, 2) NOT NULL DEFAULT 0,
  submitted_upi NUMERIC(12, 2) NOT NULL DEFAULT 0,
  upi_reference VARCHAR(120),
  notes TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'Pending'
    CHECK (status IN ('Pending', 'Approved', 'Rejected')),
  submitted_by UUID,
  submitted_at BIGINT NOT NULL,
  verified_by UUID,
  verified_at BIGINT,
  rejection_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_staff_cash_handovers_org_staff
  ON staff_cash_handovers (organization_id, staff_member_id);
CREATE INDEX IF NOT EXISTS idx_staff_cash_handovers_status
  ON staff_cash_handovers (organization_id, status);
