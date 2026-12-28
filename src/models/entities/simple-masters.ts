import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { MasterBase } from './master-base';

@Entity({ name: 'colors' })
@Index('uq_colors_org_id', ['organizationId', 'colorId'], { unique: true })
@Index('uq_colors_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_colors_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_colors_organization_id', ['organizationId'])
@Index('idx_colors_is_active', ['isActive'])
export class Color extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'color_id' })
  colorId!: string;
}

@Entity({ name: 'customer_categories' })
@Index('uq_customer_categories_org_id', ['organizationId', 'customerCategoryId'], { unique: true })
@Index('uq_customer_categories_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_customer_categories_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_customer_categories_organization_id', ['organizationId'])
@Index('idx_customer_categories_is_active', ['isActive'])
export class CustomerCategory extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'customer_category_id' })
  customerCategoryId!: string;
}

@Entity({ name: 'customer_types' })
@Index('uq_customer_types_org_id', ['organizationId', 'customerTypeId'], { unique: true })
@Index('uq_customer_types_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_customer_types_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_customer_types_organization_id', ['organizationId'])
@Index('idx_customer_types_is_active', ['isActive'])
export class CustomerType extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'customer_type_id' })
  customerTypeId!: string;
}

@Entity({ name: 'customer_tags' })
@Index('uq_customer_tags_org_id', ['organizationId', 'customerTagId'], { unique: true })
@Index('uq_customer_tags_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_customer_tags_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_customer_tags_organization_id', ['organizationId'])
@Index('idx_customer_tags_is_active', ['isActive'])
export class CustomerTag extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'customer_tag_id' })
  customerTagId!: string;
}

@Entity({ name: 'lead_statuses' })
@Index('uq_lead_statuses_org_id', ['organizationId', 'leadStatusId'], { unique: true })
@Index('uq_lead_statuses_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_lead_statuses_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_lead_statuses_organization_id', ['organizationId'])
@Index('idx_lead_statuses_is_active', ['isActive'])
export class LeadStatus extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'lead_status_id' })
  leadStatusId!: string;
}

@Entity({ name: 'follow_up_types' })
@Index('uq_follow_up_types_org_id', ['organizationId', 'followUpTypeId'], { unique: true })
@Index('uq_follow_up_types_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_follow_up_types_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_follow_up_types_organization_id', ['organizationId'])
@Index('idx_follow_up_types_is_active', ['isActive'])
export class FollowUpType extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'follow_up_type_id' })
  followUpTypeId!: string;
}

@Entity({ name: 'follow_up_results' })
@Index('uq_follow_up_results_org_id', ['organizationId', 'followUpResultId'], { unique: true })
@Index('uq_follow_up_results_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_follow_up_results_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_follow_up_results_organization_id', ['organizationId'])
@Index('idx_follow_up_results_is_active', ['isActive'])
export class FollowUpResult extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'follow_up_result_id' })
  followUpResultId!: string;
}

@Entity({ name: 'priorities' })
@Index('uq_priorities_org_id', ['organizationId', 'priorityId'], { unique: true })
@Index('uq_priorities_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_priorities_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_priorities_organization_id', ['organizationId'])
@Index('idx_priorities_is_active', ['isActive'])
export class Priority extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'priority_id' })
  priorityId!: string;
}

@Entity({ name: 'lost_reasons' })
@Index('uq_lost_reasons_org_id', ['organizationId', 'lostReasonId'], { unique: true })
@Index('uq_lost_reasons_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_lost_reasons_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_lost_reasons_organization_id', ['organizationId'])
@Index('idx_lost_reasons_is_active', ['isActive'])
export class LostReason extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'lost_reason_id' })
  lostReasonId!: string;
}

@Entity({ name: 'brands' })
@Index('uq_brands_org_id', ['organizationId', 'brandId'], { unique: true })
@Index('uq_brands_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_brands_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_brands_organization_id', ['organizationId'])
@Index('idx_brands_is_active', ['isActive'])
export class Brand extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'brand_id' })
  brandId!: string;
}

@Entity({ name: 'units' })
@Index('uq_units_org_id', ['organizationId', 'unitId'], { unique: true })
@Index('uq_units_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_units_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_units_organization_id', ['organizationId'])
@Index('idx_units_is_active', ['isActive'])
export class Unit extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'unit_id' })
  unitId!: string;
}

@Entity({ name: 'product_categories' })
@Index('uq_product_categories_org_id', ['organizationId', 'productCategoryId'], { unique: true })
@Index('uq_product_categories_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_product_categories_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_product_categories_organization_id', ['organizationId'])
@Index('idx_product_categories_is_active', ['isActive'])
export class ProductCategory extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'product_category_id' })
  productCategoryId!: string;

  @Column({ type: 'varchar', length: 15, nullable: true })
  hsn!: string | null;

  @Column({ type: 'uuid', name: 'tax_id', nullable: true })
  taxId?: string | null;
}

@Entity({ name: 'warranty_types' })
@Index('uq_warranty_types_org_id', ['organizationId', 'warrantyTypeId'], { unique: true })
@Index('uq_warranty_types_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_warranty_types_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_warranty_types_organization_id', ['organizationId'])
@Index('idx_warranty_types_is_active', ['isActive'])
export class WarrantyType extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'warranty_type_id' })
  warrantyTypeId!: string;
}

@Entity({ name: 'service_types' })
@Index('uq_service_types_org_id', ['organizationId', 'serviceTypeId'], { unique: true })
@Index('uq_service_types_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_service_types_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_service_types_organization_id', ['organizationId'])
@Index('idx_service_types_is_active', ['isActive'])
export class ServiceType extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'service_type_id' })
  serviceTypeId!: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  price!: number;
}

@Entity({ name: 'complaint_types' })
@Index('uq_complaint_types_org_id', ['organizationId', 'complaintTypeId'], { unique: true })
@Index('uq_complaint_types_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_complaint_types_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_complaint_types_organization_id', ['organizationId'])
@Index('idx_complaint_types_is_active', ['isActive'])
export class ComplaintType extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'complaint_type_id' })
  complaintTypeId!: string;
}

@Entity({ name: 'service_statuses' })
@Index('uq_service_statuses_org_id', ['organizationId', 'serviceStatusId'], { unique: true })
@Index('uq_service_statuses_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_service_statuses_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_service_statuses_organization_id', ['organizationId'])
@Index('idx_service_statuses_is_active', ['isActive'])
export class ServiceStatus extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'service_status_id' })
  serviceStatusId!: string;
}

@Entity({ name: 'skills' })
@Index('uq_skills_org_id', ['organizationId', 'skillId'], { unique: true })
@Index('uq_skills_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_skills_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_skills_organization_id', ['organizationId'])
@Index('idx_skills_is_active', ['isActive'])
export class Skill extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'skill_id' })
  skillId!: string;
}

@Entity({ name: 'visit_types' })
@Index('uq_visit_types_org_id', ['organizationId', 'visitTypeId'], { unique: true })
@Index('uq_visit_types_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_visit_types_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_visit_types_organization_id', ['organizationId'])
@Index('idx_visit_types_is_active', ['isActive'])
export class VisitType extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'visit_type_id' })
  visitTypeId!: string;
}

@Entity({ name: 'stock_adjustment_reasons' })
@Index('uq_stock_adjustment_reasons_org_id', ['organizationId', 'stockAdjustmentReasonId'], {
  unique: true,
})
@Index('uq_stock_adjustment_reasons_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_stock_adjustment_reasons_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_stock_adjustment_reasons_organization_id', ['organizationId'])
@Index('idx_stock_adjustment_reasons_is_active', ['isActive'])
export class StockAdjustmentReason extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'stock_adjustment_reason_id' })
  stockAdjustmentReasonId!: string;
}

@Entity({ name: 'quotation_statuses' })
@Index('uq_quotation_statuses_org_id', ['organizationId', 'quotationStatusId'], { unique: true })
@Index('uq_quotation_statuses_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_quotation_statuses_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_quotation_statuses_organization_id', ['organizationId'])
@Index('idx_quotation_statuses_is_active', ['isActive'])
export class QuotationStatus extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'quotation_status_id' })
  quotationStatusId!: string;
}

@Entity({ name: 'sales_statuses' })
@Index('uq_sales_statuses_org_id', ['organizationId', 'salesStatusId'], { unique: true })
@Index('uq_sales_statuses_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_sales_statuses_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_sales_statuses_organization_id', ['organizationId'])
@Index('idx_sales_statuses_is_active', ['isActive'])
export class SalesStatus extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'sales_status_id' })
  salesStatusId!: string;
}

@Entity({ name: 'expense_categories' })
@Index('uq_expense_categories_org_id', ['organizationId', 'expenseCategoryId'], { unique: true })
@Index('uq_expense_categories_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_expense_categories_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_expense_categories_organization_id', ['organizationId'])
@Index('idx_expense_categories_is_active', ['isActive'])
export class ExpenseCategory extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'expense_category_id' })
  expenseCategoryId!: string;
}
