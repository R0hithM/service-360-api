import { EntityTarget, ObjectLiteral } from 'typeorm';
import { Brand, Color, CustomerCategory, CustomerTag, CustomerType, FollowUpResult, FollowUpType, LeadStatus, LostReason, Priority, Unit } from '../../models/entities/simple-masters';
import { LeadSource } from '../../models/entities/lead-source';
import { Location } from '../../models/entities/location';
import { MasterBase } from '../../models/entities/master-base';

export const MASTER_RESOURCE_KEYS = [
  'locations',
  'colors',
  'customer-categories',
  'customer-types',
  'customer-tags',
  'lead-sources',
  'lead-statuses',
  'follow-up-types',
  'follow-up-results',
  'priorities',
  'lost-reasons',
  'brands',
  'units',
] as const;

export type MasterResourceKey = (typeof MASTER_RESOURCE_KEYS)[number];

export type MasterEntity = MasterBase & ObjectLiteral;

export interface MasterResourceConfig {
  tableName: string;
  pk: string;
  entity: EntityTarget<MasterEntity>;
}

export const MASTER_CONFIGS: Record<MasterResourceKey, MasterResourceConfig> = {
  locations: { tableName: 'locations', pk: 'locationId', entity: Location },
  colors: { tableName: 'colors', pk: 'colorId', entity: Color },
  'customer-categories': {
    tableName: 'customer_categories',
    pk: 'customerCategoryId',
    entity: CustomerCategory,
  },
  'customer-types': { tableName: 'customer_types', pk: 'customerTypeId', entity: CustomerType },
  'customer-tags': { tableName: 'customer_tags', pk: 'customerTagId', entity: CustomerTag },
  'lead-sources': { tableName: 'lead_sources', pk: 'leadSourceId', entity: LeadSource },
  'lead-statuses': { tableName: 'lead_statuses', pk: 'leadStatusId', entity: LeadStatus },
  'follow-up-types': { tableName: 'follow_up_types', pk: 'followUpTypeId', entity: FollowUpType },
  'follow-up-results': {
    tableName: 'follow_up_results',
    pk: 'followUpResultId',
    entity: FollowUpResult,
  },
  priorities: { tableName: 'priorities', pk: 'priorityId', entity: Priority },
  'lost-reasons': { tableName: 'lost_reasons', pk: 'lostReasonId', entity: LostReason },
  brands: { tableName: 'brands', pk: 'brandId', entity: Brand },
  units: { tableName: 'units', pk: 'unitId', entity: Unit },
};
