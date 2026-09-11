import { Service } from 'typedi';
import { QueryFailedError } from 'typeorm';
import { ApiError } from '../../models/api-error';
import { MasterFieldChanges } from '../../models/entities/master-audit-log';
import { unixSeconds } from '../../utils/unix-time';
import { MasterAuditRepository } from './master-audit.repository';
import { MasterRepository } from './master.repository';
import { MASTER_CONFIGS, MasterEntity, MasterResourceKey } from './masters.config';
import {
  CreateMasterInput,
  ListMastersQuery,
  MasterAuditRecord,
  MasterListResult,
  MasterRecord,
  UpdateMasterInput,
} from './masters.schema';

const AUDIT_FIELDS: { prop: keyof MasterEntity | string; col: string }[] = [
  { prop: 'code', col: 'code' },
  { prop: 'name', col: 'name' },
  { prop: 'description', col: 'description' },
  { prop: 'displayOrder', col: 'display_order' },
  { prop: 'color', col: 'color' },
  { prop: 'icon', col: 'icon' },
  { prop: 'isDefault', col: 'is_default' },
  { prop: 'isActive', col: 'is_active' },
  { prop: 'mainAreas', col: 'main_areas' },
  { prop: 'referencePerson', col: 'reference_person' },
  { prop: 'referencePhone', col: 'reference_phone' },
];

function isCodeConflict(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }
  const driverError = error.driverError as { code?: string; constraint?: string };
  return driverError.code === '23505' && Boolean(driverError.constraint?.includes('_org_code'));
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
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
    const row: Partial<MasterEntity> = {
      organizationId,
      code: input.code,
      name: input.name,
      description: input.description ?? null,
      displayOrder: input.displayOrder ?? 0,
      color: input.color ?? null,
      icon: input.icon ?? null,
      isDefault: input.isDefault ?? false,
      isActive: input.isActive ?? true,
      createdDate: now,
      updatedDate: now,
      createdBy: userId,
      updatedBy: userId,
    };
    if (resource === 'locations') {
      row.mainAreas = input.mainAreas ?? null;
    }
    if (resource === 'lead-sources') {
      row.referencePerson = input.referencePerson ?? null;
      row.referencePhone = input.referencePhone ?? null;
    }

    const fieldChanges = diffMasterFields({}, row);
    try {
      const saved = await this.masterRepository.createWithAudit(
        config.entity,
        row,
        {
          organizationId,
          masterTable: config.tableName,
          action: 'INSERT',
          fieldChanges,
          performedBy: userId,
          performedDate: now,
        },
        config.pk,
      );
      return toRecord(saved);
    } catch (error) {
      if (isCodeConflict(error)) {
        throw new ApiError('Masters.create', 'Code already exists for this organization');
      }
      throw error;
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

    const patch: Partial<MasterEntity> = { updatedBy: userId };
    if (input.code !== undefined) patch.code = input.code;
    if (input.name !== undefined) patch.name = input.name;
    if (input.description !== undefined) patch.description = input.description;
    if (input.displayOrder !== undefined) patch.displayOrder = input.displayOrder;
    if (input.color !== undefined) patch.color = input.color;
    if (input.icon !== undefined) patch.icon = input.icon;
    if (input.isDefault !== undefined) patch.isDefault = input.isDefault;
    if (input.isActive !== undefined) patch.isActive = input.isActive;
    if (resource === 'locations' && input.mainAreas !== undefined) {
      patch.mainAreas = input.mainAreas;
    }
    if (resource === 'lead-sources') {
      if (input.referencePerson !== undefined) patch.referencePerson = input.referencePerson;
      if (input.referencePhone !== undefined) patch.referencePhone = input.referencePhone;
    }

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
      );
      return toRecord(saved);
    } catch (error) {
      if (isCodeConflict(error)) {
        throw new ApiError('Masters.update', 'Code already exists for this organization');
      }
      throw error;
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
}
