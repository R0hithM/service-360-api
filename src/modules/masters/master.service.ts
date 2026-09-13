import { Service } from 'typedi';
import { QueryFailedError } from 'typeorm';
import { ApiError } from '../../models/api-error';
import { MasterFieldChanges } from '../../models/entities/master-audit-log';
import { unixSeconds } from '../../utils/unix-time';
import { MasterAuditRepository } from './master-audit.repository';
import { MasterRepository } from './master.repository';
import {
  MASTER_CONFIGS,
  MasterEntity,
  MasterResourceConfig,
  MasterResourceKey,
} from './masters.config';
import { AUDIT_FIELDS, buildCreateRow, buildUpdatePatch } from './masters.mapper';
import {
  CreateMasterInput,
  ListMastersQuery,
  MasterAuditRecord,
  MasterListResult,
  MasterRecord,
  UpdateMasterInput,
} from './masters.schema';

function isUniqueConflict(error: unknown, fragment: string): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }
  const driverError = error.driverError as { code?: string; constraint?: string };
  return driverError.code === '23505' && Boolean(driverError.constraint?.includes(fragment));
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right) || (left && typeof left === 'object')) {
    return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
  }
  return left === right;
}

function diffMasterFields(
  before: Partial<MasterEntity>,
  after: Partial<MasterEntity>,
): MasterFieldChanges | null {
  const changes: MasterFieldChanges = {};
  for (const { prop, col } of AUDIT_FIELDS) {
    const key = String(prop);
    if (!(key in after)) {
      continue;
    }
    const oldVal = before[key];
    const newVal = after[key];
    if (!valuesEqual(oldVal, newVal)) {
      changes[col] = { old: oldVal ?? null, new: newVal ?? null };
    }
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

function toRecord(row: MasterEntity): MasterRecord {
  return row as MasterRecord;
}

@Service()
export class MasterService {
  constructor(
    private readonly masterRepository: MasterRepository,
    private readonly masterAuditRepository: MasterAuditRepository,
  ) {}

  async list(
    resource: MasterResourceKey,
    organizationId: string,
    query: ListMastersQuery,
  ): Promise<MasterListResult> {
    const config = MASTER_CONFIGS[resource];
    const { data, totalElements } = await this.masterRepository.list(config.entity, {
      organizationId,
      page: query.page,
      limit: query.limit,
      search: query.search,
      isActive: query.isActive,
      orderByDisplayOrder: config.hasDisplayOrder,
      searchSku: config.searchSku,
    });
    const totalPages = totalElements === 0 ? 0 : Math.ceil(totalElements / query.limit);
    return {
      totalPages,
      totalElements,
      pageOffset: query.page,
      pageSize: query.limit,
      data: data.map(toRecord),
    };
  }

  async getById(
    resource: MasterResourceKey,
    organizationId: string,
    id: string,
  ): Promise<MasterRecord> {
    const config = MASTER_CONFIGS[resource];
    const row = await this.masterRepository.findById(config.entity, config.pk, organizationId, id);
    if (!row) {
      throw new ApiError('Masters.getById', 'Master record not found');
    }
    return toRecord(row);
  }

  async getAudit(
    resource: MasterResourceKey,
    organizationId: string,
    id: string,
  ): Promise<MasterAuditRecord[]> {
    const config = MASTER_CONFIGS[resource];
    const row = await this.masterRepository.findById(config.entity, config.pk, organizationId, id);
    if (!row) {
      throw new ApiError('Masters.getAudit', 'Master record not found');
    }
    return this.masterAuditRepository.listByRecord(organizationId, config.tableName, id);
  }

  async create(
    resource: MasterResourceKey,
    organizationId: string,
    userId: string,
    input: CreateMasterInput,
  ): Promise<MasterRecord> {
    const config = MASTER_CONFIGS[resource];
    const now = unixSeconds();
    const code = input.code?.trim()
      ? input.code.trim()
      : await this.masterRepository.nextCode(config.entity, organizationId, config.codePrefix);
    const payload: CreateMasterInput = { ...input, code };
    await this.assertForeignKeys(config, organizationId, payload);
    const record = buildCreateRow(config, organizationId, userId, now, payload);
    const fieldChanges = diffMasterFields({}, record);
    try {
      const saved = await this.masterRepository.createWithAudit(
        config.entity,
        record,
        {
          organizationId,
          masterTable: config.tableName,
          action: 'INSERT',
          fieldChanges,
          performedBy: userId,
          performedDate: now,
        },
        config.pk,
        { clearOtherDefaults: Boolean(config.hasIsDefault && record.isDefault === true) },
      );
      return toRecord(saved);
    } catch (error) {
      this.rethrowUniqueConflict('Masters.create', error);
    }
  }

  async update(
    resource: MasterResourceKey,
    organizationId: string,
    userId: string,
    id: string,
    input: UpdateMasterInput,
  ): Promise<MasterRecord> {
    const config = MASTER_CONFIGS[resource];
    const existing = await this.masterRepository.findById(
      config.entity,
      config.pk,
      organizationId,
      id,
    );
    if (!existing) {
      throw new ApiError('Masters.update', 'Master record not found');
    }

    await this.assertForeignKeys(config, organizationId, input);
    const patch = buildUpdatePatch(config, userId, input);
    const after = { ...existing, ...patch };
    const fieldChanges = diffMasterFields(existing, after);
    const now = unixSeconds();

    try {
      const saved = await this.masterRepository.updateWithAudit(
        config.entity,
        config.pk,
        organizationId,
        id,
        patch,
        fieldChanges
          ? {
              organizationId,
              masterTable: config.tableName,
              recordId: id,
              action: 'UPDATE',
              fieldChanges,
              performedBy: userId,
              performedDate: now,
            }
          : null,
        { clearOtherDefaults: Boolean(config.hasIsDefault && patch.isDefault === true) },
      );
      return toRecord(saved);
    } catch (error) {
      this.rethrowUniqueConflict('Masters.update', error);
    }
  }

  async softDelete(
    resource: MasterResourceKey,
    organizationId: string,
    userId: string,
    id: string,
  ): Promise<boolean> {
    const config = MASTER_CONFIGS[resource];
    const existing = await this.masterRepository.findById(
      config.entity,
      config.pk,
      organizationId,
      id,
    );
    if (!existing) {
      throw new ApiError('Masters.softDelete', 'Master record not found');
    }
    if (!existing.isActive) {
      return true;
    }

    const now = unixSeconds();
    const patch: Partial<MasterEntity> = { isActive: false, updatedBy: userId };
    await this.masterRepository.updateWithAudit(
      config.entity,
      config.pk,
      organizationId,
      id,
      patch,
      {
        organizationId,
        masterTable: config.tableName,
        recordId: id,
        action: 'UPDATE',
        fieldChanges: { is_active: { old: true, new: false } },
        performedBy: userId,
        performedDate: now,
      },
    );
    return true;
  }

  private rethrowUniqueConflict(type: string, error: unknown): never {
    if (isUniqueConflict(error, '_org_sku')) {
      throw new ApiError(type, 'SKU already exists for this organization');
    }
    if (isUniqueConflict(error, '_org_code')) {
      throw new ApiError(type, 'Code already exists for this organization');
    }
    throw error;
  }

  private async assertForeignKeys(
    config: MasterResourceConfig,
    organizationId: string,
    input: CreateMasterInput | UpdateMasterInput,
  ): Promise<void> {
    const checks: { resource: MasterResourceKey; id: string | null | undefined; label: string }[] =
      [];
    if (config.extraKind === 'product' || config.extraKind === 'spare-part') {
      checks.push({ resource: 'brands', id: input.brandId, label: 'Brand' });
      checks.push({ resource: 'colors', id: input.colorId, label: 'Color' });
      checks.push({ resource: 'taxes', id: input.taxId, label: 'Tax' });
      checks.push({ resource: 'units', id: input.unitId, label: 'Unit' });
    }
    if (config.extraKind === 'product') {
      checks.push({ resource: 'product-categories', id: input.categoryId, label: 'Product category' });
      checks.push({
        resource: 'warranty-types',
        id: input.warrantyTypeId,
        label: 'Warranty type',
      });
    }

    for (const check of checks) {
      if (!check.id) {
        continue;
      }
      const target = MASTER_CONFIGS[check.resource];
      const row = await this.masterRepository.findById(
        target.entity,
        target.pk,
        organizationId,
        check.id,
      );
      if (!row) {
        throw new ApiError('Masters.foreignKey', `${check.label} not found in this organization`);
      }
    }
  }
}
