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
import { OrganizationInventorySettings } from '../models/entities/organization-inventory-settings';
import { InventoryBatch } from '../models/entities/inventory-batch';
import { SalesOrderItemBatch } from '../models/entities/sales-order-item-batch';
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
    OrganizationInventorySettings,
    InventoryBatch,
    SalesOrderItemBatch,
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

const SCHEMA_FILE = 'POSTGRES_DB.sql';

/**
 * Initialise the database connection.  Call once during app bootstrap.
 */
export async function initializeDatabase(): Promise<DataSource> {
  if (!dbConfig.isInitialized) {
    await dbConfig.initialize();
  }

  // POSTGRES_DB.sql is the only schema file. It is safe to re-run, and because it is
  // sent as one query it is applied completely or not at all.
  const schemaPath = [
    path.resolve(__dirname, '../../', SCHEMA_FILE),
    path.resolve(process.cwd(), SCHEMA_FILE),
  ].find((p) => fs.existsSync(p));
  if (!schemaPath) {
    throw new Error(`Missing SQL schema file: ${SCHEMA_FILE}`);
  }
  try {
    await dbConfig.query(fs.readFileSync(schemaPath, 'utf8'));
  } catch (schemaErr) {
    console.error(`${SCHEMA_FILE} was not applied, the database schema is unchanged:`, schemaErr);
  }

  // Run tracked TypeORM migrations (each migration executes atomically in its own transaction)
  await dbConfig.runMigrations({ transaction: 'each' });

  return dbConfig;
}
