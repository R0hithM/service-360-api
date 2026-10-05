import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Quotation line. taxableAmount and taxAmount are BEFORE the quotation-level
 * extra discount so the UI can group lines into GST slabs. Unit
 * discountAmount = max(0, mrp - offerPrice); line discount rupees =
 * quantity * discountAmount. productName/hsn/gstRate are snapshots at save
 * time; productId links the catalog product when picked from masters, NULL
 * for a name-only prefill. taxId optionally links the taxes master row that
 * supplied gstRate.
 */
@Entity({ name: 'quotation_items' })
@Index('uq_quotation_items_line', ['quotationId', 'lineNo'], { unique: true })
@Index('idx_quotation_items_organization_id', ['organizationId'])
@Index('idx_quotation_items_quotation', ['quotationId', 'lineNo'])
@Index('idx_quotation_items_product', ['organizationId', 'productId'])
export class QuotationItem {
  @PrimaryGeneratedColumn('uuid', { name: 'quotation_item_id' })
  quotationItemId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'quotation_id' })
  quotationId!: string;

  @Column({ type: 'int', name: 'line_no' })
  lineNo!: number;

  @Column({ type: 'uuid', name: 'product_id', nullable: true })
  productId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'product_name' })
  productName!: string;

  @Column({ type: 'varchar', length: 15 })
  hsn!: string;

  @Column({ type: 'uuid', name: 'tax_id', nullable: true })
  taxId!: string | null;

  @Column({ type: 'int', default: 1 })
  quantity!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'mrp',
    transformer: requiredNumericTransformer,
  })
  mrp!: number;

  @Column({ type: 'varchar', length: 10, name: 'discount_type', default: 'percent' })
  discountType!: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'discount_value',
    transformer: requiredNumericTransformer,
  })
  discountValue!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'offer_price',
    transformer: requiredNumericTransformer,
  })
  offerPrice!: number;

  /** Per unit: max(0, mrp - offerPrice). */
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
    precision: 6,
    scale: 2,
    default: 0,
    name: 'discount_percent',
    transformer: requiredNumericTransformer,
  })
  discountPercent!: number;

  @Column({
    type: 'numeric',
    precision: 5,
    scale: 2,
    default: 0,
    name: 'gst_rate',
    transformer: requiredNumericTransformer,
  })
  gstRate!: number;

  /** Line taxable value before the quotation-level extra discount. */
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
