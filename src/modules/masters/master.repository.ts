import { Service } from 'typedi';
import { EntityManager, EntityTarget, FindOptionsWhere } from 'typeorm';
import { dbConfig } from '../../config/db';
import { MasterAuditLog, MasterFieldChanges } from '../../models/entities/master-audit-log';
import { MasterEntity } from './masters.config';

export interface MasterListFilter {
  organizationId: string;
  page: number;
  limit: number;
  search?: string;
  isActive?: boolean;
  orderByDisplayOrder?: boolean;
  searchSku?: boolean;
}

export interface MasterAuditWrite {
  organizationId: string;
  masterTable: string;
  recordId: string;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  fieldChanges: MasterFieldChanges | null;
  performedBy: string;
  performedDate: number;
}

@Service()
export class MasterRepository {
  findById(
    entity: EntityTarget<MasterEntity>,
    pk: string,
    organizationId: string,
    id: string,
  ): Promise<MasterEntity | null> {
    return dbConfig.getRepository(entity).findOne({
      where: { organizationId, [pk]: id } as FindOptionsWhere<MasterEntity>,
    });
  }

  async list(
    entity: EntityTarget<MasterEntity>,
    filter: MasterListFilter,
  ): Promise<{ data: MasterEntity[]; totalElements: number }> {
    const qb = dbConfig
      .getRepository(entity)
      .createQueryBuilder('e')
      .where('e.organizationId = :organizationId', { organizationId: filter.organizationId });

    if (filter.isActive !== undefined) {
      qb.andWhere('e.isActive = :isActive', { isActive: filter.isActive });
    }
    if (filter.search) {
      if (filter.searchSku) {
        qb.andWhere('(e.name ILIKE :search OR e.code ILIKE :search OR e.sku ILIKE :search)', {
          search: `%${filter.search}%`,
        });
      } else {
        qb.andWhere('(e.name ILIKE :search OR e.code ILIKE :search)', {
          search: `%${filter.search}%`,
        });
      }
    }

    if (filter.orderByDisplayOrder === false) {
      qb.orderBy('e.name', 'ASC').addOrderBy('e.code', 'ASC');
    } else {
      qb.orderBy('e.displayOrder', 'ASC').addOrderBy('e.name', 'ASC');
    }

    const totalElements = await qb.getCount();
    const data = await qb
      .skip((filter.page - 1) * filter.limit)
      .take(filter.limit)
      .getMany();

    return { data, totalElements };
  }

  async nextCode(
    entity: EntityTarget<MasterEntity>,
    organizationId: string,
    prefix: string,
  ): Promise<string> {
    const records = await dbConfig
      .getRepository(entity)
      .createQueryBuilder('e')
      .select('e.code', 'code')
      .where('e.organizationId = :organizationId', { organizationId })
      .getRawMany<Record<string, string>>();

    const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)$`, 'i');
    let maxSerial = 0;
    for (const record of records) {
      const code = record.code ?? record.e_code ?? Object.values(record)[0];
      const match = String(code ?? '').match(pattern);
      if (match) {
        maxSerial = Math.max(maxSerial, Number.parseInt(match[1], 10));
      }
    }
    return `${prefix}${String(maxSerial + 1).padStart(3, '0')}`;
  }

  createWithAudit(
    entity: EntityTarget<MasterEntity>,
    payload: Partial<MasterEntity>,
    audit: Omit<MasterAuditWrite, 'recordId'>,
    pk: string,
    options?: { clearOtherDefaults?: boolean },
  ): Promise<MasterEntity> {
    return dbConfig.transaction(async (manager) => {
      if (options?.clearOtherDefaults && audit.organizationId) {
        await this.clearOtherDefaults(manager, entity, audit.organizationId);
      }
      const saved = await manager.getRepository(entity).save(payload as MasterEntity);
      await manager.getRepository(MasterAuditLog).save({
        ...audit,
        recordId: String((saved as MasterEntity)[pk]),
      });
      return saved;
    });
  }

  updateWithAudit(
    entity: EntityTarget<MasterEntity>,
    pk: string,
    organizationId: string,
    id: string,
    patch: Partial<MasterEntity>,
    audit: MasterAuditWrite | null,
    options?: { clearOtherDefaults?: boolean },
  ): Promise<MasterEntity> {
    return dbConfig.transaction(async (manager) => {
      if (options?.clearOtherDefaults) {
        await this.clearOtherDefaults(manager, entity, organizationId, { pk, id });
      }
      await manager.getRepository(entity).update(
        { organizationId, [pk]: id } as FindOptionsWhere<MasterEntity>,
        patch,
      );
      const updated = await manager.getRepository(entity).findOneOrFail({
        where: { organizationId, [pk]: id } as FindOptionsWhere<MasterEntity>,
      });
      if (audit) {
        await manager.getRepository(MasterAuditLog).save(audit);
      }
      return updated;
    });
  }

  /**
   * Ensures at most one default per organization by clearing is_default on
   * every other row. When `except` is omitted (create), all current defaults
   * in the org are cleared.
   */
  private async clearOtherDefaults(
    manager: EntityManager,
    entity: EntityTarget<MasterEntity>,
    organizationId: string,
    except?: { pk: string; id: string },
  ): Promise<void> {
    const metadata = manager.getRepository(entity).metadata;
    const tableName = metadata.tableName;
    const params: unknown[] = [organizationId];
    let sql = `UPDATE "${tableName}" SET is_default = FALSE WHERE organization_id = $1 AND is_default = TRUE`;
    if (except) {
      const pkName = metadata.findColumnWithPropertyName(except.pk)?.databaseName ?? except.pk;
      params.push(except.id);
      sql += ` AND "${pkName}" <> $2`;
    }
    await manager.query(sql, params);
  }
}
