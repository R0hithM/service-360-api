import { Service } from 'typedi';
import { EntityManager, EntityTarget, FindOptionsWhere } from 'typeorm';
import { dbConfig } from '../../config/db';
import { MasterAuditLog, MasterFieldChanges } from '../../models/entities/master-audit-log';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { unixSeconds } from '../../utils/unix-time';
import { MasterEntity, MasterResourceConfig } from './masters.config';
import { AUDIT_FIELDS, buildCreateRow } from './masters.mapper';
import { CreateMasterInput, MasterOption, MasterOptionOrderBy, MasterTableCount } from './masters.schema';

export interface MasterListFilter {
  organizationId: string;
  page: number;
  limit: number;
  search?: string;
  isActive?: boolean;
  orderByDisplayOrder?: boolean;
  searchSku?: boolean;
}

/** Filter for the lightweight dropdown `/options` query. */
export interface MasterOptionsFilter {
  organizationId: string;
  search?: string;
  orderBy?: MasterOptionOrderBy;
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

  /**
   * Lightweight, unpaginated query that returns only the columns needed to
   * populate a UI dropdown. Always scoped to active rows for the given
   * organization. Maps to a minimal {@link MasterOption} payload, so the
   * response stays small even when a table has hundreds of rows.
   */
  async listOptions(
    entity: EntityTarget<MasterEntity>,
    config: MasterResourceConfig,
    filter: MasterOptionsFilter,
  ): Promise<MasterOption[]> {
    const qb = dbConfig
      .getRepository(entity)
      .createQueryBuilder('e')
      .where('e.organizationId = :organizationId', { organizationId: filter.organizationId })
      .andWhere('e.isActive = :isActive', { isActive: true });

    if (filter.search) {
      if (config.searchSku) {
        qb.andWhere('(e.name ILIKE :search OR e.code ILIKE :search OR e.sku ILIKE :search)', {
          search: `%${filter.search}%`,
        });
      } else {
        qb.andWhere('(e.name ILIKE :search OR e.code ILIKE :search)', {
          search: `%${filter.search}%`,
        });
      }
    }

    const orderBy = filter.orderBy ?? 'displayOrder';
    if (orderBy === 'name') {
      qb.orderBy('e.name', 'ASC').addOrderBy('e.code', 'ASC');
    } else if (orderBy === 'createdDate') {
      qb.orderBy('e.createdDate', 'DESC');
    } else if (config.hasDisplayOrder) {
      qb.orderBy('e.displayOrder', 'ASC').addOrderBy('e.name', 'ASC');
    } else {
      qb.orderBy('e.name', 'ASC').addOrderBy('e.code', 'ASC');
    }

    const rows = await qb.getMany();
    return rows.map((row) => {
      const option: MasterOption = {
        id: String(row[config.pk]),
        code: row.code,
        name: row.name,
      };
      if (config.hasIsDefault) {
        option.isDefault = row.isDefault;
      }
      if (config.hasDisplayOrder) {
        option.displayOrder = row.displayOrder;
      }
      return option;
    });
  }

  /**
   * Returns aggregate counts for a master resource scoped to the given
   * organization. When the table has no `is_default` column the `default`
   * count is reported as 0.
   */
  async counts(
    entity: EntityTarget<MasterEntity>,
    organizationId: string,
    hasIsDefault: boolean,
  ): Promise<{ total: number; active: number; inactive: number; defaultCount: number }> {
    const qb = dbConfig
      .getRepository(entity)
      .createQueryBuilder('e')
      .select('COUNT(*)', 'total')
      .addSelect(
        `SUM(CASE WHEN e.isActive = TRUE THEN 1 ELSE 0 END)`,
        'active',
      )
      .addSelect(
        `SUM(CASE WHEN e.isActive = FALSE THEN 1 ELSE 0 END)`,
        'inactive',
      )
      .where('e.organizationId = :organizationId', { organizationId });

    if (hasIsDefault) {
      qb.addSelect(
        `SUM(CASE WHEN e.isDefault = TRUE THEN 1 ELSE 0 END)`,
        'defaultCount',
      );
    }

    const raw = (await qb.getRawOne()) as {
      total: string;
      active: string | null;
      inactive: string | null;
      defaultCount?: string | null;
    };

    return {
      total: Number(raw.total) || 0,
      active: Number(raw.active) || 0,
      inactive: Number(raw.inactive) || 0,
      defaultCount: hasIsDefault ? Number(raw.defaultCount) || 0 : 0,
    };
  }

  /**
   * Returns the total row count for every master table scoped to the given
   * organization in a single round-trip, via the
   * `fn_get_organization_master_counts` Postgres function. No active/inactive
   * or other filters are applied — only the organization_id filter.
   */
  async allCounts(organizationId: string): Promise<MasterTableCount[]> {
    const rows = (await dbConfig.query(
      'SELECT resource, table_name AS "tableName", count FROM fn_get_organization_master_counts($1)',
      [organizationId],
    )) as Array<{ resource: string; tableName: string; count: string }>;
    return rows.map((row) => ({
      resource: row.resource,
      tableName: row.tableName,
      count: Number(row.count) || 0,
    }));
  }

  createWithAudit(
    config: MasterResourceConfig,
    organizationId: string,
    userId: string,
    now: number,
    input: CreateMasterInput,
  ): Promise<MasterEntity> {
    return dbConfig.transaction(async (manager) => {
      const code = await this.allocateNextMasterCode(manager, config, organizationId);
      const row = buildCreateRow(config, organizationId, userId, now, input, code);
      const saved = await manager.getRepository(config.entity).save(row as MasterEntity);
      const fieldChanges: MasterFieldChanges = { code: { old: null, new: code } };
      for (const { prop, col } of AUDIT_FIELDS) {
        if (prop === 'code') {
          continue;
        }
        const value = row[String(prop)];
        if (value !== undefined) {
          fieldChanges[col] = { old: null, new: value ?? null };
        }
      }
      await manager.getRepository(MasterAuditLog).save({
        organizationId,
        masterTable: config.tableName,
        action: 'INSERT',
        fieldChanges,
        performedBy: userId,
        performedDate: now,
        recordId: String(saved[config.pk]),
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

  /**
   * Reserves the next org-scoped code for a master table inside the caller's
   * transaction (row lock on organization_code_sequences).
   */
  private async allocateNextMasterCode(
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
    
    return `${config.codePrefix}${String(nextNumber).padStart(3, '0')}`;
  }
}
