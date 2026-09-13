import { EntityTarget, ObjectLiteral } from 'typeorm';
import { AmcPlan } from '../../models/entities/amc-plan';
import { LeadSource } from '../../models/entities/lead-source';
import { Location } from '../../models/entities/location';
import { TenantMaster } from '../../models/entities/master-base';
import { PaymentMode } from '../../models/entities/payment-mode';
import { Product } from '../../models/entities/product';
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
} from '../../models/entities/simple-masters';
import { SparePart } from '../../models/entities/spare-part';
import { Supplier } from '../../models/entities/supplier';
import { Tax } from '../../models/entities/tax';
import { Warranty } from '../../models/entities/warranty';

/** Lookup tables with the shared 13-column schema (common CRUD payload). */
export const SIMPLE_MASTER_RESOURCE_KEYS = [
  'colors',
  'customer-categories',
  'customer-types',
  'customer-tags',
  'lead-statuses',
  'follow-up-types',
  'follow-up-results',
  'priorities',
  'lost-reasons',
  'brands',
  'units',
  'warranty-types',
  'complaint-types',
  'service-statuses',
  'skills',
  'visit-types',
  'stock-adjustment-reasons',
  'quotation-statuses',
  'sales-statuses',
  'expense-categories',
] as const;

/** Any master with extra columns gets its own typed API (Swagger payload/response). */
export const SPECIALIZED_MASTER_RESOURCE_KEYS = [
  'locations',
  'lead-sources',
  'product-categories',
  'service-types',
  'taxes',
  'products',
  'spare-parts',
  'amc-plans',
  'warranties',
  'suppliers',
  'payment-modes',
] as const;

export const MASTER_RESOURCE_KEYS = [
  ...SIMPLE_MASTER_RESOURCE_KEYS,
  ...SPECIALIZED_MASTER_RESOURCE_KEYS,
] as const;

export type SimpleMasterResourceKey = (typeof SIMPLE_MASTER_RESOURCE_KEYS)[number];
export type SpecializedMasterResourceKey = (typeof SPECIALIZED_MASTER_RESOURCE_KEYS)[number];
export type MasterResourceKey = (typeof MASTER_RESOURCE_KEYS)[number];

export type MasterEntity = TenantMaster & ObjectLiteral;

export type MasterExtraKind =
  | 'none'
  | 'location'
  | 'lead-source'
  | 'product-category'
  | 'service-type'
  | 'tax'
  | 'product'
  | 'spare-part'
  | 'amc-plan'
  | 'warranty'
  | 'supplier'
  | 'payment-mode';

export interface MasterResourceConfig {
  tableName: string;
  pk: string;
  entity: EntityTarget<MasterEntity>;
  extraKind: MasterExtraKind;
  hasDisplayOrder: boolean;
  hasColor: boolean;
  hasIsDefault: boolean;
  searchSku: boolean;
}

function standard(
  tableName: string,
  pk: string,
  entity: EntityTarget<MasterEntity>,
  extraKind: MasterExtraKind = 'none',
): MasterResourceConfig {
  return {
    tableName,
    pk,
    entity,
    extraKind,
    hasDisplayOrder: true,
    hasColor: true,
    hasIsDefault: true,
    searchSku: false,
  };
}

export const MASTER_CONFIGS: Record<MasterResourceKey, MasterResourceConfig> = {
  locations: standard('locations', 'locationId', Location, 'location'),
  colors: standard('colors', 'colorId', Color),
  'customer-categories': standard(
    'customer_categories',
    'customerCategoryId',
    CustomerCategory,
  ),
  'customer-types': standard('customer_types', 'customerTypeId', CustomerType),
  'customer-tags': standard('customer_tags', 'customerTagId', CustomerTag),
  'lead-sources': standard('lead_sources', 'leadSourceId', LeadSource, 'lead-source'),
  'lead-statuses': standard('lead_statuses', 'leadStatusId', LeadStatus),
  'follow-up-types': standard('follow_up_types', 'followUpTypeId', FollowUpType),
  'follow-up-results': standard('follow_up_results', 'followUpResultId', FollowUpResult),
  priorities: standard('priorities', 'priorityId', Priority),
  'lost-reasons': standard('lost_reasons', 'lostReasonId', LostReason),
  brands: standard('brands', 'brandId', Brand),
  units: standard('units', 'unitId', Unit),
  'product-categories': standard(
    'product_categories',
    'productCategoryId',
    ProductCategory,
    'product-category',
  ),
  'warranty-types': standard('warranty_types', 'warrantyTypeId', WarrantyType),
  'service-types': standard('service_types', 'serviceTypeId', ServiceType, 'service-type'),
  'complaint-types': standard('complaint_types', 'complaintTypeId', ComplaintType),
  'service-statuses': standard('service_statuses', 'serviceStatusId', ServiceStatus),
  skills: standard('skills', 'skillId', Skill),
  'visit-types': standard('visit_types', 'visitTypeId', VisitType),
  'stock-adjustment-reasons': standard(
    'stock_adjustment_reasons',
    'stockAdjustmentReasonId',
    StockAdjustmentReason,
  ),
  'quotation-statuses': standard('quotation_statuses', 'quotationStatusId', QuotationStatus),
  'sales-statuses': standard('sales_statuses', 'salesStatusId', SalesStatus),
  'expense-categories': standard('expense_categories', 'expenseCategoryId', ExpenseCategory),
  taxes: standard('taxes', 'taxId', Tax, 'tax'),
  products: {
    tableName: 'products',
    pk: 'productId',
    entity: Product,
    extraKind: 'product',
    hasDisplayOrder: false,
    hasColor: false,
    hasIsDefault: false,
    searchSku: true,
  },
  'spare-parts': {
    tableName: 'spare_parts',
    pk: 'sparePartId',
    entity: SparePart,
    extraKind: 'spare-part',
    hasDisplayOrder: false,
    hasColor: false,
    hasIsDefault: false,
    searchSku: true,
  },
  'amc-plans': standard('amc_plans', 'amcPlanId', AmcPlan, 'amc-plan'),
  warranties: standard('warranties', 'warrantyId', Warranty, 'warranty'),
  suppliers: standard('suppliers', 'supplierId', Supplier, 'supplier'),
  'payment-modes': standard('payment_modes', 'paymentModeId', PaymentMode, 'payment-mode'),
};

export function isSpecializedMaster(resource: MasterResourceKey): boolean {
  return (SPECIALIZED_MASTER_RESOURCE_KEYS as readonly string[]).includes(resource);
}
