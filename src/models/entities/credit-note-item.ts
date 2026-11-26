import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Line items belonging to a customer Credit Note.
 */
@Entity({ name: 'credit_note_items' })
@Index('uq_credit_note_items_line', ['creditNoteId', 'lineNo'], { unique: true })
@Index('idx_credit_note_items_org_id', ['organizationId'])
@Index('idx_credit_note_items_credit_note', ['creditNoteId', 'lineNo'])
export class CreditNoteItem {
  @PrimaryGeneratedColumn('uuid', { name: 'credit_note_item_id' })
  creditNoteItemId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'credit_note_id' })
  creditNoteId!: string;

  @Column({ type: 'int', name: 'line_no' })
  lineNo!: number;

  /** 'product' | 'spare_part' | 'service' */
  @Column({ type: 'varchar', length: 20, name: 'item_type', default: 'product' })
  itemType!: string;

  @Column({ type: 'uuid', name: 'product_id', nullable: true })
  productId!: string | null;

  @Column({ type: 'uuid', name: 'spare_part_id', nullable: true })
  sparePartId!: string | null;

  @Column({ type: 'uuid', name: 'service_type_id', nullable: true })
  serviceTypeId!: string | null;

  @Column({ type: 'uuid', name: 'customer_product_id', nullable: true })
  customerProductId!: string | null;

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
    name: 'unit_mrp',
    transformer: requiredNumericTransformer,
  })
  unitMrp!: number;

  /** 'amount' | 'percent' */
  @Column({ type: 'varchar', length: 10, name: 'discount_type', default: 'amount' })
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
