import { EntityManager } from 'typeorm';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { unixSeconds } from '../../utils/unix-time';
import { MasterResourceConfig } from './masters.config';

const MASTER_TABLE_NAMES = new Set([
  'locations',
  'colors',
  'customer_categories',
  'customer_types',
  'customer_tags',
  'lead_sources',
  'lead_statuses',
  'follow_up_types',
  'follow_up_results',
  'priorities',
  'lost_reasons',
  'brands',
  'units',
  'product_categories',
  'warranty_types',
  'service_types',
  'complaint_types',
  'service_statuses',
  'skills',
  'visit_types',
  'stock_adjustment_reasons',
  'quotation_statuses',
  'sales_statuses',
  'expense_categories',
  'taxes',
  'products',
  'spare_parts',
  'amc_plans',
  'warranties',
  'suppliers',
  'payment_modes',
]);

export function formatMasterCode(prefix: string, sequence: number): string {
  return `${prefix}${String(sequence).padStart(3, '0')}`;
}

async function maxExistingCodeNumber(
  manager: EntityManager,
  tableName: string,
  organizationId: string,
  prefix: string,
): Promise<number> {
  if (!MASTER_TABLE_NAMES.has(tableName)) {
    throw new Error(`Unsupported master table for code generation: ${tableName}`);
  }

  const rows = (await manager.query(
    `SELECT COALESCE(MAX(CAST(SUBSTRING(code FROM $2::int) AS INTEGER)), 0) AS max
     FROM ${tableName}
     WHERE organization_id = $1
       AND code ~ ('^' || $3 || '[0-9]+$')`,
    [organizationId, prefix.length + 1, prefix],
  )) as Array<{ max: string | number }>;

  return Number(rows[0]?.max ?? 0);
}

/**
 * Reserves the next org-scoped code for a master table inside the caller's
 * transaction (row lock on organization_code_sequences).
 */
export async function allocateNextMasterCode(
  manager: EntityManager,
  config: MasterResourceConfig,
  organizationId: string,
): Promise<string> {
  const now = unixSeconds();

  await manager
    .createQueryBuilder()
    .insert()
    .into(OrganizationCodeSequence)
    .values({
      organizationId,
      masterTable: config.tableName,
      codePrefix: config.codePrefix,
      lastNumber: 0,
      createdDate: now,
      updatedDate: now,
    })
    .orIgnore()
    .execute();

  const seq = await manager
    .getRepository(OrganizationCodeSequence)
    .createQueryBuilder('s')
    .setLock('pessimistic_write')
    .where('s.organizationId = :organizationId', { organizationId })
    .andWhere('s.masterTable = :masterTable', { masterTable: config.tableName })
    .getOneOrFail();

  const existingMax = await maxExistingCodeNumber(
    manager,
    config.tableName,
    organizationId,
    config.codePrefix,
  );
  const nextNumber = Math.max(seq.lastNumber, existingMax) + 1;
  seq.lastNumber = nextNumber;
  seq.codePrefix = config.codePrefix;
  seq.updatedDate = now;
  await manager.save(seq);

  return formatMasterCode(config.codePrefix, nextNumber);
}
