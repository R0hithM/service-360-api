import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type InventoryTrackingMode = 'normal' | 'batch';
export type BatchAllocationStrategy = 'FEFO' | 'MANUAL';

@Entity({ name: 'organization_inventory_settings' })
export class OrganizationInventorySettings {
  @PrimaryGeneratedColumn('uuid', { name: 'setting_id' })
  settingId!: string;

  @Index('uq_org_inventory_settings_org_id', { unique: true })
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 20, name: 'tracking_mode', default: 'normal' })
  trackingMode!: InventoryTrackingMode;

  @Column({ type: 'varchar', length: 10, name: 'default_allocation_strategy', default: 'FEFO' })
  defaultAllocationStrategy!: BatchAllocationStrategy;

  @Column({ type: 'boolean', name: 'allow_manual_batch_selection', default: true })
  allowManualBatchSelection!: boolean;

  @Column({ type: 'boolean', name: 'block_expired_sales', default: true })
  blockExpiredSales!: boolean;

  @Column({ type: 'int', name: 'expiry_alert_days', default: 30 })
  expiryAlertDays!: number;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
