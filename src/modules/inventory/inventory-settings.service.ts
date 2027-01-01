import { Service } from 'typedi';
import { EntityManager } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import {
  BatchAllocationStrategy,
  InventoryTrackingMode,
  OrganizationInventorySettings,
} from '../../models/entities/organization-inventory-settings';
import { unixSeconds } from '../../utils/unix-time';

export interface InventorySettingsDto {
  trackingMode: InventoryTrackingMode;
  defaultAllocationStrategy: BatchAllocationStrategy;
  allowManualBatchSelection: boolean;
  blockExpiredSales: boolean;
  expiryAlertDays: number;
  updatedBy: string | null;
  updatedDate: number | null;
}

export interface UpdateInventorySettingsInput {
  trackingMode?: InventoryTrackingMode;
  defaultAllocationStrategy?: BatchAllocationStrategy;
  allowManualBatchSelection?: boolean;
  blockExpiredSales?: boolean;
  expiryAlertDays?: number;
}

const DEFAULT_SETTINGS: InventorySettingsDto = {
  trackingMode: 'normal',
  defaultAllocationStrategy: 'FEFO',
  allowManualBatchSelection: true,
  blockExpiredSales: true,
  expiryAlertDays: 30,
  updatedBy: null,
  updatedDate: null,
};

@Service()
export class InventorySettingsService {
  /**
   * Returns org-level inventory tracking config, defaulting to Normal mode
   * without creating database rows unnecessarily.
   */
  async getSettings(organizationId: string, manager?: EntityManager): Promise<InventorySettingsDto> {
    const repo = (manager ?? dbConfig).getRepository(OrganizationInventorySettings);
    const row = await repo.findOne({ where: { organizationId } });
    if (!row) {
      return { ...DEFAULT_SETTINGS };
    }
    return {
      trackingMode: row.trackingMode === 'batch' ? 'batch' : 'normal',
      defaultAllocationStrategy: row.defaultAllocationStrategy === 'MANUAL' ? 'MANUAL' : 'FEFO',
      allowManualBatchSelection: Boolean(row.allowManualBatchSelection),
      blockExpiredSales: Boolean(row.blockExpiredSales),
      expiryAlertDays: Number(row.expiryAlertDays ?? 30),
      updatedBy: row.updatedBy ?? null,
      updatedDate: row.updatedDate ?? null,
    };
  }

  /** Fast helper used inside PO/SO transactions. */
  async isBatchModeEnabled(organizationId: string, manager?: EntityManager): Promise<boolean> {
    const settings = await this.getSettings(organizationId, manager);
    return settings.trackingMode === 'batch';
  }

  /**
   * Updates org-level inventory tracking config.
   * Switching batch -> normal is blocked with 409 Conflict if any unresolved
   * batch stock (available_quantity > 0) remains.
   */
  async updateSettings(
    organizationId: string,
    userId: string,
    input: UpdateInventorySettingsInput,
  ): Promise<InventorySettingsDto> {
    const repo = dbConfig.getRepository(OrganizationInventorySettings);
    const existing = await repo.findOne({ where: { organizationId } });
    const currentMode: InventoryTrackingMode = existing?.trackingMode === 'batch' ? 'batch' : 'normal';
    const nextMode: InventoryTrackingMode = input.trackingMode ?? currentMode;

    if (currentMode === 'batch' && nextMode === 'normal') {
      const checkRows = (await dbConfig.query(
        `SELECT
           COUNT(*)::int AS "batchCount",
           COALESCE(SUM(available_quantity), 0)::int AS "totalQty"
         FROM inventory_batches
         WHERE organization_id = $1
           AND is_deleted = FALSE
           AND available_quantity > 0`,
        [organizationId],
      )) as Array<{ batchCount: number; totalQty: number }>;

      const batchCount = Number(checkRows[0]?.batchCount ?? 0);
      const totalQty = Number(checkRows[0]?.totalQty ?? 0);
      if (batchCount > 0 || totalQty > 0) {
        throw new ApiError(
          'InventorySettings.update',
          `Cannot disable Batch-wise Inventory while ${totalQty} unit(s) remain across ${batchCount} active batch(es). Please reconcile or adjust all open batch stock to 0 first.`,
          409,
        );
      }
    }

    const now = unixSeconds();
    if (existing) {
      if (input.trackingMode !== undefined) existing.trackingMode = input.trackingMode;
      if (input.defaultAllocationStrategy !== undefined) {
        existing.defaultAllocationStrategy = input.defaultAllocationStrategy;
      }
      if (input.allowManualBatchSelection !== undefined) {
        existing.allowManualBatchSelection = input.allowManualBatchSelection;
      }
      if (input.blockExpiredSales !== undefined) {
        existing.blockExpiredSales = input.blockExpiredSales;
      }
      if (input.expiryAlertDays !== undefined) {
        existing.expiryAlertDays = input.expiryAlertDays;
      }
      existing.updatedBy = userId;
      existing.updatedDate = now;
      await repo.save(existing);
    } else {
      const created = repo.create({
        organizationId,
        trackingMode: input.trackingMode ?? 'normal',
        defaultAllocationStrategy: input.defaultAllocationStrategy ?? 'FEFO',
        allowManualBatchSelection: input.allowManualBatchSelection ?? true,
        blockExpiredSales: input.blockExpiredSales ?? true,
        expiryAlertDays: input.expiryAlertDays ?? 30,
        updatedBy: userId,
        createdDate: now,
        updatedDate: now,
      });
      await repo.save(created);
    }

    return this.getSettings(organizationId);
  }
}
