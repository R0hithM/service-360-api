import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { unixTimestampTransformer } from '../../utils/unix-time';

/**
 * Header record for a customer Credit / Advance Note (`CN-00001`).
 * Tracks order value, advance/credit held, remaining unadjusted credit,
 * and optional 1:1 Tax Invoice conversion links.
 */
@Entity({ name: 'credit_notes' })
@Index('uq_credit_notes_org_id', ['organizationId', 'creditNoteId'], { unique: true })
@Index('uq_credit_notes_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_credit_notes_org_id', ['organizationId'])
@Index('idx_credit_notes_customer', ['organizationId', 'customerId'])
@Index('idx_credit_notes_org_status', ['organizationId', 'status'])
@Index('idx_credit_notes_org_issue_date', ['organizationId', 'issueDate'])
export class CreditNote {
  @PrimaryGeneratedColumn('uuid', { name: 'credit_note_id' })
  creditNoteId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50 })
  code!: string;

  @Column({ type: 'uuid', name: 'customer_id', nullable: true })
  customerId!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'customer_name' })
  customerName!: string;

  @Column({ type: 'varchar', length: 20, name: 'customer_phone', nullable: true })
  customerPhone!: string | null;

  @Column({ type: 'varchar', length: 255, name: 'customer_email', nullable: true })
  customerEmail!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'customer_city', nullable: true })
  customerCity!: string | null;

  @Column({ type: 'varchar', length: 15, name: 'customer_gstin', nullable: true })
  customerGstin!: string | null;

  @Column({ type: 'text', name: 'customer_address', nullable: true })
  customerAddress!: string | null;

  @Column({ type: 'bigint', name: 'issue_date', transformer: unixTimestampTransformer })
  issueDate!: number;

  @Column({ type: 'varchar', length: 100, default: 'Advance received' })
  reason!: string;

  /** 'product' | 'direct' */
  @Column({ type: 'varchar', length: 20, name: 'note_type', default: 'product' })
  noteType!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'uuid', name: 'customer_product_id', nullable: true })
  customerProductId!: string | null;

  @Column({ type: 'uuid', name: 'source_sales_order_id', nullable: true })
  sourceSalesOrderId!: string | null;

  /** 'Draft' | 'Issued' | 'Adjusted' | 'Partially Refunded' | 'Refunded' | 'Partially Settled' | 'Invoiced' | 'Cancelled' */
  @Column({ type: 'varchar', length: 30, default: 'Issued' })
  status!: string;

  /** 'Included' | 'Excluded' */
  @Column({ type: 'varchar', length: 10, name: 'gst_option', default: 'Included' })
  gstOption!: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'subtotal_amount',
    transformer: requiredNumericTransformer,
  })
  subtotalAmount!: number;

  /** 'amount' | 'percent' */
  @Column({ type: 'varchar', length: 10, name: 'bill_discount_type', default: 'amount' })
  billDiscountType!: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'bill_discount_value',
    transformer: requiredNumericTransformer,
  })
  billDiscountValue!: number;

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
    name: 'grand_total',
    transformer: requiredNumericTransformer,
  })
  grandTotal!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'credit_amount',
    transformer: requiredNumericTransformer,
  })
  creditAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'adjusted_amount',
    transformer: requiredNumericTransformer,
  })
  adjustedAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'remaining_credit',
    transformer: requiredNumericTransformer,
  })
  remainingCredit!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'refunded_amount',
    transformer: requiredNumericTransformer,
  })
  refundedAmount!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'retained_advance_amount',
    transformer: requiredNumericTransformer,
  })
  retainedAdvanceAmount!: number;

  /** 'None' | 'Partially Refunded' | 'Refunded' | 'Settled to Advance' */
  @Column({ type: 'varchar', length: 30, name: 'refund_status', default: 'None' })
  refundStatus!: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    name: 'balance_payable',
    transformer: requiredNumericTransformer,
  })
  balancePayable!: number;

  @Column({ type: 'uuid', name: 'payment_mode_id', nullable: true })
  paymentModeId!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'payment_mode', nullable: true })
  paymentMode!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'reference_no', nullable: true })
  referenceNo!: string | null;

  @Column({ type: 'uuid', name: 'payment_transaction_id', nullable: true })
  paymentTransactionId!: string | null;

  @Column({ type: 'uuid', name: 'converted_sales_order_id', nullable: true })
  convertedSalesOrderId!: string | null;

  @Column({ type: 'uuid', name: 'converted_invoice_id', nullable: true })
  convertedInvoiceId!: string | null;

  @Column({ type: 'varchar', length: 100, name: 'converted_invoice_number', nullable: true })
  convertedInvoiceNumber!: string | null;

  @Column({
    type: 'bigint',
    name: 'converted_date',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  convertedDate!: number | null;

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
