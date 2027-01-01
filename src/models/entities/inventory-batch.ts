import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

export type InventoryBatchItemType = 'product' | 'spare_part';
export type InventoryBatchStatus = 'ACTIVE' | 'EXPIRED' | 'DEPLETED' | 'BLOCKED';

@Entity({ name: 'inventory_batches' })
@Index('idx_inv_batches_org_product_fefo', ['organizationId', 'productId', 'expiryDate', 'createdDate'])
@Index('idx_inv_batches_org_spare_fefo', ['organizationId', 'sparePartId', 'expiryDate', 'createdDate'])
@Index('idx_inv_batches_org_expiry', ['organizationId', 'expiryDate'])
export class InventoryBatch {
  @PrimaryGeneratedColumn('uuid', { name: 'batch_id' })
  batchId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 20, name: 'item_type', default: 'product' })
  itemType!: InventoryBatchItemType;

  @Column({ type: 'uuid', name: 'product_id', nullable: true })
  productId!: string | null;

  @Column({ type: 'uuid', name: 'spare_part_id', nullable: true })
  sparePartId!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'batch_number' })
  batchNumber!: string;

  @Column({ type: 'uuid', name: 'supplier_id', nullable: true })
  supplierId!: string | null;

  @Column({ type: 'uuid', name: 'purchase_order_id', nullable: true })
  purchaseOrderId!: string | null;

  @Column({ type: 'uuid', name: 'purchase_order_item_id', nullable: true })
  purchaseOrderItemId!: string | null;

  @Column({ type: 'date', name: 'manufacturing_date', nullable: true })
  manufacturingDate!: string | null;

  @Column({ type: 'date', name: 'expiry_date', nullable: true })
  expiryDate!: string | null;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'purchase_price',
    transformer: requiredNumericTransformer,
  })
  purchasePrice!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  mrp!: number;

  @Column({ type: 'int', name: 'initial_quantity', default: 0 })
  initialQuantity!: number;

  @Column({ type: 'int', name: 'available_quantity', default: 0 })
  availableQuantity!: number;

  @Column({ type: 'int', name: 'reserved_quantity', default: 0 })
  reservedQuantity!: number;

  @Column({ type: 'int', name: 'damaged_quantity', default: 0 })
  damagedQuantity!: number;

  @Column({ type: 'varchar', length: 20, default: 'ACTIVE' })
  status!: InventoryBatchStatus;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
