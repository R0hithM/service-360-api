import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Line item in a Sales Return.
 * Tracks returned quantity, unit price, tax, return total,
 * return reason, product condition, serial number, and inspection remarks.
 */
@Entity({ name: 'sales_return_items' })
@Index('idx_sales_return_items_return', ['salesReturnId'])
@Index('idx_sales_return_items_so_item', ['salesOrderItemId'])
@Index('idx_sales_return_items_product', ['organizationId', 'productId'])
@Index('idx_sales_return_items_spare', ['organizationId', 'sparePartId'])
export class SalesReturnItem {
  @PrimaryGeneratedColumn('uuid', { name: 'sales_return_item_id' })
  salesReturnItemId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'sales_return_id' })
  salesReturnId!: string;

  @Column({ type: 'uuid', name: 'sales_order_item_id' })
  salesOrderItemId!: string;

  @Column({ type: 'varchar', length: 20, name: 'item_type', default: 'product' })
  itemType!: string;

  @Column({ type: 'uuid', name: 'product_id', nullable: true })
  productId!: string | null;

  @Column({ type: 'uuid', name: 'spare_part_id', nullable: true })
  sparePartId!: string | null;

  @Column({ type: 'uuid', name: 'batch_id', nullable: true })
  batchId!: string | null;

  @Column({ type: 'uuid', name: 'service_type_id', nullable: true })
  serviceTypeId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'item_name' })
  itemName!: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  sku!: string | null;

  @Column({ type: 'varchar', length: 15, nullable: true })
  hsn!: string | null;

  @Column({ type: 'int', default: 1 })
  quantity!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'unit_price',
    transformer: requiredNumericTransformer,
  })
  unitPrice!: number;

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
    name: 'return_total',
    transformer: requiredNumericTransformer,
  })
  returnTotal!: number;

  @Column({ type: 'varchar', length: 100, name: 'return_reason' })
  returnReason!: string;

  @Column({ type: 'varchar', length: 50, name: 'product_condition' })
  productCondition!: string;

  @Column({ type: 'varchar', length: 100, name: 'serial_number', nullable: true })
  serialNumber!: string | null;

  @Column({ type: 'text', name: 'inspection_remarks', nullable: true })
  inspectionRemarks!: string | null;

  @Column({ type: 'boolean', name: 'inventory_restocked', default: false })
  inventoryRestocked!: boolean;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}

