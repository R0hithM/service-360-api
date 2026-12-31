import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Sales order line. A line is a product, a spare part or a service type:
 * itemType discriminates and exactly one of productId / sparePartId /
 * serviceTypeId is set (enforced by ck_sales_order_items_item_ref). itemName/sku/hsn/gstRate
 * are snapshots at save time. discountAmount is rupees for the whole line;
 * taxableAmount = quantity * unitPrice - discountAmount (unitPrice is GST
 * exclusive).
 */
@Entity({ name: 'sales_order_items' })
@Index('uq_sales_order_items_line', ['salesOrderId', 'lineNo'], { unique: true })
@Index('idx_sales_order_items_organization_id', ['organizationId'])
@Index('idx_sales_order_items_sales_order', ['salesOrderId', 'lineNo'])
@Index('idx_sales_order_items_product', ['organizationId', 'productId'])
@Index('idx_sales_order_items_spare_part', ['organizationId', 'sparePartId'])
@Index('idx_sales_order_items_service_type', ['organizationId', 'serviceTypeId'])
export class SalesOrderItem {
  @PrimaryGeneratedColumn('uuid', { name: 'sales_order_item_id' })
  salesOrderItemId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'sales_order_id' })
  salesOrderId!: string;

  @Column({ type: 'int', name: 'line_no' })
  lineNo!: number;

  /** 'product' | 'spare_part' | 'service'. */
  @Column({ type: 'varchar', length: 20, name: 'item_type' })
  itemType!: string;

  @Column({ type: 'uuid', name: 'product_id', nullable: true })
  productId!: string | null;

  @Column({ type: 'uuid', name: 'spare_part_id', nullable: true })
  sparePartId!: string | null;

  @Column({ type: 'uuid', name: 'service_type_id', nullable: true })
  serviceTypeId!: string | null;

  @Column({ type: 'uuid', name: 'product_category_id', nullable: true })
  productCategoryId?: string | null;

  @Column({ type: 'boolean', name: 'add_to_customer_profile', default: true })
  addToCustomerProfile!: boolean;

  @Column({ type: 'varchar', length: 255, name: 'item_name' })
  itemName!: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  sku!: string | null;

  @Column({ type: 'varchar', length: 15, nullable: true })
  hsn!: string | null;

  @Column({ type: 'uuid', name: 'tax_id', nullable: true })
  taxId!: string | null;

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
