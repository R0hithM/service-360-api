import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * One row per supplier purchase order. `code` is the human-readable id
 * (PO00001) allocated from organization_code_sequences exactly like
 * quotations. supplierId is NULL for a guest supplier; supplier name, phone
 * and gstin are always snapshotted. Header money columns are denormalized so
 * list views never sum lines; amountPaid / balanceDue are server-maintained
 * roll-ups of purchase_order_payments. status is an app-owned CHECK list
 * (Draft, Completed). List views hide rows where isDeleted is TRUE.
 */
@Entity({ name: 'purchase_orders' })
@Index('uq_purchase_orders_org_id', ['organizationId', 'purchaseOrderId'], { unique: true })
@Index('uq_purchase_orders_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_purchase_orders_organization_id', ['organizationId'])
@Index('idx_purchase_orders_org_created', ['organizationId', 'createdDate'])
@Index('idx_purchase_orders_org_status', ['organizationId', 'status'])
@Index('idx_purchase_orders_org_po_date', ['organizationId', 'poDate'])
@Index('idx_purchase_orders_supplier', ['supplierId'])
export class PurchaseOrder {
  @PrimaryGeneratedColumn('uuid', { name: 'purchase_order_id' })
  purchaseOrderId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50 })
  code!: string;

  /** NULL for a guest supplier. */
  @Column({ type: 'uuid', name: 'supplier_id', nullable: true })
  supplierId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'supplier_name' })
  supplierName!: string;

  @Column({ type: 'varchar', length: 20, name: 'supplier_phone', nullable: true })
  supplierPhone!: string | null;

  @Column({ type: 'varchar', length: 15, name: 'supplier_gstin', nullable: true })
  supplierGstin!: string | null;

  @Column({ type: 'bigint', name: 'po_date', transformer: unixTimestampTransformer })
  poDate!: number;

  /** Sum of quantity * unitCost across lines, before discount. */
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

  /** Sum of purchase_order_payments.amount (server-maintained). */
  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'amount_paid',
    transformer: requiredNumericTransformer,
  })
  amountPaid!: number;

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

  /** Set when the PO moves to Completed and stock is posted. */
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
