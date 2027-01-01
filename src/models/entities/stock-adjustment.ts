import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { Organization } from './organization';
import { Product } from './product';
import { SparePart } from './spare-part';
import { User } from './user';

@Entity({ name: 'stock_adjustments' })
@Index('uq_stock_adjustments_org_number', ['organizationId', 'adjustmentNumber'], { unique: true })
@Index('idx_stock_adjustments_organization_id', ['organizationId'])
@Index('idx_stock_adjustments_product', ['organizationId', 'productId'])
@Index('idx_stock_adjustments_spare_part', ['organizationId', 'sparePartId'])
export class StockAdjustment {
  @PrimaryGeneratedColumn('uuid', { name: 'stock_adjustment_id' })
  stockAdjustmentId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @ManyToOne(() => Organization, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organization_id' })
  organization?: Organization;

  @Column({ type: 'varchar', length: 50, name: 'adjustment_number' })
  adjustmentNumber!: string;

  @Column({ type: 'varchar', length: 20, name: 'item_type', default: 'product' })
  itemType!: 'product' | 'spare_part';

  @Column({ type: 'uuid', name: 'product_id', nullable: true })
  productId!: string | null;

  @ManyToOne(() => Product, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'product_id' })
  product?: Product | null;

  @Column({ type: 'uuid', name: 'spare_part_id', nullable: true })
  sparePartId!: string | null;

  @Column({ type: 'uuid', name: 'batch_id', nullable: true })
  batchId!: string | null;

  @ManyToOne(() => SparePart, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'spare_part_id' })
  sparePart?: SparePart | null;

  /** 'DAMAGED' | 'EXPIRED' | 'MISSING' | 'CORRECTION' | 'INTERNAL_USE' */
  @Column({ type: 'varchar', length: 50, name: 'adjustment_type', default: 'DAMAGED' })
  adjustmentType!: string;

  @Column({ type: 'int', default: 0 })
  quantity!: number;

  @Column({ type: 'varchar', length: 255 })
  reason!: string;

  @Column({ type: 'text', nullable: true })
  remarks!: string | null;

  @Column({ type: 'varchar', length: 500, name: 'attachment_url', nullable: true })
  attachmentUrl!: string | null;

  @Column({ type: 'int', name: 'previous_on_hand_quantity', default: 0 })
  previousOnHandQuantity!: number;

  @Column({ type: 'int', name: 'new_on_hand_quantity', default: 0 })
  newOnHandQuantity!: number;

  @Column({ type: 'int', name: 'previous_available_quantity', default: 0 })
  previousAvailableQuantity!: number;

  @Column({ type: 'int', name: 'new_available_quantity', default: 0 })
  newAvailableQuantity!: number;

  @Column({ type: 'int', name: 'previous_damaged_quantity', default: 0 })
  previousDamagedQuantity!: number;

  @Column({ type: 'int', name: 'new_damaged_quantity', default: 0 })
  newDamagedQuantity!: number;

  @Column({ type: 'varchar', length: 30, default: 'COMPLETED' })
  status!: string;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by' })
  creator?: User | null;

  @Column({ type: 'uuid', name: 'approved_by', nullable: true })
  approvedBy!: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'approved_by' })
  approver?: User | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}

