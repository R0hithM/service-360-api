import { Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { MasterBase } from './master-base';

@Entity({ name: 'colors' })
@Index('uq_colors_org_id', ['organizationId', 'colorId'], { unique: true })
@Index('uq_colors_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_colors_organization_id', ['organizationId'])
@Index('idx_colors_is_active', ['isActive'])
export class Color extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'color_id' })
  colorId!: string;
}

@Entity({ name: 'customer_categories' })
@Index('uq_customer_categories_org_id', ['organizationId', 'customerCategoryId'], { unique: true })
@Index('uq_customer_categories_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_customer_categories_organization_id', ['organizationId'])
@Index('idx_customer_categories_is_active', ['isActive'])
export class CustomerCategory extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'customer_category_id' })
  customerCategoryId!: string;
}

@Entity({ name: 'customer_types' })
@Index('uq_customer_types_org_id', ['organizationId', 'customerTypeId'], { unique: true })
@Index('uq_customer_types_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_customer_types_organization_id', ['organizationId'])
@Index('idx_customer_types_is_active', ['isActive'])
export class CustomerType extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'customer_type_id' })
  customerTypeId!: string;
}

@Entity({ name: 'customer_tags' })
@Index('uq_customer_tags_org_id', ['organizationId', 'customerTagId'], { unique: true })
@Index('uq_customer_tags_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_customer_tags_organization_id', ['organizationId'])
@Index('idx_customer_tags_is_active', ['isActive'])
export class CustomerTag extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'customer_tag_id' })
  customerTagId!: string;
}

@Entity({ name: 'lead_statuses' })
@Index('uq_lead_statuses_org_id', ['organizationId', 'leadStatusId'], { unique: true })
@Index('uq_lead_statuses_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_lead_statuses_organization_id', ['organizationId'])
@Index('idx_lead_statuses_is_active', ['isActive'])
export class LeadStatus extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'lead_status_id' })
  leadStatusId!: string;
}

@Entity({ name: 'follow_up_types' })
@Index('uq_follow_up_types_org_id', ['organizationId', 'followUpTypeId'], { unique: true })
@Index('uq_follow_up_types_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_follow_up_types_organization_id', ['organizationId'])
@Index('idx_follow_up_types_is_active', ['isActive'])
export class FollowUpType extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'follow_up_type_id' })
  followUpTypeId!: string;
}

@Entity({ name: 'follow_up_results' })
@Index('uq_follow_up_results_org_id', ['organizationId', 'followUpResultId'], { unique: true })
@Index('uq_follow_up_results_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_follow_up_results_organization_id', ['organizationId'])
@Index('idx_follow_up_results_is_active', ['isActive'])
export class FollowUpResult extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'follow_up_result_id' })
  followUpResultId!: string;
}

@Entity({ name: 'priorities' })
@Index('uq_priorities_org_id', ['organizationId', 'priorityId'], { unique: true })
@Index('uq_priorities_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_priorities_organization_id', ['organizationId'])
@Index('idx_priorities_is_active', ['isActive'])
export class Priority extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'priority_id' })
  priorityId!: string;
}

@Entity({ name: 'lost_reasons' })
@Index('uq_lost_reasons_org_id', ['organizationId', 'lostReasonId'], { unique: true })
@Index('uq_lost_reasons_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_lost_reasons_organization_id', ['organizationId'])
@Index('idx_lost_reasons_is_active', ['isActive'])
export class LostReason extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'lost_reason_id' })
  lostReasonId!: string;
}

@Entity({ name: 'brands' })
@Index('uq_brands_org_id', ['organizationId', 'brandId'], { unique: true })
@Index('uq_brands_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_brands_organization_id', ['organizationId'])
@Index('idx_brands_is_active', ['isActive'])
export class Brand extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'brand_id' })
  brandId!: string;
}

@Entity({ name: 'units' })
@Index('uq_units_org_id', ['organizationId', 'unitId'], { unique: true })
@Index('uq_units_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_units_organization_id', ['organizationId'])
@Index('idx_units_is_active', ['isActive'])
export class Unit extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'unit_id' })
  unitId!: string;
}
