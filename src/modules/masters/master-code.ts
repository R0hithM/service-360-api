import { EntityManager } from 'typeorm';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { unixSeconds } from '../../utils/unix-time';
import { MasterResourceConfig } from './masters.config';

export function formatMasterCode(prefix: string, sequence: number): string {
  return `${prefix}${String(sequence).padStart(3, '0')}`;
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

  const nextNumber = seq.lastNumber + 1;
  seq.lastNumber = nextNumber;
  seq.codePrefix = config.codePrefix;
  seq.updatedDate = now;
  await manager.save(seq);

  return formatMasterCode(config.codePrefix, nextNumber);
}
