import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Purchase order line. A line is either a product or a spare part:
 * itemType discriminates and exactly one of productId / sparePartId is set
 * (enforced by ck_purchase_order_items_item_ref). itemName/sku/hsn/gstRate
 * are snapshots at save time. discountAmount is rupees for the whole line;
 * taxableAmount = quantity * unitCost - discountAmount (unitCost is GST
 * exclusive).
 */
@Entity({ name: 'purchase_order_items' })
@Index('uq_purchase_order_items_line', ['purchaseOrderId', 'lineNo'], { unique: true })
@Index('idx_purchase_order_items_organization_id', ['organizationId'])
@Index('idx_purchase_order_items_purchase_order', ['purchaseOrderId', 'lineNo'])
@Index('idx_purchase_order_items_product', ['organizationId', 'productId'])
@Index('idx_purchase_order_items_spare_part', ['organizationId', 'sparePartId'])
export class PurchaseOrderItem {
  @PrimaryGeneratedColumn('uuid', { name: 'purchase_order_item_id' })
  purchaseOrderItemId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'purchase_order_id' })
  purchaseOrderId!: string;

  @Column({ type: 'int', name: 'line_no' })
  lineNo!: number;

  /** 'product' | 'spare_part'. */
  @Column({ type: 'varchar', length: 20, name: 'item_type' })
  itemType!: string;

  @Column({ type: 'uuid', name: 'product_id', nullable: true })
  productId!: string | null;

  @Column({ type: 'uuid', name: 'spare_part_id', nullable: true })
  sparePartId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'item_name' })
  itemName!: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  sku!: string | null;

  @Column({ type: 'varchar', length: 15, nullable: true })
  hsn!: string | null;

  @Column({ type: 'uuid', name: 'tax_id', nullable: true })
  taxId!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'batch_number', nullable: true })
  batchNumber!: string | null;

  @Column({ type: 'date', name: 'manufacturing_date', nullable: true })
  manufacturingDate!: string | null;

  @Column({ type: 'date', name: 'expiry_date', nullable: true })
  expiryDate!: string | null;

  @Column({ type: 'uuid', name: 'batch_id', nullable: true })
  batchId!: string | null;

  @Column({ type: 'int', default: 1 })
  quantity!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'unit_cost',
    transformer: requiredNumericTransformer,
  })
  unitCost!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'unit_mrp',
    transformer: requiredNumericTransformer,
  })
  unitMrp!: number;

  /** Rupees for the whole line. */
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'discount_amount',
    transformer: requiredNumericTransformer,
  })
  discountAmount!: number;

  @Column({
    type: 'numeric',
    precision: 5,
    scale: 2,
    default: 0,
    name: 'gst_rate',
    transformer: requiredNumericTransformer,
  })
  gstRate!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'taxable_amount',
    transformer: requiredNumericTransformer,
  })
  taxableAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'tax_amount',
    transformer: requiredNumericTransformer,
  })
  taxAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'line_total',
    transformer: requiredNumericTransformer,
  })
  lineTotal!: number;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
