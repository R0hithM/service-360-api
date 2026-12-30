import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * One row per sales order (sale to a customer). `code` is the human-readable
 * id (INV00001) allocated from organization_code_sequences exactly like
 * quotations. customerId is NULL for a guest customer; customer name, phone
 * and gstin are always snapshotted. Header money columns are denormalized so
 * list views never sum lines; amountPaid / balanceDue are server-maintained
 * roll-ups of sales_order_payments. status is an app-owned CHECK list
 * (Draft, Completed). List views hide rows where isDeleted is TRUE.
 */
@Entity({ name: 'sales_orders' })
@Index('uq_sales_orders_org_id', ['organizationId', 'salesOrderId'], { unique: true })
@Index('uq_sales_orders_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_sales_orders_organization_id', ['organizationId'])
@Index('idx_sales_orders_org_created', ['organizationId', 'createdDate'])
@Index('idx_sales_orders_org_status', ['organizationId', 'status'])
@Index('idx_sales_orders_org_order_date', ['organizationId', 'orderDate'])
@Index('idx_sales_orders_customer', ['customerId'])
export class SalesOrder {
  @PrimaryGeneratedColumn('uuid', { name: 'sales_order_id' })
  salesOrderId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50 })
  code!: string;

  /** NULL for a guest customer. */
  @Column({ type: 'uuid', name: 'customer_id', nullable: true })
  customerId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'customer_name' })
  customerName!: string;

  @Column({ type: 'varchar', length: 20, name: 'customer_phone', nullable: true })
  customerPhone!: string | null;

  @Column({ type: 'varchar', length: 15, name: 'customer_gstin', nullable: true })
  customerGstin!: string | null;

  @Column({ type: 'varchar', length: 10, name: 'customer_segment', nullable: true })
  customerSegment!: 'B2B' | 'B2C' | null;

  @Column({ type: 'bigint', name: 'order_date', transformer: unixTimestampTransformer })
  orderDate!: number;

  /** Sum of quantity * unitPrice across lines, before discount. */
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'gross_amount',
    transformer: requiredNumericTransformer,
  })
  grossAmount!: number;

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
    name: 'cgst_amount',
    transformer: requiredNumericTransformer,
  })
  cgstAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'sgst_amount',
    transformer: requiredNumericTransformer,
  })
  sgstAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'igst_amount',
    transformer: requiredNumericTransformer,
  })
  igstAmount!: number;

  /** Freight / loading and other non-line charges. */
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'other_charges',
    transformer: requiredNumericTransformer,
  })
  otherCharges!: number;

  /** May be negative. */
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'round_off',
    transformer: requiredNumericTransformer,
  })
  roundOff!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'grand_total',
    transformer: requiredNumericTransformer,
  })
  grandTotal!: number;

  /** Sum of sales_order_payments.amount (server-maintained). */
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'amount_paid',
    transformer: requiredNumericTransformer,
  })
  amountPaid!: number;

  /** Non-cash customer advance wallet credit applied during checkout (server-maintained). */
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'advance_applied_amount',
    transformer: requiredNumericTransformer,
  })
  advanceAppliedAmount!: number;

  /** grandTotal - amountPaid (server-maintained). */
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'balance_due',
    transformer: requiredNumericTransformer,
  })
  balanceDue!: number;

  @Column({ type: 'varchar', length: 20, default: 'Draft' })
  status!: string;

  /** Set when the sales order moves to Completed and stock is deducted. */
  @Column({
    type: 'bigint',
    name: 'completed_date',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  completedDate!: number | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;
}
