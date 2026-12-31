import fs from 'node:fs';
import path from 'node:path';
import { DataSource } from 'typeorm';
import { env } from './env';
import { AmcPlan } from '../models/entities/amc-plan';
import { AuditLog } from '../models/entities/audit-log';
import { Customer } from '../models/entities/customer';
import { CustomerProduct } from '../models/entities/customer-product';
import { CustomerSparePart } from '../models/entities/customer-spare-part';
import { CustomerWarrantyService } from '../models/entities/customer-warranty-service';
import { Invoice } from '../models/entities/invoice';
import { InvoicePayment } from '../models/entities/invoice-payment';
import { DuePayment } from '../models/entities/due-payment';
import { PaymentTransaction } from '../models/entities/payment-transaction';
import { PasswordResetToken } from '../models/entities/password-reset-token';
import { PaymentAllocation } from '../models/entities/payment-allocation';
import { Lead } from '../models/entities/lead';
import { FollowUp } from '../models/entities/follow-up';
import { CalendarEvent } from '../models/entities/calendar-event';
import { Referral } from '../models/entities/referral';
import { ReferralCommission } from '../models/entities/referral-commission';
import { ReferralPayout } from '../models/entities/referral-payout';
import { LeadFollowup } from '../models/entities/lead-followup';
import { LeadLog } from '../models/entities/lead-log';
import { LeadProduct } from '../models/entities/lead-product';
import { LeadSource } from '../models/entities/lead-source';
import { LeadValueAdjustment } from '../models/entities/lead-value-adjustment';
import { Location } from '../models/entities/location';
import { MasterAuditLog } from '../models/entities/master-audit-log';
import { Organization } from '../models/entities/organization';
import { OrganizationCodeSequence } from '../models/entities/organization-code-sequence';
import { OrganizationInvoiceSettings } from '../models/entities/organization-invoice-settings';
import { GstFilingBundle } from '../models/entities/gst-filing-bundle';
import { GstFilingBundleItem } from '../models/entities/gst-filing-bundle-item';
import { DocumentSnapshot } from '../models/entities/document-snapshot';
import { DocumentPdfCache } from '../models/entities/document-pdf-cache';
import { DocumentShareToken } from '../models/entities/document-share-token';
import { PaymentMode } from '../models/entities/payment-mode';
import { Permission } from '../models/entities/permission';
import { Product } from '../models/entities/product';
import { PurchaseOrder } from '../models/entities/purchase-order';
import { PurchaseOrderItem } from '../models/entities/purchase-order-item';
import { PurchaseOrderPayment } from '../models/entities/purchase-order-payment';
import { Quotation } from '../models/entities/quotation';
import { QuotationItem } from '../models/entities/quotation-item';
import { Role } from '../models/entities/role';
import { RolePermission } from '../models/entities/role-permission';
import { SecurityRole } from '../models/entities/security-role';
import { SecurityRolePermission } from '../models/entities/security-role-permission';
import { SalesOrder } from '../models/entities/sales-order';
import { SalesOrderItem } from '../models/entities/sales-order-item';
import { SalesOrderPayment } from '../models/entities/sales-order-payment';
import { SalesReturn } from '../models/entities/sales-return';
import { SalesReturnItem } from '../models/entities/sales-return-item';
import { StockAdjustment } from '../models/entities/stock-adjustment';
import { InventoryTransaction } from '../models/entities/inventory-transaction';
import { Expense } from '../models/entities/expense';
import { ExpenseForPerson } from '../models/entities/expense-for-person';
import { OrderRequest } from '../models/entities/order-request';
import { ExchangeTransaction } from '../models/entities/exchange-transaction';
import { CustomerAmcContract } from '../models/entities/customer-amc-contract';
import { NextServiceDateHistory } from '../models/entities/next-service-date-history';
import { AmcServiceVisit } from '../models/entities/amc-service-visit';
import { CustomerServiceRequest } from '../models/entities/customer-service-request';
import { ServiceRequestAuditLog } from '../models/entities/service-request-audit-log';
import { Complaint } from '../models/entities/complaint';
import {
  Brand,
  Color,
  ComplaintType,
  CustomerCategory,
  CustomerTag,
  CustomerType,
  ExpenseCategory,
  FollowUpResult,
  FollowUpType,
  LeadStatus,
  LostReason,
  Priority,
  ProductCategory,
  QuotationStatus,
  SalesStatus,
  ServiceStatus,
  ServiceType,
  Skill,
  StockAdjustmentReason,
  Unit,
  VisitType,
  WarrantyType,
} from '../models/entities/simple-masters';
import { SparePart } from '../models/entities/spare-part';
import { StaffMember } from '../models/entities/staff-member';
import { StaffTarget } from '../models/entities/staff-target';
import { StaffSparePart } from '../models/entities/staff-spare-part';
import { StaffSpareTransfer } from '../models/entities/staff-spare-transfer';
import { CreditNote } from '../models/entities/credit-note';
import { CreditNoteItem } from '../models/entities/credit-note-item';
import { CreditNotePayment } from '../models/entities/credit-note-payment';
import { CustomerRefund } from '../models/entities/customer-refund';
import { CustomerRefundAllocation } from '../models/entities/customer-refund-allocation';
import { MediaAsset } from '../models/entities/media-asset';
import { CustomerNote } from '../models/entities/customer-note';
import { CustomerActivityLog } from '../models/entities/customer-activity-log';
import { StaffAttendanceLog } from '../models/entities/staff-attendance-log';
import { GeofenceLocation } from '../models/entities/geofence-location';
import { StaffGeofenceLocation } from '../models/entities/staff-geofence-location';
import { StaffAttendanceBreak } from '../models/entities/staff-attendance-break';
import { StaffLeaveRequest } from '../models/entities/staff-leave-request';
import { StaffSalaryStructure } from '../models/entities/staff-salary-structure';
import { StaffAllowance } from '../models/entities/staff-allowance';
import { StaffPayrollSlip } from '../models/entities/staff-payroll-slip';
import { StaffCashHandover } from '../models/entities/staff-cash-handover';
import { SuperAdmin } from '../models/entities/super-admin';
import { UserSession } from '../models/entities/user-session';
import { LoginActivityLog } from '../models/entities/login-activity-log';
import { SuperAdminAuditLog } from '../models/entities/super-admin-audit-log';
import { SuperAdminSetting } from '../models/entities/super-admin-setting';
import { SupportTicket } from '../models/entities/support-ticket';
import { AdminNotification } from '../models/entities/admin-notification';
import { PushSubscription } from '../models/entities/push-subscription';
import { StaffNotification } from '../models/entities/staff-notification';
import { SuperAdminNotification } from '../models/entities/superadmin-notification';
import { PublicEnquiry } from '../models/entities/public-enquiry';
import { OrganizationUsageSnapshot } from '../models/entities/organization-usage-snapshot';
import { OrganizationStorageBreakdown } from '../models/entities/organization-storage-breakdown';
import { OrganizationActivityLog } from '../models/entities/organization-activity-log';
import { OrganizationUsageLimit } from '../models/entities/organization-usage-limit';
import { CreateStaffSparePartsTables1732274400000 } from '../migrations/1732274400000-CreateStaffSparePartsTables';
import { AddEnterpriseReferralModule1733220000000 } from '../migrations/1733220000000-AddEnterpriseReferralModule';
import { SeedWarrantyTypesAndStockAdjustmentReasons1734700000000 } from '../migrations/1734700000000-SeedWarrantyTypesAndStockAdjustmentReasons';
import { Supplier } from '../models/entities/supplier';
import { Tax } from '../models/entities/tax';
import { User } from '../models/entities/user';
import { UserPermission } from '../models/entities/user-permission';
import { Warranty } from '../models/entities/warranty';

export const dbConfig = new DataSource({
  type: 'postgres',
  host: env.DATABASE_HOST,
  port: env.DATABASE_PORT,
  username: env.DATABASE_USER,
  password: env.DATABASE_PASSWORD,
  database: env.DATABASE_NAME,
  entities: [
    Organization,
    OrganizationCodeSequence,
    OrganizationInvoiceSettings,
    GstFilingBundle,
    GstFilingBundleItem,
    DocumentSnapshot,
    DocumentPdfCache,
    DocumentShareToken,
    Permission,
    Role,
    RolePermission,
    User,
    UserPermission,
    Location,
    Color,
    CustomerCategory,
    CustomerType,
    CustomerTag,
    LeadSource,
    LeadStatus,
    FollowUpType,
    FollowUpResult,
    Priority,
    LostReason,
    Brand,
    Unit,
    ProductCategory,
    WarrantyType,
    ServiceType,
    ComplaintType,
    ServiceStatus,
    Skill,
    VisitType,
    StockAdjustmentReason,
    QuotationStatus,
    SalesStatus,
    ExpenseCategory,
    Tax,
    Product,
    SparePart,
    AmcPlan,
    Warranty,
    Supplier,
    PaymentMode,
    MasterAuditLog,
    Lead,
    FollowUp,
    CalendarEvent,
    Referral,
    ReferralCommission,
    ReferralPayout,
    LeadProduct,
    LeadFollowup,
    LeadLog,
    LeadValueAdjustment,
    Customer,
    CustomerNote,
    CustomerActivityLog,
    CustomerProduct,
    CustomerSparePart,
    CustomerWarrantyService,
    Invoice,
    InvoicePayment,
    DuePayment,
    PaymentTransaction,
    PasswordResetToken,
    PaymentAllocation,
    Quotation,
    QuotationItem,
    StaffMember,
    StaffTarget,
    StaffAttendanceLog,
    GeofenceLocation,
    StaffGeofenceLocation,
    StaffAttendanceBreak,
    StaffLeaveRequest,
    StaffSalaryStructure,
    StaffAllowance,
    StaffPayrollSlip,
    StaffCashHandover,
    SuperAdmin,
    UserSession,
    LoginActivityLog,
    SuperAdminAuditLog,
    SuperAdminSetting,
    PurchaseOrder,
    PurchaseOrderItem,
    PurchaseOrderPayment,
    SalesOrder,
    SalesOrderItem,
    SalesOrderPayment,
    SalesReturn,
    SalesReturnItem,
    StockAdjustment,
    InventoryTransaction,
    Expense,
    ExpenseForPerson,
    OrderRequest,
    ExchangeTransaction,
    CustomerAmcContract,
    AmcServiceVisit,
    NextServiceDateHistory,
    CustomerServiceRequest,
    ServiceRequestAuditLog,
    Complaint,
    StaffSparePart,
    StaffSpareTransfer,
    CreditNote,
    CreditNoteItem,
    CreditNotePayment,
    CustomerRefund,
    CustomerRefundAllocation,
    MediaAsset,
    SecurityRole,
    SecurityRolePermission,
    SupportTicket,
    AdminNotification,
    PushSubscription,
    StaffNotification,
    SuperAdminNotification,
    PublicEnquiry,
    OrganizationUsageSnapshot,
    OrganizationStorageBreakdown,
    OrganizationActivityLog,
    OrganizationUsageLimit,
    AuditLog,
  ],
  migrations: [
    CreateStaffSparePartsTables1732274400000,
    AddEnterpriseReferralModule1733220000000,
    SeedWarrantyTypesAndStockAdjustmentReasons1734700000000,
  ],
  logging: false,
});

/**
 * Initialise the database connection.  Call once during app bootstrap.
 */
export async function initializeDatabase(): Promise<DataSource> {
  if (!dbConfig.isInitialized) {
    await dbConfig.initialize();
  }

  // Ensure AMC Module Option B tables exist
  try {
    await dbConfig.query(`
      CREATE TABLE IF NOT EXISTS customer_amc_contracts (
          amc_contract_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id     UUID NOT NULL,
          contract_number     VARCHAR(50) NOT NULL,
          customer_id         UUID NOT NULL,
          customer_product_id UUID NOT NULL,
          amc_plan_id         UUID NOT NULL,
          invoice_id          UUID,
          start_date          VARCHAR(30) NOT NULL,
          end_date            VARCHAR(30) NOT NULL,
          base_price          NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          tax_amount          NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          discount_amount     NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          grand_total         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          amount_paid         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          balance_due         NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          total_visits        INT NOT NULL DEFAULT 4,
          completed_visits    INT NOT NULL DEFAULT 0,
          status              VARCHAR(30) NOT NULL DEFAULT 'Active',
          payment_method      VARCHAR(50),
          due_date            VARCHAR(30),
          notes               TEXT,
          is_deleted          BOOLEAN NOT NULL DEFAULT FALSE,
          created_by          UUID,
          updated_by          UUID,
          created_date        BIGINT NOT NULL,
          updated_date        BIGINT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_amc_contract_org ON customer_amc_contracts (organization_id);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_amc_contract_org_no ON customer_amc_contracts (organization_id, contract_number);
      CREATE INDEX IF NOT EXISTS idx_amc_contract_customer ON customer_amc_contracts (organization_id, customer_id);
      CREATE INDEX IF NOT EXISTS idx_amc_contract_product ON customer_amc_contracts (organization_id, customer_product_id);
      CREATE INDEX IF NOT EXISTS idx_amc_contract_status ON customer_amc_contracts (organization_id, status);
      CREATE INDEX IF NOT EXISTS idx_amc_contract_dates ON customer_amc_contracts (organization_id, start_date, end_date);
      CREATE INDEX IF NOT EXISTS idx_amc_contract_created ON customer_amc_contracts (created_date DESC);

      CREATE TABLE IF NOT EXISTS amc_service_visits (
          amc_service_visit_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id      UUID NOT NULL,
          amc_contract_id      UUID NOT NULL,
          customer_id          UUID NOT NULL,
          customer_product_id  UUID NOT NULL,
          visit_number         VARCHAR(30) NOT NULL,
          sequence_number      INT NOT NULL,
          service_type         VARCHAR(50) NOT NULL DEFAULT 'AMC Routine Service',
          coverage             VARCHAR(50) NOT NULL DEFAULT 'Under AMC',
          scheduled_date       VARCHAR(30) NOT NULL,
          technician_id        UUID,
          technician_name      VARCHAR(150),
          status               VARCHAR(30) NOT NULL DEFAULT 'Upcoming',
          started_date         VARCHAR(30),
          completed_date       VARCHAR(30),
          completed_by         VARCHAR(150),
          completion_notes     TEXT,
          cancellation_reason  TEXT,
          customer_type        VARCHAR(20) NOT NULL DEFAULT 'Existing',
          invoice_id           UUID,
          manual_bill_number   VARCHAR(50),
          bill_date            VARCHAR(30),
          bill_scan_url        TEXT,
          total_charges        NUMERIC(12, 2),
          customer_paid_amount NUMERIC(12, 2),
          customer_balance_due NUMERIC(12, 2),
          payment_mode         VARCHAR(50),
          payment_reference    VARCHAR(150),
          cash_handed_over     NUMERIC(12, 2),
          office_verified_cash NUMERIC(12, 2),
          cash_shortfall       NUMERIC(12, 2),
          shortfall_reason     VARCHAR(100),
          shortfall_settlement_notes TEXT,
          closed_by            VARCHAR(150),
          closure_timestamp    BIGINT,
          is_deleted           BOOLEAN NOT NULL DEFAULT FALSE,
          created_by           UUID,
          updated_by           UUID,
          created_date         BIGINT NOT NULL,
          updated_date         BIGINT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_amc_visits_org ON amc_service_visits (organization_id);
      CREATE INDEX IF NOT EXISTS idx_amc_visits_contract ON amc_service_visits (organization_id, amc_contract_id);
      CREATE INDEX IF NOT EXISTS idx_amc_visits_customer ON amc_service_visits (organization_id, customer_id);
      CREATE INDEX IF NOT EXISTS idx_amc_visits_prod ON amc_service_visits (organization_id, customer_product_id);
      CREATE INDEX IF NOT EXISTS idx_amc_visits_scheduled ON amc_service_visits (organization_id, scheduled_date);
      CREATE INDEX IF NOT EXISTS idx_amc_visits_status ON amc_service_visits (organization_id, status);
      CREATE INDEX IF NOT EXISTS idx_amc_visits_tech ON amc_service_visits (technician_id);
      CREATE INDEX IF NOT EXISTS idx_amc_visits_created ON amc_service_visits (created_date DESC);

      CREATE TABLE IF NOT EXISTS customer_service_requests (
          service_request_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id      UUID NOT NULL,
          request_number       VARCHAR(50) NOT NULL,
          customer_id          UUID NOT NULL,
          customer_product_id  UUID,
          service_category     VARCHAR(100) NOT NULL,
          service_type         VARCHAR(50) NOT NULL,
          service_location     TEXT NOT NULL,
          scheduled_date       VARCHAR(30) NOT NULL,
          time_slot            VARCHAR(50) NOT NULL,
          priority             VARCHAR(30) NOT NULL DEFAULT 'Medium',
          technician_id        UUID,
          technician_name      VARCHAR(150),
          status               VARCHAR(50) NOT NULL DEFAULT 'Assigned',
          complaint_remarks    TEXT,
          internal_notes       TEXT,
          started_date         VARCHAR(30),
          completed_date       VARCHAR(30),
          completed_by         VARCHAR(150),
          completion_notes     TEXT,
          cancellation_reason  TEXT,
          is_deleted           BOOLEAN NOT NULL DEFAULT FALSE,
          created_by           UUID,
          updated_by           UUID,
          created_date         BIGINT NOT NULL,
          updated_date         BIGINT NOT NULL,

          CONSTRAINT fk_csr_organization FOREIGN KEY (organization_id)
              REFERENCES organizations (organization_id) ON DELETE RESTRICT,
          CONSTRAINT fk_csr_customer FOREIGN KEY (customer_id)
              REFERENCES customers (customer_id) ON DELETE CASCADE,
          CONSTRAINT fk_csr_customer_product FOREIGN KEY (customer_product_id)
              REFERENCES customer_products (customer_product_id) ON DELETE SET NULL,
          CONSTRAINT fk_csr_technician FOREIGN KEY (technician_id)
              REFERENCES staff_members (staff_member_id) ON DELETE SET NULL
      );

      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS priority VARCHAR(30) NOT NULL DEFAULT 'Medium';
      ALTER TABLE customer_service_requests ALTER COLUMN customer_product_id DROP NOT NULL;

      -- Shadow Guest Support on Customers Table
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS is_guest BOOLEAN NOT NULL DEFAULT FALSE;
      CREATE INDEX IF NOT EXISTS idx_customers_is_guest ON customers (organization_id, is_guest);

      -- Customer Service Requests Guest & Closure Fields
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS customer_type VARCHAR(20) NOT NULL DEFAULT 'Existing';
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS invoice_id UUID;
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS manual_bill_number VARCHAR(50);
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS bill_date VARCHAR(30);
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS bill_scan_url TEXT;
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS total_charges NUMERIC(12, 2);
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS customer_paid_amount NUMERIC(12, 2);
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS customer_balance_due NUMERIC(12, 2);
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(50);
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS payment_reference VARCHAR(150);
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS cash_handed_over NUMERIC(12, 2);
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS office_verified_cash NUMERIC(12, 2);
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS cash_shortfall NUMERIC(12, 2);
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS shortfall_reason VARCHAR(100);
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS shortfall_settlement_notes TEXT;
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS closed_by VARCHAR(150);
      ALTER TABLE customer_service_requests ADD COLUMN IF NOT EXISTS closure_timestamp BIGINT;

      -- Customer Spare Parts Replacement Due Date, Walk-in & Source Tracking Support
      ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS replacement_due_date VARCHAR(30);
      ALTER TABLE customer_spare_parts ALTER COLUMN customer_id DROP NOT NULL;
      ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS customer_name VARCHAR(255);
      ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS customer_phone VARCHAR(30);
      ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS customer_address TEXT;
      ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS customer_type VARCHAR(30) NOT NULL DEFAULT 'Onboarded';
      ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS source_type VARCHAR(50) NOT NULL DEFAULT 'direct_sale';
      ALTER TABLE customer_spare_parts ADD COLUMN IF NOT EXISTS service_request_id UUID;
      CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_due ON customer_spare_parts (replacement_due_date);
      CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_cust_type ON customer_spare_parts (organization_id, customer_type);
      CREATE INDEX IF NOT EXISTS idx_customer_spare_parts_source ON customer_spare_parts (organization_id, source_type);
      DO $$
      DECLARE
        r RECORD;
      BEGIN
        FOR r IN (
          SELECT c.conname
          FROM pg_constraint c
          JOIN pg_class t ON c.conrelid = t.oid
          JOIN pg_class rt ON c.confrelid = rt.oid
          WHERE t.relname = 'customer_spare_parts'
            AND rt.relname = 'customers'
            AND c.contype = 'f'
        ) LOOP
          EXECUTE format('ALTER TABLE customer_spare_parts DROP CONSTRAINT IF EXISTS %I', r.conname);
        END LOOP;
        ALTER TABLE customer_spare_parts ADD CONSTRAINT fk_customer_spare_parts_customer
          FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;

        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'exchange_transactions'
        ) THEN
          ALTER TABLE exchange_transactions ALTER COLUMN customer_id DROP NOT NULL;
          FOR r IN (
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_class t ON c.conrelid = t.oid
            JOIN pg_class rt ON c.confrelid = rt.oid
            WHERE t.relname = 'exchange_transactions'
              AND rt.relname = 'customers'
              AND c.contype = 'f'
          ) LOOP
            EXECUTE format('ALTER TABLE exchange_transactions DROP CONSTRAINT IF EXISTS %I', r.conname);
          END LOOP;
          ALTER TABLE exchange_transactions ADD CONSTRAINT fk_exchange_transactions_customer
            FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;
        END IF;
      END $$;

      CREATE INDEX IF NOT EXISTS idx_csr_org ON customer_service_requests (organization_id);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_csr_org_reqno ON customer_service_requests (organization_id, request_number);
      CREATE INDEX IF NOT EXISTS idx_csr_customer ON customer_service_requests (organization_id, customer_id);
      CREATE INDEX IF NOT EXISTS idx_csr_product ON customer_service_requests (organization_id, customer_product_id);
      CREATE INDEX IF NOT EXISTS idx_csr_status ON customer_service_requests (organization_id, status);
      CREATE INDEX IF NOT EXISTS idx_csr_priority ON customer_service_requests (organization_id, priority);
      CREATE INDEX IF NOT EXISTS idx_csr_scheduled ON customer_service_requests (organization_id, scheduled_date);
      CREATE INDEX IF NOT EXISTS idx_csr_technician ON customer_service_requests (technician_id);
      CREATE INDEX IF NOT EXISTS idx_csr_created ON customer_service_requests (created_date DESC);

      CREATE TABLE IF NOT EXISTS complaints (
          complaint_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id      UUID NOT NULL,
          complaint_number     VARCHAR(50) NOT NULL,
          customer_type        VARCHAR(20) NOT NULL DEFAULT 'Existing',
          customer_id          UUID,
          customer_name        VARCHAR(150) NOT NULL,
          customer_phone       VARCHAR(50) NOT NULL,
          customer_email       VARCHAR(150),
          customer_address     TEXT,
          subject              TEXT NOT NULL,
          priority             VARCHAR(30) NOT NULL DEFAULT 'Medium',
          status               VARCHAR(50) NOT NULL DEFAULT 'Open',
          assigned_agent_id    UUID,
          assigned_agent_name  VARCHAR(150),
          scheduled_date       VARCHAR(30),
          time_slot            VARCHAR(50),
          remarks              TEXT NOT NULL,
          service_request_id   UUID,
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

      CREATE INDEX IF NOT EXISTS idx_complaints_org ON complaints (organization_id);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_complaints_org_num ON complaints (organization_id, complaint_number);
      CREATE INDEX IF NOT EXISTS idx_complaints_customer ON complaints (organization_id, customer_id);
      CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints (organization_id, status);
      CREATE INDEX IF NOT EXISTS idx_complaints_priority ON complaints (organization_id, priority);
      CREATE INDEX IF NOT EXISTS idx_complaints_cust_type ON complaints (organization_id, customer_type);
      CREATE INDEX IF NOT EXISTS idx_complaints_sr ON complaints (service_request_id);
      CREATE INDEX IF NOT EXISTS idx_complaints_created ON complaints (created_date DESC);
      ALTER TABLE complaints
        ADD COLUMN IF NOT EXISTS is_remark BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS previous_service_request_id UUID NULL
          REFERENCES customer_service_requests(service_request_id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS previous_agent_id UUID NULL,
        ADD COLUMN IF NOT EXISTS previous_agent_name VARCHAR(150) NULL,
        ADD COLUMN IF NOT EXISTS days_since_last_service INTEGER NULL,
        ADD COLUMN IF NOT EXISTS remark_resolution_type VARCHAR(50) NULL,
        ADD COLUMN IF NOT EXISTS remark_closed_at BIGINT NULL,
        ADD COLUMN IF NOT EXISTS remark_closed_by VARCHAR(150) NULL,
        ADD COLUMN IF NOT EXISTS remark_notes TEXT NULL;
      CREATE INDEX IF NOT EXISTS idx_complaints_is_remark
        ON complaints (organization_id, is_remark, created_date);
      CREATE INDEX IF NOT EXISTS idx_complaints_prev_agent
        ON complaints (organization_id, previous_agent_id)
        WHERE is_remark = TRUE;

      ALTER TABLE organizations
        ADD COLUMN IF NOT EXISTS remark_recycle_days INTEGER NOT NULL DEFAULT 10;
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'chk_organizations_remark_recycle_days'
        ) THEN
          ALTER TABLE organizations
            ADD CONSTRAINT chk_organizations_remark_recycle_days
            CHECK (remark_recycle_days BETWEEN 1 AND 365);
        END IF;
      END $$;

      CREATE TABLE IF NOT EXISTS staff_spare_parts (
          staff_spare_part_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id     UUID NOT NULL,
          staff_member_id     UUID NOT NULL,
          spare_part_id       UUID NOT NULL,
          quantity            INTEGER NOT NULL DEFAULT 0,
          created_date        BIGINT NOT NULL,
          updated_date        BIGINT NOT NULL,
          created_by          UUID,
          updated_by          UUID,

          CONSTRAINT chk_ssp_quantity_non_negative CHECK (quantity >= 0),
          CONSTRAINT fk_ssp_organization FOREIGN KEY (organization_id)
              REFERENCES organizations (organization_id) ON DELETE CASCADE,
          CONSTRAINT fk_ssp_staff_member FOREIGN KEY (staff_member_id)
              REFERENCES staff_members (staff_member_id) ON DELETE CASCADE,
          CONSTRAINT fk_ssp_spare_part FOREIGN KEY (spare_part_id)
              REFERENCES spare_parts (spare_part_id) ON DELETE RESTRICT,
          CONSTRAINT uq_ssp_org_staff_spare UNIQUE (organization_id, staff_member_id, spare_part_id)
      );

      CREATE INDEX IF NOT EXISTS idx_ssp_org_staff ON staff_spare_parts (organization_id, staff_member_id);
      CREATE INDEX IF NOT EXISTS idx_ssp_org_spare ON staff_spare_parts (organization_id, spare_part_id);

      CREATE TABLE IF NOT EXISTS staff_spare_transfers (
          transfer_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id UUID NOT NULL,
          staff_member_id UUID NOT NULL,
          spare_part_id   UUID NOT NULL,
          transfer_type   VARCHAR(30) NOT NULL,
          quantity        INTEGER NOT NULL,
          source_balance  INTEGER NOT NULL,
          target_balance  INTEGER NOT NULL,
          reference_id    UUID,
          notes           TEXT,
          transfer_date   BIGINT NOT NULL,
          created_by      UUID,

          CONSTRAINT chk_sst_quantity_positive CHECK (quantity > 0),
          CONSTRAINT chk_sst_transfer_type CHECK (transfer_type IN ('ISSUE', 'RETURN', 'CONSUME')),
          CONSTRAINT fk_sst_organization FOREIGN KEY (organization_id)
              REFERENCES organizations (organization_id) ON DELETE CASCADE,
          CONSTRAINT fk_sst_staff_member FOREIGN KEY (staff_member_id)
              REFERENCES staff_members (staff_member_id) ON DELETE CASCADE,
          CONSTRAINT fk_sst_spare_part FOREIGN KEY (spare_part_id)
              REFERENCES spare_parts (spare_part_id) ON DELETE RESTRICT
      );

      CREATE INDEX IF NOT EXISTS idx_sst_staff_date ON staff_spare_transfers (organization_id, staff_member_id, transfer_date DESC);
      CREATE INDEX IF NOT EXISTS idx_sst_spare_date ON staff_spare_transfers (organization_id, spare_part_id, transfer_date DESC);

      CREATE TABLE IF NOT EXISTS due_payments (
          due_payment_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id          UUID NOT NULL,
          invoice_id               UUID NOT NULL UNIQUE,
          customer_id              UUID,
          customer_name            VARCHAR(255) NOT NULL,
          customer_phone           VARCHAR(50),
          invoice_category         VARCHAR(50) NOT NULL,
          original_amount          NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          paid_amount              NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          outstanding_amount       NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          due_date                 BIGINT,
          status                   VARCHAR(50) NOT NULL DEFAULT 'Pending',
          reminder_count           INT NOT NULL DEFAULT 0,
          last_reminder_date       BIGINT,
          notes                    TEXT,
          is_deleted               BOOLEAN NOT NULL DEFAULT FALSE,
          created_date             BIGINT NOT NULL,
          updated_date             BIGINT NOT NULL,
          created_by               UUID,
          updated_by               UUID,
          CONSTRAINT fk_due_payments_org FOREIGN KEY (organization_id)
              REFERENCES organizations (organization_id) ON DELETE RESTRICT,
          CONSTRAINT fk_due_payments_invoice FOREIGN KEY (invoice_id)
              REFERENCES invoices (invoice_id) ON DELETE CASCADE,
          CONSTRAINT fk_due_payments_customer FOREIGN KEY (customer_id)
              REFERENCES customers (customer_id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_due_payments_org ON due_payments (organization_id);
      CREATE INDEX IF NOT EXISTS idx_due_payments_cust ON due_payments (customer_id);
      CREATE INDEX IF NOT EXISTS idx_due_payments_category ON due_payments (invoice_category);
      CREATE INDEX IF NOT EXISTS idx_due_payments_status ON due_payments (status);
      CREATE INDEX IF NOT EXISTS idx_due_payments_due_date ON due_payments (due_date);

      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'invoices') THEN
          ALTER TABLE invoices ADD COLUMN IF NOT EXISTS exchange_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00;
          ALTER TABLE invoices ALTER COLUMN customer_id DROP NOT NULL;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'due_payments') THEN
          ALTER TABLE due_payments ALTER COLUMN customer_id DROP NOT NULL;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'invoice_payments') THEN
          ALTER TABLE invoice_payments ALTER COLUMN customer_id DROP NOT NULL;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'payment_transactions') THEN
          ALTER TABLE payment_transactions ALTER COLUMN customer_id DROP NOT NULL;
        END IF;
      END $$;

      ALTER TABLE customers ADD COLUMN IF NOT EXISTS customer_segment VARCHAR(10) DEFAULT 'B2C';
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS trade_name TEXT;
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS designation TEXT;
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS pan VARCHAR(10);
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS site_address TEXT;

      CREATE TABLE IF NOT EXISTS payment_transactions (
          payment_transaction_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id        UUID NOT NULL,
          receipt_number         VARCHAR(50) NOT NULL,
          customer_id            UUID,
          customer_name          VARCHAR(255) NOT NULL,
          customer_phone         VARCHAR(50),
          payment_date           BIGINT NOT NULL,
          payment_mode           VARCHAR(50) NOT NULL DEFAULT 'Cash',
          transaction_reference  VARCHAR(100),
          total_amount           NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          allocated_amount       NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          unallocated_amount     NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          next_promised_date     BIGINT,
          collected_by           UUID,
          collected_by_name      VARCHAR(255),
          cash_handed_over       NUMERIC(12, 2),
          office_verified_cash   NUMERIC(12, 2),
          cash_shortfall         NUMERIC(12, 2),
          shortfall_reason       VARCHAR(255),
          notes                  TEXT,
          status                 VARCHAR(50) NOT NULL DEFAULT 'Completed',
          reversal_reason        TEXT,
          reversal_date          BIGINT,
          reversed_by            UUID,
          is_deleted             BOOLEAN NOT NULL DEFAULT FALSE,
          created_by             UUID,
          updated_by             UUID,
          created_date           BIGINT NOT NULL,
          updated_date           BIGINT NOT NULL,
          CONSTRAINT fk_payment_transactions_org FOREIGN KEY (organization_id)
              REFERENCES organizations (organization_id) ON DELETE RESTRICT,
          CONSTRAINT fk_payment_transactions_cust FOREIGN KEY (customer_id)
              REFERENCES customers (customer_id) ON DELETE SET NULL,
          CONSTRAINT uq_payment_transactions_receipt UNIQUE (organization_id, receipt_number),
          CONSTRAINT chk_pt_total_positive CHECK (total_amount > 0),
          CONSTRAINT chk_pt_allocated_non_negative CHECK (allocated_amount >= 0),
          CONSTRAINT chk_pt_unallocated_non_negative CHECK (unallocated_amount >= 0),
          CONSTRAINT chk_pt_status_valid CHECK (status IN ('Completed', 'Reversed', 'Cancelled'))
      );

      CREATE INDEX IF NOT EXISTS idx_payment_transactions_org ON payment_transactions (organization_id);
      CREATE INDEX IF NOT EXISTS idx_payment_transactions_cust ON payment_transactions (customer_id);
      CREATE INDEX IF NOT EXISTS idx_payment_transactions_date ON payment_transactions (payment_date DESC);
      CREATE INDEX IF NOT EXISTS idx_payment_transactions_org_date ON payment_transactions (organization_id, payment_date DESC) WHERE is_deleted = FALSE;
      CREATE INDEX IF NOT EXISTS idx_payment_transactions_receipt ON payment_transactions (receipt_number);

      CREATE TABLE IF NOT EXISTS payment_allocations (
          allocation_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id        UUID NOT NULL,
          payment_transaction_id UUID NOT NULL,
          invoice_id             UUID NOT NULL,
          allocated_amount       NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          previous_balance_due   NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          new_balance_due        NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          notes                  TEXT,
          created_date           BIGINT NOT NULL,
          CONSTRAINT fk_allocations_payment FOREIGN KEY (payment_transaction_id)
              REFERENCES payment_transactions (payment_transaction_id) ON DELETE CASCADE,
          CONSTRAINT fk_allocations_invoice FOREIGN KEY (invoice_id)
              REFERENCES invoices (invoice_id) ON DELETE RESTRICT,
          CONSTRAINT uq_allocations_tx_invoice UNIQUE (payment_transaction_id, invoice_id),
          CONSTRAINT chk_pa_allocated_positive CHECK (allocated_amount > 0),
          CONSTRAINT chk_pa_prev_balance_non_neg CHECK (previous_balance_due >= 0),
          CONSTRAINT chk_pa_new_balance_non_neg CHECK (new_balance_due >= 0)
      );

      CREATE INDEX IF NOT EXISTS idx_allocations_payment ON payment_allocations (payment_transaction_id);
      CREATE INDEX IF NOT EXISTS idx_allocations_invoice ON payment_allocations (invoice_id);
      CREATE INDEX IF NOT EXISTS idx_allocations_org ON payment_allocations (organization_id);

      ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS payment_transaction_id UUID;
      ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS receipt_number VARCHAR(50);
      ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS payment_source VARCHAR(40);
      ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS is_reversed BOOLEAN NOT NULL DEFAULT FALSE;
      CREATE INDEX IF NOT EXISTS idx_invoice_payments_tx ON invoice_payments (payment_transaction_id);
      CREATE INDEX IF NOT EXISTS idx_invoice_payments_org_date ON invoice_payments (organization_id, payment_date DESC) WHERE is_reversed = FALSE;

      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'purchase_order_payments') THEN
          CREATE INDEX IF NOT EXISTS idx_purchase_order_payments_org_date ON purchase_order_payments (organization_id, payment_date DESC);
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'sales_order_payments') THEN
          CREATE INDEX IF NOT EXISTS idx_sales_order_payments_org_date ON sales_order_payments (organization_id, payment_date DESC);
        END IF;
      END $$;

      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_invoice_payments_tx') THEN
          ALTER TABLE invoice_payments
            ADD CONSTRAINT fk_invoice_payments_tx FOREIGN KEY (payment_transaction_id)
            REFERENCES payment_transactions (payment_transaction_id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pt_total_positive') THEN
          ALTER TABLE payment_transactions ADD CONSTRAINT chk_pt_total_positive CHECK (total_amount > 0);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pt_allocated_non_negative') THEN
          ALTER TABLE payment_transactions ADD CONSTRAINT chk_pt_allocated_non_negative CHECK (allocated_amount >= 0);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pt_unallocated_non_negative') THEN
          ALTER TABLE payment_transactions ADD CONSTRAINT chk_pt_unallocated_non_negative CHECK (unallocated_amount >= 0);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pt_status_valid') THEN
          ALTER TABLE payment_transactions ADD CONSTRAINT chk_pt_status_valid CHECK (status IN ('Completed', 'Reversed', 'Cancelled'));
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_allocations_tx_invoice') THEN
          ALTER TABLE payment_allocations ADD CONSTRAINT uq_allocations_tx_invoice UNIQUE (payment_transaction_id, invoice_id);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pa_allocated_positive') THEN
          ALTER TABLE payment_allocations ADD CONSTRAINT chk_pa_allocated_positive CHECK (allocated_amount > 0);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pa_prev_balance_non_neg') THEN
          ALTER TABLE payment_allocations ADD CONSTRAINT chk_pa_prev_balance_non_neg CHECK (previous_balance_due >= 0);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pa_new_balance_non_neg') THEN
          ALTER TABLE payment_allocations ADD CONSTRAINT chk_pa_new_balance_non_neg CHECK (new_balance_due >= 0);
        END IF;
      END $$;

      DO $$
      DECLARE
        r RECORD;
      BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'payment_transactions') THEN
          FOR r IN (
            SELECT conname FROM pg_constraint 
            WHERE conrelid = 'payment_transactions'::regclass AND contype = 'f' AND confrelid = 'customers'::regclass
          ) LOOP
            EXECUTE 'ALTER TABLE payment_transactions DROP CONSTRAINT ' || quote_ident(r.conname);
          END LOOP;
          ALTER TABLE payment_transactions
            ADD CONSTRAINT fk_payment_transactions_customer
            FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;
        END IF;

        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'invoices') THEN
          FOR r IN (
            SELECT conname FROM pg_constraint 
            WHERE conrelid = 'invoices'::regclass AND contype = 'f' AND confrelid = 'customers'::regclass
          ) LOOP
            EXECUTE 'ALTER TABLE invoices DROP CONSTRAINT ' || quote_ident(r.conname);
          END LOOP;
          ALTER TABLE invoices
            ADD CONSTRAINT fk_invoices_customer
            FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;
        END IF;

        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'invoice_payments') THEN
          FOR r IN (
            SELECT conname FROM pg_constraint 
            WHERE conrelid = 'invoice_payments'::regclass AND contype = 'f' AND confrelid = 'customers'::regclass
          ) LOOP
            EXECUTE 'ALTER TABLE invoice_payments DROP CONSTRAINT ' || quote_ident(r.conname);
          END LOOP;
          ALTER TABLE invoice_payments
            ADD CONSTRAINT fk_invoice_payments_customer
            FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;
        END IF;

        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'due_payments') THEN
          FOR r IN (
            SELECT conname FROM pg_constraint 
            WHERE conrelid = 'due_payments'::regclass AND contype = 'f' AND confrelid = 'customers'::regclass
          ) LOOP
            EXECUTE 'ALTER TABLE due_payments DROP CONSTRAINT ' || quote_ident(r.conname);
          END LOOP;
          ALTER TABLE due_payments
            ADD CONSTRAINT fk_due_payments_customer
            FOREIGN KEY (customer_id) REFERENCES customers (customer_id) ON DELETE SET NULL;
        END IF;
      END $$;
    `);

    for (const schemaFile of ['credit_notes.sql', 'customer_refunds.sql']) {
      const candidates = [
        path.resolve(__dirname, '../../', schemaFile),
        path.resolve(process.cwd(), schemaFile),
      ];
      const resolvedPath = candidates.find((p) => fs.existsSync(p));
      if (!resolvedPath) {
        throw new Error(`Missing canonical SQL schema file: ${schemaFile}`);
      }
      const sql = fs.readFileSync(resolvedPath, 'utf8');
      await dbConfig.transaction(async (manager) => {
        await manager.query(sql);
      });
    }
  } catch (schemaErr) {
    console.warn('AMC / Service Requests / Complaints / Staff Spares / Credit Notes schema bootstrap check:', schemaErr);
  }

  // Media & Invoice Settings tables (independent of the blocks above so a failure
  // there never prevents them from being created).
  for (const schemaFile of [
    'media_assets.sql',
    'customer_notes.sql',
    'customer_activity_logs.sql',
    'organization_invoice_settings.sql',
    'document_snapshots.sql',
    'document_pdf_cache.sql',
    'document_share_tokens.sql',
    'calendar_events.sql',
    'staff_attendance_and_leaves.sql',
    'staff_targets.sql',
    'service_request_work_queue.sql',
    'gst_filing_bundles.sql',
    'security_roles_and_rbac.sql',
    'public_enquiries.sql',
    'staff_portal_and_payroll.sql',
    'superadmin_control_panel.sql',
    'superadmin_notifications.sql',
    'support_tickets.sql',
    'admin_notifications.sql',
    'push_notifications.sql',
    'organization_usage_monitoring.sql',
    'audit_logs.sql',
    'staff_spares_handling_columns.sql',
    'spare_parts_category_id.sql',
    'customer_products_category_id.sql',
    'customer_service_requests_additional_charges.sql',
    'customer_service_requests_billing_breakdown.sql',
    'customer_service_requests_verification_notes.sql',
    'service_reporting_schema_readiness.sql',
    'reports_category_stream_readiness.sql',
    'product_categories_tax_id.sql',
    'sales_orders_customer_segment.sql',
    'complaints_ten_day_remarks.sql',
    'credit_note_advance_invoice_trace.sql',
    'credit_note_payments.sql',
    'db_hardening_indexes_and_fks.sql',
    'expense_for_persons.sql',
    'migrate_manual_next_service_date.sql',
    'staff_referrals_and_quotation_source.sql',
    'password_reset_tokens.sql',
    'geofencing_attendance.sql',
  ]) {
    try {
      const candidates = [
        path.resolve(__dirname, '../../', schemaFile),
        path.resolve(process.cwd(), schemaFile),
      ];
      const resolvedPath = candidates.find((p) => fs.existsSync(p));
      if (!resolvedPath) {
        throw new Error(`Missing canonical SQL schema file: ${schemaFile}`);
      }
      await dbConfig.query(fs.readFileSync(resolvedPath, 'utf8'));
    } catch (schemaErr) {
      console.warn(`${schemaFile} schema bootstrap check:`, schemaErr);
    }
  }

  // Run tracked TypeORM migrations (each migration executes atomically in its own transaction)
  await dbConfig.runMigrations({ transaction: 'each' });

  return dbConfig;
}
