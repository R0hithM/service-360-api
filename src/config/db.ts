import { DataSource } from 'typeorm';
import { env } from './env';
import { AmcPlan } from '../models/entities/amc-plan';
import { Customer } from '../models/entities/customer';
import { CustomerProduct } from '../models/entities/customer-product';
import { CustomerSparePart } from '../models/entities/customer-spare-part';
import { CustomerWarrantyService } from '../models/entities/customer-warranty-service';
import { Invoice } from '../models/entities/invoice';
import { InvoicePayment } from '../models/entities/invoice-payment';
import { DuePayment } from '../models/entities/due-payment';
import { Lead } from '../models/entities/lead';
import { LeadFollowup } from '../models/entities/lead-followup';
import { LeadLog } from '../models/entities/lead-log';
import { LeadProduct } from '../models/entities/lead-product';
import { LeadSource } from '../models/entities/lead-source';
import { LeadValueAdjustment } from '../models/entities/lead-value-adjustment';
import { Location } from '../models/entities/location';
import { MasterAuditLog } from '../models/entities/master-audit-log';
import { Organization } from '../models/entities/organization';
import { OrganizationCodeSequence } from '../models/entities/organization-code-sequence';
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
import { SalesOrder } from '../models/entities/sales-order';
import { SalesOrderItem } from '../models/entities/sales-order-item';
import { SalesOrderPayment } from '../models/entities/sales-order-payment';
import { SalesReturn } from '../models/entities/sales-return';
import { SalesReturnItem } from '../models/entities/sales-return-item';
import { StockAdjustment } from '../models/entities/stock-adjustment';
import { InventoryTransaction } from '../models/entities/inventory-transaction';
import { Expense } from '../models/entities/expense';
import { OrderRequest } from '../models/entities/order-request';
import { ExchangeTransaction } from '../models/entities/exchange-transaction';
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
    LeadProduct,
    LeadFollowup,
    LeadLog,
    LeadValueAdjustment,
    Customer,
    CustomerProduct,
    CustomerSparePart,
    CustomerWarrantyService,
    Invoice,
    InvoicePayment,
    DuePayment,
    Quotation,
    QuotationItem,
    StaffMember,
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
    OrderRequest,
    ExchangeTransaction,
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
  return dbConfig;
}
